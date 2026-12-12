import Foundation
import Network
import SwiftSignalKit

/// What the chat list title shows, as Telegram's "Connecting..." / "Updating...".
enum ConnectionStatus: Equatable {
    /// The device has no network path: Telegram's "Waiting for network".
    case waitingForNetwork
    case connecting
    /// The server turned the socket away (HTTP 401): no token, or another than its own. Still retried, since the
    /// server's token may change back; the chat list says "Connecting...", the server's row says why.
    case refused
    case updating
    case online
}

struct RequestError: Error, CustomStringConvertible {
    let code: String
    let message: String

    var description: String {
        return "\(self.code): \(self.message)"
    }

    static let disconnected = RequestError(code: "disconnected", message: "Not connected to the server")
    static let timeout = RequestError(code: "timeout", message: "The server did not answer")
}

/// One WebSocket to a tau server (docs/protocol.md): JSON requests answered by id, pushes without one. Reconnects with
/// backoff; every (re)connection starts with `hello`, with what `onOpen` sends right behind it in the same flight, and
/// calls `onConnected` once it is answered.
final class TauConnection: NSObject, URLSessionWebSocketDelegate {
    struct Hello {
        let serverId: String
        let defaultModel: String
        let defaultThinkingLevel: String
        /// When the server keeps prompt caches warm: "off", "streaming" or "idle" (server/src/cache.ts).
        let cacheWarming: String
        /// When the server compacts (server/src/compaction.ts).
        let compaction: CompactionThreshold
        /// How many levels of subagents a chat may have below it (server/src/subagent.ts).
        var subagentDepth: Int = 2
        /// The time zone the model reads times in, nil for the machine's, `systemTimeZone` (server/src/time.ts).
        var timeZone: String?
        var systemTimeZone: String = ""
        let defaultCwd: String
        let home: String
        let hostname: String
        /// The pi commit the server links.
        let piRevision: String
        /// It has the account's APNs key: it sends Apple's pushes, and Live Activity updates.
        var apns: Bool = false
        /// The largest file it takes (docs/files.md).
        var maxFileBytes: Int64 = 0
        /// Memory (docs/memory.md): the server's switch and its nightly review.
        var memory: MemorySettings = .off
    }

    let url: URL
    private let token: String?
    private var session: URLSession!
    private var task: URLSessionWebSocketTask?
    private var nextId = 1
    private var pending: [Int: (Result<JSONObject, RequestError>) -> Void] = [:]
    private var generation = 0
    private var retryDelay: Double = 0.5
    private var isClosed = false
    /// The last handshake got a 401, until one is greeted.
    private var isRefused = false
    private(set) var hello: Hello?
    private var pingTimer: SwiftSignalKit.Timer?
    /// Requests with a big frame, not answered yet.
    private var largeRequests: Set<Int> = []
    /// `onOpen` is running: its requests go out behind the hello, before it is answered.
    private var isOpening = false
    /// When this socket last brought anything (a frame, a pong), and when it was opened.
    private var lastHeard: CFAbsoluteTime = 0.0
    private var openedAt: CFAbsoluteTime = 0.0

    /// No answer this long after a request is out means the socket is dead without knowing it (a half-open TCP
    /// connection after a network change): reconnect, and callers resend idempotently.
    private static let responseTimeout: Double = 45.0
    private static let pingInterval: Double = 15.0
    private static let pongTimeout: Double = 10.0
    /// The server closes a socket it heard nothing on for 45 seconds (server/src/server.ts): one silent this long,
    /// as after a while in the background, is replaced without asking.
    private static let staleAfter: Double = 40.0
    /// A ping on waking, when a dead socket must be found out at once: the link is fresh, not loaded.
    private static let wakePongTimeout: Double = 3.0

    /// Connected and greeted: requests go out now.
    var isReady: Bool {
        return self.task != nil && self.hello != nil
    }

    private let statusPromise = ValuePromise<ConnectionStatus>(.connecting, ignoreRepeated: true)
    private(set) var currentStatus: ConnectionStatus = .connecting
    /// The last ping's round trip, in seconds: Telegram's proxy list shows it.
    private(set) var latency: Double?
    var status: Signal<ConnectionStatus, NoError> {
        return self.statusPromise.get()
    }
    /// What the socket is doing; `status` adds whether the device has a network at all.
    private var socketStatus: ConnectionStatus = .connecting
    private let pathMonitor = NWPathMonitor()
    private var hasNetwork = true
    /// Over a mobile network now: Network Usage counts it apart, as Telegram's does.
    private var isCellular = false

    /// Pushes, on the main queue.
    var onPush: ((JSONObject) -> Void)?
    /// Right after the hello is sent, on a new socket: requests made here go out behind it (the server takes a
    /// socket's requests in order), a round trip sooner than after `onConnected`.
    var onOpen: (() -> Void)?
    /// After `hello` succeeded on a new socket.
    var onConnected: ((Hello) -> Void)?

    /// The same server over HTTP, for files (server/src/http-files.ts).
    var httpBase: URL {
        var components = URLComponents(url: self.url, resolvingAgainstBaseURL: false) ?? URLComponents()
        components.scheme = components.scheme == "wss" ? "https" : "http"
        components.path = ""
        components.query = nil
        return components.url ?? self.url
    }

    /// With the server's token, as the socket has it.
    func authorize(_ request: inout URLRequest) {
        if let token = self.token, !token.isEmpty {
            request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        }
    }

    init(url: URL, token: String?) {
        self.url = url
        self.token = token
        super.init()
        self.session = URLSession(configuration: .default, delegate: self, delegateQueue: OperationQueue.main)
    }

    func start() {
        self.pathMonitor.pathUpdateHandler = { [weak self] path in
            let satisfied = path.status == .satisfied
            let cellular = path.usesInterfaceType(.cellular)
            Queue.mainQueue().async {
                self?.isCellular = cellular
                self?.networkChanged(satisfied)
            }
        }
        self.pathMonitor.start(queue: .global(qos: .utility))
        self.connect()
    }

    /// A network that comes back is tried at once, not after the backoff, as Telegram does.
    private func networkChanged(_ satisfied: Bool) {
        let regained = satisfied && !self.hasNetwork
        self.hasNetwork = satisfied
        self.publishStatus()
        if regained && !self.isReady && !self.isClosed {
            self.retryDelay = 0.5
            self.reconnect(generation: self.generation, delay: 0.0)
        }
    }

    private func publishStatus() {
        self.currentStatus = self.socketStatus == .connecting && !self.hasNetwork ? .waitingForNetwork : self.socketStatus
        self.statusPromise.set(self.currentStatus)
    }

    func close() {
        self.isClosed = true
        self.pathMonitor.cancel()
        self.task?.cancel(with: .goingAway, reason: nil)
        self.failPending()
    }

    func setStatus(_ status: ConnectionStatus) {
        self.socketStatus = status
        self.publishStatus()
    }

    private func connect() {
        guard !self.isClosed else {
            return
        }
        self.generation += 1
        let generation = self.generation
        var request = URLRequest(url: self.url)
        if let token = self.token, !token.isEmpty {
            request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        }
        let task = self.session.webSocketTask(with: request)
        // Long tool outputs and history pages exceed the 1 MB default.
        task.maximumMessageSize = 64 * 1024 * 1024
        self.task = task
        self.openedAt = CFAbsoluteTimeGetCurrent()
        self.lastHeard = self.openedAt
        self.setStatus(self.isRefused ? .refused : .connecting)
        task.resume()
        self.receive(task: task, generation: generation)
        self.send(method: "hello", params: ["protocol": 1], on: task) { [weak self] result in
            guard let self, generation == self.generation else {
                return
            }
            switch result {
            case let .success(value):
                self.retryDelay = 0.5
                self.isRefused = false
                let model = value.object("defaultModel")
                let hello = Hello(
                    serverId: value.string("serverId") ?? "",
                    defaultModel: model.map { "\($0.string("provider") ?? "")/\($0.string("modelId") ?? "")" } ?? "",
                    defaultThinkingLevel: value.string("defaultThinkingLevel") ?? "off",
                    cacheWarming: value.string("cacheWarming") ?? "idle",
                    compaction: value.object("compaction").map { compaction in
                        CompactionThreshold(enabled: compaction.bool("enabled") ?? true, ratio: compaction.double("ratio") ?? 0.9, maxTokens: compaction.int("maxTokens") ?? 700_000)
                    } ?? .standard,
                    subagentDepth: value.int("subagentDepth") ?? 2,
                    timeZone: value.string("timeZone"),
                    systemTimeZone: value.string("systemTimeZone") ?? "",
                    defaultCwd: value.string("defaultCwd") ?? "~",
                    home: value.string("home") ?? "~",
                    hostname: value.string("hostname") ?? "",
                    piRevision: value.string("piRevision") ?? "",
                    apns: value.bool("apns") ?? false,
                    maxFileBytes: Int64(value.double("maxFileBytes") ?? 0.0),
                    memory: MemorySettings(json: value.object("memory"))
                )
                self.hello = hello
                self.startPinging(generation: generation)
                self.ping(generation: generation)
                self.onConnected?(hello)
            case .failure:
                self.reconnect(generation: generation)
            }
        }
        self.isOpening = true
        self.onOpen?()
        self.isOpening = false
    }

    /// URLSession does not notice a connection that died quietly; a ping that gets no pong in time does.
    private func startPinging(generation: Int) {
        self.pingTimer?.invalidate()
        let timer = SwiftSignalKit.Timer(timeout: TauConnection.pingInterval, repeat: true, completion: { [weak self] in
            self?.ping(generation: generation)
        }, queue: Queue.mainQueue())
        self.pingTimer = timer
        timer.start()
    }

    /// Back in the foreground, or woken in the background for a notification's reply: a socket the server has closed
    /// by now (silent past `staleAfter`) is replaced at once, a newer one is checked with a quick ping, and one still
    /// connecting, or waiting out a backoff, is tried now.
    func wake() {
        guard !self.isClosed else {
            return
        }
        let now = CFAbsoluteTimeGetCurrent()
        if self.isReady {
            if now - self.lastHeard > TauConnection.staleAfter {
                self.retryDelay = 0.5
                self.reconnect(generation: self.generation, delay: 0.0)
            } else {
                self.ping(generation: self.generation, timeout: TauConnection.wakePongTimeout)
            }
        } else if self.task == nil || now - self.openedAt > TauConnection.wakePongTimeout {
            self.retryDelay = 0.5
            self.reconnect(generation: self.generation, delay: 0.0)
        }
    }

    private func ping(generation: Int, timeout: Double = TauConnection.pongTimeout) {
        guard generation == self.generation, let task = self.task else {
            return
        }
        // A pong cannot overtake a big frame still going out; the response timeout covers that socket instead.
        if !self.largeRequests.isEmpty {
            return
        }
        var answered = false
        let sent = CFAbsoluteTimeGetCurrent()
        task.sendPing { [weak self] error in
            Queue.mainQueue().async {
                answered = true
                if error == nil, let self, generation == self.generation {
                    self.latency = CFAbsoluteTimeGetCurrent() - sent
                    self.lastHeard = CFAbsoluteTimeGetCurrent()
                }
                if error != nil {
                    self?.reconnect(generation: generation)
                }
            }
        }
        Queue.mainQueue().after(timeout) { [weak self] in
            if !answered {
                self?.reconnect(generation: generation)
            }
        }
    }

    private func reconnect(generation: Int, delay: Double? = nil) {
        guard generation == self.generation, !self.isClosed else {
            return
        }
        // The handshake's answer tells a refusal from a network failure.
        if let response = self.task?.response as? HTTPURLResponse {
            self.isRefused = response.statusCode == 401
        }
        // Later callbacks of this socket are stale.
        self.generation += 1
        self.pingTimer?.invalidate()
        self.pingTimer = nil
        self.task?.cancel(with: .goingAway, reason: nil)
        self.task = nil
        self.hello = nil
        self.failPending()
        self.setStatus(self.isRefused ? .refused : .connecting)
        let delay = delay ?? self.retryDelay
        self.retryDelay = min(8.0, self.retryDelay * 2.0)
        let next = self.generation
        Queue.mainQueue().after(delay) { [weak self] in
            guard let self, next == self.generation else {
                return
            }
            self.connect()
        }
    }

    private func failPending() {
        let pending = self.pending
        self.pending.removeAll()
        self.largeRequests.removeAll()
        for completion in pending.values {
            completion(.failure(.disconnected))
        }
    }

    private func receive(task: URLSessionWebSocketTask, generation: Int) {
        task.receive { [weak self] result in
            guard let self, generation == self.generation else {
                return
            }
            switch result {
            case let .success(message):
                self.lastHeard = CFAbsoluteTimeGetCurrent()
                let data: Data?
                switch message {
                case let .string(text):
                    data = text.data(using: .utf8)
                    NetworkUsage.shared.add(address: self.url.absoluteString, cellular: self.isCellular, sent: 0, received: text.utf8.count)
                case let .data(value):
                    data = value
                @unknown default:
                    data = nil
                }
                if let data, let object = (try? JSONSerialization.jsonObject(with: data)) as? JSONObject {
                    self.handle(object)
                }
                self.receive(task: task, generation: generation)
            case .failure:
                self.reconnect(generation: generation)
            }
        }
    }

    private func handle(_ message: JSONObject) {
        if message["event"] != nil {
            self.onPush?(message)
            return
        }
        guard let id = message.int("id"), let completion = self.pending.removeValue(forKey: id) else {
            return
        }
        self.largeRequests.remove(id)
        if let error = message.object("error") {
            completion(.failure(RequestError(code: error.string("code") ?? "internal", message: error.string("message") ?? "")))
        } else {
            completion(.success((message["result"] as? JSONObject) ?? [:]))
        }
    }

    /// Sends a request on the current socket. Fails immediately while disconnected; callers that must not lose the
    /// request (a submit) retry on reconnect with the same `requestId`.
    func request(_ method: String, _ params: JSONObject = [:], completion: @escaping (Result<JSONObject, RequestError>) -> Void) {
        guard let task = self.task, self.hello != nil || method == "hello" || self.isOpening else {
            completion(.failure(.disconnected))
            return
        }
        self.send(method: method, params: params, on: task, completion: completion)
    }

    func request(_ method: String, _ params: JSONObject = [:]) -> Signal<JSONObject, RequestError> {
        return Signal { subscriber in
            Queue.mainQueue().async {
                self.request(method, params) { result in
                    switch result {
                    case let .success(value):
                        subscriber.putNext(value)
                        subscriber.putCompletion()
                    case let .failure(error):
                        subscriber.putError(error)
                    }
                }
            }
            return EmptyDisposable
        }
    }

    private func send(method: String, params: JSONObject, on task: URLSessionWebSocketTask, completion: @escaping (Result<JSONObject, RequestError>) -> Void) {
        let id = self.nextId
        self.nextId += 1
        guard let data = try? JSONSerialization.data(withJSONObject: ["id": id, "method": method, "params": params]), let text = String(data: data, encoding: .utf8) else {
            completion(.failure(RequestError(code: "bad_request", message: "unencodable params")))
            return
        }
        self.pending[id] = completion
        let generation = self.generation
        // A big frame (photos) takes a while on a slow link: its answer may come later, and pings wait behind it.
        let bytes = text.utf8.count
        NetworkUsage.shared.add(address: self.url.absoluteString, cellular: self.isCellular, sent: bytes, received: 0)
        let timeout = TauConnection.responseTimeout + Double(bytes) / 50_000.0
        if bytes > 256 * 1024 {
            self.largeRequests.insert(id)
        }
        task.send(.string(text)) { [weak self] error in
            Queue.mainQueue().async {
                guard let self else {
                    return
                }
                if error != nil {
                    if let completion = self.pending.removeValue(forKey: id) {
                        completion(.failure(.disconnected))
                    }
                    return
                }
                // Written: from now on the answer is due.
                Queue.mainQueue().after(timeout) { [weak self] in
                    guard let self, generation == self.generation, self.pending[id] != nil else {
                        return
                    }
                    self.reconnect(generation: generation)
                }
            }
        }
    }

    // MARK: URLSessionWebSocketDelegate

    func urlSession(_ session: URLSession, webSocketTask: URLSessionWebSocketTask, didCloseWith closeCode: URLSessionWebSocketTask.CloseCode, reason: Data?) {
        if webSocketTask === self.task {
            self.hello = nil
            self.reconnect(generation: self.generation)
        }
    }

    func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
        if task === self.task, error != nil {
            self.hello = nil
            self.reconnect(generation: self.generation)
        }
    }
}

/// Bytes to and from each server, on Wi-Fi and on mobile networks, as Telegram's Network Usage counts them. Kept in
/// UserDefaults, written a moment after they change.
final class NetworkUsage {
    struct Counters: Codable, Equatable {
        var wifiSent: Int64 = 0
        var wifiReceived: Int64 = 0
        var cellularSent: Int64 = 0
        var cellularReceived: Int64 = 0
    }

    static let shared = NetworkUsage()
    private let key = "network.usage"
    private(set) var counters: [String: Counters] = [:]
    private(set) var since: Date
    private var saveScheduled = false

    private init() {
        let defaults = UserDefaults.standard
        if let data = defaults.data(forKey: self.key), let stored = try? JSONDecoder().decode([String: Counters].self, from: data) {
            self.counters = stored
        }
        self.since = defaults.object(forKey: self.key + ".since") as? Date ?? Date()
        if defaults.object(forKey: self.key + ".since") == nil {
            defaults.set(self.since, forKey: self.key + ".since")
        }
    }

    func add(address: String, cellular: Bool, sent: Int, received: Int) {
        var value = self.counters[address] ?? Counters()
        if cellular {
            value.cellularSent += Int64(sent)
            value.cellularReceived += Int64(received)
        } else {
            value.wifiSent += Int64(sent)
            value.wifiReceived += Int64(received)
        }
        self.counters[address] = value
        if !self.saveScheduled {
            self.saveScheduled = true
            Queue.mainQueue().after(2.0) { [weak self] in
                self?.save()
            }
        }
    }

    func reset() {
        self.counters = [:]
        self.since = Date()
        UserDefaults.standard.set(self.since, forKey: self.key + ".since")
        self.save()
    }

    private func save() {
        self.saveScheduled = false
        if let data = try? JSONEncoder().encode(self.counters) {
            UserDefaults.standard.set(data, forKey: self.key)
        }
    }
}
