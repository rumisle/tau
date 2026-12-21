import UIKit
import SwiftSignalKit

/// One tau server: its connection, and what it keeps for all its clients.
protocol TauServer: MemoryService, TimerService {
    /// Stable among the configured servers; part of every conversation ID from it (MultiStore).
    var slot: Int { get }
    /// What the app calls it: the name given, else the computer's name.
    var name: String { get }
    var address: String { get }
    var connectionStatus: Signal<ConnectionStatus, NoError> { get }
    var status: ConnectionStatus { get }
    /// The last round trip to it, in seconds, while connected.
    var latency: Double? { get }
    /// What the server reported about itself; nil until it has.
    var serverInfo: ServerInfo? { get }
    /// The model new conversations get, as `provider/id`.
    var defaultModel: String? { get }
    func setDefaultModel(_ model: ModelInfo)
    /// The thinking level new conversations get, fitted to their model by the server.
    var defaultThinkingLevel: String { get }
    func setDefaultThinkingLevel(_ level: String)
    /// When it keeps prompt caches warm: "off", "streaming" (while a run works) or "idle" (also after it).
    var cacheWarming: String { get }
    func setCacheWarming(_ mode: String)
    /// When the server compacts a chat's context (server/src/compaction.ts).
    var compaction: CompactionThreshold { get }
    func setCompaction(_ threshold: CompactionThreshold)
    /// How many levels of subagents a chat may have below it (server/src/subagent.ts).
    var subagentDepth: Int { get }
    func setSubagentDepth(_ depth: Int)
    /// The time zone the model reads times in (server/src/time.ts): an IANA name, nil for the server machine's.
    var timeZone: String? { get }
    /// The server machine's time zone, the one the model reads while `timeZone` is nil.
    var systemTimeZone: String { get }
    func setTimeZone(_ zone: String?)
    /// It has the account's APNs key and sends Apple's pushes (server/src/apns.ts).
    var canPush: Bool { get }
    /// Its answers as notifications on this phone (Settings > Notifications).
    var pushAlerts: Bool { get }
    func setPushAlerts(_ value: Bool)
    /// What this phone keeps of the server's chats: their transcripts by conversation, and what waits to be sent.
    func storageUsage() -> StorageUsage
    /// Drops the cached transcripts of chats that are not open; they load again when opened.
    func clearCache()
    /// Models the server has credentials for. A query miss may refresh upstream; reload alone only reads its local list.
    func models(query: String?, reload: Bool) -> Signal<[ModelInfo], NoError>
    /// A model from the last list, if one came.
    func cachedModel(provider: String, id: String) -> ModelInfo?
    /// What the models cost over the last `days` days (0: all), by day in this phone's time zone; nil when the
    /// server cannot say.
    func usageReport(days: Int) -> Signal<UsageReport?, NoError>

    /// Its logins to model providers, their logins in progress and usage (docs/accounts.md): nil until the server
    /// said, and from a server too old to have them.
    var accountsState: AccountsState? { get }
    var accountsSignal: Signal<AccountsState?, NoError> { get }
    /// Asks an account's usage now (its screen opened), or every subscription account's.
    func refreshAccounts(_ id: String?)
    /// Starts a login on the server: `completion` gets its ID, or the reason it did not start.
    func startLogin(provider: String, type: String, completion: @escaping (Result<String, RequestError>) -> Void)
    func answerLogin(_ login: String, prompt: String, value: String, completion: @escaping (RequestError?) -> Void)
    func cancelLogin(_ login: String)
    /// Puts an account in use for its provider, for the whole server, from its runs' next request.
    func useAccount(_ id: String)
    /// Empty: no name of the user's.
    func renameAccount(_ id: String, label: String)
    func removeAccount(_ id: String)
}

extension TauServer {
    func models() -> Signal<[ModelInfo], NoError> {
        return self.models(query: nil, reload: false)
    }
}

/// What the screens need: conversations from every configured server (MultiStore), or canned data (MockStore).
protocol TauStore: ConversationStore {
    /// The configured servers, in the order the user keeps them.
    var servers: [TauServer] { get }
    /// After a server is added, removed, renamed or reordered.
    var serversSignal: Signal<[TauServer], NoError> { get }
    func server(_ slot: Int) -> TauServer?
    /// The server a conversation is on.
    func server(of id: Int) -> TauServer?
    /// A new conversation on that server. A draft until its first message.
    func createConversation(server slot: Int) -> Int
    /// A new chat moved to another server before its first message: a new draft there with what was written. Returns
    /// the chat's ID from now on.
    func relocateDraft(_ id: Int, toServer slot: Int) -> Int
    /// The servers, the one with the latest chat first: where New Chat starts one, and its menu's order.
    func recentServers() -> [TauServer]
    /// What an entry of a chat (a global ID) says, for a link to it: nil when it says nothing or cannot be had.
    func linkedEntryText(_ id: Int, entryId: Int, completion: @escaping (String?) -> Void)
    var isDemo: Bool { get }
    func addServer(address: String, token: String?, name: String?)
    func updateServer(_ slot: Int, address: String, token: String?, name: String?)
    func removeServer(_ slot: Int)
    func moveServer(from: Int, to: Int)
    func serverToken(_ slot: Int) -> String?
}

/// One server's conversations (ServerStore), or the canned ones.
protocol ConversationStore: AnyObject {
    /// Every server's status together: Telegram's chat list title.
    var connectionStatus: Signal<ConnectionStatus, NoError> { get }
    /// A conversation's run ended with an answer, live: Telegram's in-app banner shows it.
    var answers: Signal<ChatAnswer, NoError> { get }
    /// A chat's unsent input (docs: InputDrafts.swift); a chat not created yet has the New Chat draft.
    func inputDraft(_ id: Int) -> InputDraft?
    func setInputDraft(_ draft: InputDraft?, for id: Int)
    /// Stops syncing, before the app switches to another store.
    func close()

    func dialogsSignal() -> Signal<[DialogModel], NoError>
    func dialog(_ id: Int) -> DialogModel?
    func conversationSignal(_ id: Int) -> Signal<ConversationState, NoError>

    /// A new conversation, where the server starts chats. It stays a draft, out of the chat list, until the first
    /// message.
    func createConversation() -> Int
    func discardIfDraft(_ id: Int)
    /// Hide, on every device; `false` shows it again (the toast's Undo).
    func setHidden(_ id: Int, _ hidden: Bool)
    /// Forks the conversation at its last entry; `completion` gets the copy's id.
    func duplicateConversation(_ id: Int, completion: @escaping (Int) -> Void)
    /// A copy of the conversation up to just before `entryId`, as a draft until its first message (as an edit's fork,
    /// without the message). Nil when there is nothing before it.
    func forkBefore(entryId: Int, in id: Int) -> Int?
    /// Shows another version of an edited message (`message`: that version's). One reaching before the context's
    /// summary can't be shown in place: `completion` gets a fork showing it, a draft until its first message.
    func switchVersion(in id: Int, to message: Int, completion: @escaping (Int?) -> Void)
    /// Its background subagents' conversations, oldest first.
    func subagents(of id: Int) -> [DialogModel]
    /// Everything in the chat so far is read (a reply from a notification).
    func markSeen(_ id: Int)
    /// The user has seen the chat through `entryId`, its row on screen (docs/reading-position.md): the read marker goes
    /// that far, and the unread count counts the answers after it.
    func markSeen(_ id: Int, through entryId: Int)
    /// Mark as Read / Mark as Unread.
    func setUnread(_ id: Int, _ unread: Bool)
    func setArchived(_ id: Int, _ archived: Bool)
    /// A file of the chat (docs/files.md): where it is, as its row shows; fetching it; giving up fetching it.
    func fileStatus(_ file: FileAttachment, in id: Int) -> Signal<FileTransferStatus, NoError>
    /// How far a sending message's photo, its attachment at `index`, is on its way up: from 0 while it waits or is
    /// still being exported from the library, to 1 once the server has it.
    func uploadProgress(_ outgoingId: String, index: Int, in id: Int) -> Signal<Double, NoError>
    func downloadFile(_ file: FileAttachment, in id: Int)
    func cancelFileDownload(_ file: FileAttachment, in id: Int)
    /// Pin to the top of the list, or unpin; a new pin goes above the others.
    func setPinned(_ id: Int, _ pinned: Bool)

    /// Sends a message (docs/sending.md). While the agent works, a steer reaches it after its current step and a
    /// follow-up once its run ends; idle, both start a run.
    func send(_ text: String, attachments: [MessageAttachment], to id: Int, mode: SendMode)
    /// Rewrites a user message: the message gets a new version and the chat goes on from it (docs/edits-and-forks.md);
    /// one older than the context's summary, a fork just before it. Returns the conversation the chat should show from
    /// now on.
    func edit(messageId: Int, text: String, attachments: [MessageAttachment], in id: Int, completion: @escaping (Int) -> Void)
    /// Stops the agent. Queued messages come back to the input field, as pi's Escape returns them to the editor.
    func stop(_ id: Int)
    /// Stops the agent, as `stop`, and sends a new message at once.
    func stopAndSend(_ text: String, attachments: [MessageAttachment], in id: Int)
    /// Stops the agent and sends this queued message at once; the others come back to the input field.
    func sendNow(_ queued: QueuedMessage, in id: Int)
    /// Takes a queued message back before the agent gets it; `restore` puts its text in the input field (Edit).
    func withdraw(_ queued: QueuedMessage, in id: Int, restore: Bool)
    /// Queues a message again as a steer or a follow-up.
    func move(_ queued: QueuedMessage, in id: Int, to mode: SendMode)
    /// A refused message, sent again as a new one.
    func resend(_ outgoingId: String, in id: Int)
    /// Drops a refused message.
    func discard(_ outgoingId: String, in id: Int)
    /// What the chat must act on: withdrawn text for the input field, and notices.
    func chatEvents(_ id: Int) -> Signal<ChatEvent, NoError>
    func loadOlder(_ id: Int)
    /// Older history until `entryId` is loaded, to show a message found by search.
    func loadHistory(_ id: Int, through entryId: Int)
    /// Every server's conversations matching `query`, best first, a page of 20 from `offset`. `typing`: the last word
    /// is still being written, and matches as a prefix.
    func search(_ query: String, typing: Bool, offset: Int) -> Signal<SearchPage, NoError>
    /// One conversation's messages matching `query`, newest first.
    func searchConversation(_ id: Int, query: String, typing: Bool) -> Signal<ChatSearchResult, NoError>

    /// The chat's memory (docs/memory.md): on or off, whether it can still be chosen (a new chat before its first
    /// message), and whether to show it at all (memory on for its server, or in the chat).
    func chatMemory(_ id: Int) -> ChatMemory
    /// Chooses memory for a new chat, before its first message.
    func setChatMemory(_ id: Int, _ on: Bool)
    /// The conversation's model and thinking level (`pi.agent`).
    func agent(_ id: Int) -> AgentSettings
    func configure(_ id: Int, model: ModelInfo?, thinkingLevel: String?)
    /// Summarizes the context to free room; the transcript stays.
    func compact(_ id: Int)
    /// Asks the model again after a run that ended without an answer, on the context as it is (no message sent).
    func continueRun(_ id: Int)
    /// A name the user gave; the server's automatic naming never replaces it.
    func rename(_ id: Int, title: String)
    /// Starts a new context: the model forgets the conversation so far; the transcript stays.
    func resetContext(_ id: Int)
    /// What the conversation has spent, and how full its context is.
    func usage(_ id: Int) -> ConversationUsage

    func scrollState(_ id: Int) -> ChatScrollState?
    func setScrollState(_ state: ChatScrollState?, for id: Int)
    /// The newest point of the chat the user has seen, kept on the phone (docs/reading-position.md).
    func seenFrontier(_ id: Int) -> SeenFrontier?
    func setSeenFrontier(_ frontier: SeenFrontier?, for id: Int)
    func mintAttachmentId() -> Int
}

struct ChatMemory: Equatable {
    var on: Bool
    var choosable: Bool
    var shown: Bool

    static let none = ChatMemory(on: false, choosable: false, shown: false)
}

enum SendMode: Equatable {
    case steer
    case followUp
}

enum ChatEvent: Equatable {
    /// A withdrawn message's text, for the input field.
    case restoreInput(String)
    case notice(String)
}

extension ConversationStore {
    func send(_ text: String, to id: Int) {
        self.send(text, attachments: [], to: id, mode: .steer)
    }

    func send(_ text: String, attachments: [MessageAttachment], to id: Int) {
        self.send(text, attachments: attachments, to: id, mode: .steer)
    }
}

struct ModelInfo: Equatable {
    var provider: String
    var id: String
    var name: String
    var reasoning: Bool
    /// The thinking levels it has, `off` first (pi-ai's getSupportedThinkingLevels).
    var thinkingLevels: [String] = ["off"]
    /// Tokens the model takes in at most.
    var contextWindow: Int? = nil
}

/// Tokens and dollars, as pi-ai's `Usage`.
struct TokenUsage: Equatable {
    var input = 0
    var output = 0
    var cacheRead = 0
    var cacheWrite = 0
    var cost = 0.0

    static func + (lhs: TokenUsage, rhs: TokenUsage) -> TokenUsage {
        return TokenUsage(input: lhs.input + rhs.input, output: lhs.output + rhs.output, cacheRead: lhs.cacheRead + rhs.cacheRead, cacheWrite: lhs.cacheWrite + rhs.cacheWrite, cost: lhs.cost + rhs.cost)
    }
}

/// A conversation's spend (`pi.usage`) and how full its context is.
struct ConversationUsage: Equatable {
    /// Spend by `provider/modelId`, most expensive first.
    var models: [(model: String, usage: TokenUsage)]
    /// Tokens the model saw in the latest response of the current context, as pi's footer shows; nil before the
    /// first response of a context.
    var contextTokens: Int?
    var contextWindow: Int?
    /// Its prompt cache and the refreshes that kept it, once there is either.
    var cache: PromptCache? = nil
    /// A fork's: what the history it started with cost, in the chat it came from (not in `cost`).
    var spentBefore: Double? = nil

    var total: TokenUsage {
        return self.models.reduce(TokenUsage()) { $0 + $1.usage }
    }

    /// The whole spend: the answers, and the refreshes that kept the cache warm.
    var cost: Double {
        return self.total.cost + (self.cache?.cost ?? 0.0)
    }

    /// "24%" of the context window, or what is known of it.
    var contextPercent: Int? {
        guard let tokens = self.contextTokens, let window = self.contextWindow, window > 0 else {
            return nil
        }
        return Int((Double(tokens) / Double(window) * 100.0).rounded())
    }

    static func == (lhs: ConversationUsage, rhs: ConversationUsage) -> Bool {
        return lhs.models.map(\.model) == rhs.models.map(\.model) && lhs.models.map(\.usage) == rhs.models.map(\.usage) && lhs.contextTokens == rhs.contextTokens && lhs.contextWindow == rhs.contextWindow && lhs.cache == rhs.cache
    }
}

/// A conversation's prompt cache as the server keeps it (server/src/cache.ts): the provider keeps the prompt of the
/// last request a few minutes, and the next request that starts with it pays a tenth for it. The server refreshes it
/// before it expires, while a run works and, when that pays, a while after; `warming` while it does.
struct PromptCache: Equatable {
    /// When the last request or refresh wrote or read it, and how long the provider keeps it after that: only while
    /// it is in the cache of the conversation's model, which the next request reads. Nil for a model that declares no
    /// cache lifetime, after the model changed, or after compaction or a reset.
    var at: Date?
    var ttl: TimeInterval?
    var warming: Bool
    /// While warming between runs: when the entry is to expire after the last refresh the server plans. Nil while a
    /// run works, which keeps it as long as it does.
    var until: Date? = nil
    /// Refreshes over the conversation's life, what they cost, and what the requests they kept it for saved.
    var warms: Int
    var cost: Double
    var saved: Double

    /// When it expires: what refreshes keep it to, else its lifetime after the last write or read.
    var expiresAt: Date? {
        guard let at = self.at, let ttl = self.ttl else {
            return nil
        }
        return self.warming ? (self.until ?? .distantFuture) : at.addingTimeInterval(ttl)
    }

    func isWarm(now: Date = Date()) -> Bool {
        return self.expiresAt.map { now < $0 } ?? false
    }
}

/// Bytes on this phone for one server.
struct StorageUsage: Equatable {
    /// Cached transcripts, by conversation ID, largest first.
    var chats: [(id: Int, bytes: Int64)] = []
    /// Messages and photos not sent yet.
    var unsentBytes: Int64 = 0
    var draftBytes: Int64 = 0
    /// Photos fetched to show them.
    var mediaBytes: Int64 = 0
    /// Files fetched to open (Server/FileTransfer.swift), counted with the images.
    var fileBytes: Int64 = 0

    var cacheBytes: Int64 {
        return self.chats.reduce(0) { $0 + $1.bytes } + self.mediaBytes + self.fileBytes
    }

    static func == (lhs: StorageUsage, rhs: StorageUsage) -> Bool {
        return lhs.chats.map(\.id) == rhs.chats.map(\.id) && lhs.chats.map(\.bytes) == rhs.chats.map(\.bytes) && lhs.unsentBytes == rhs.unsentBytes && lhs.draftBytes == rhs.draftBytes && lhs.mediaBytes == rhs.mediaBytes && lhs.fileBytes == rhs.fileBytes
    }
}

/// A new answer of a chat, for its banner.
struct ChatAnswer: Equatable {
    var conversationId: Int
    var title: String
    var text: String
}

/// Compaction starts at `ratio` of the model's window, but never past `maxTokens`; off: only when the context overflows
/// or on request.
struct CompactionThreshold: Equatable {
    var enabled: Bool
    var ratio: Double
    var maxTokens: Int

    static let standard = CompactionThreshold(enabled: true, ratio: 0.9, maxTokens: 700_000)

    var json: [String: Any] {
        return ["enabled": self.enabled, "ratio": self.ratio, "maxTokens": self.maxTokens]
    }
}

struct ServerInfo: Equatable {
    /// The database's ID (`hello`): what a push names its server by.
    var serverId: String = ""
    var address: String
    var hostname: String
    var piRevision: String
}

struct AgentSettings: Equatable {
    var provider: String?
    var modelId: String?
    var thinkingLevel: String?

    /// As `conversation.fork`'s `agent`: the model and the thinking level, "off" too, since a fork would otherwise
    /// keep what the original had at the fork entry. Nil without a model.
    var forkPatch: JSONObject? {
        guard let provider = self.provider, let modelId = self.modelId else {
            return nil
        }
        return ["model": ["provider": provider, "modelId": modelId], "thinkingLevel": self.thinkingLevel ?? "off"]
    }
}

/// Scroll positions survive restarts, as Telegram keeps each chat's position.
final class ScrollStateStorage {
    private let key: String
    private var states: [String: [String: Double]]

    /// Each chat's seen frontier (docs/reading-position.md): its row and how far down it.
    private let frontierKey: String
    private var frontiers: [String: [String: Double]]

    init(namespace: String) {
        self.key = "scroll.\(namespace)"
        self.states = UserDefaults.standard.dictionary(forKey: self.key) as? [String: [String: Double]] ?? [:]
        self.frontierKey = "frontier.\(namespace)"
        self.frontiers = UserDefaults.standard.dictionary(forKey: self.frontierKey) as? [String: [String: Double]] ?? [:]
    }

    func frontier(_ id: Int) -> SeenFrontier? {
        guard let value = self.frontiers["\(id)"], let messageId = value["m"], let depth = value["d"] else {
            return nil
        }
        return SeenFrontier(messageId: Int(messageId), depth: CGFloat(depth))
    }

    func setFrontier(_ frontier: SeenFrontier?, for id: Int) {
        if let frontier {
            self.frontiers["\(id)"] = ["m": Double(frontier.messageId), "d": Double(frontier.depth)]
        } else {
            self.frontiers.removeValue(forKey: "\(id)")
        }
        UserDefaults.standard.set(self.frontiers, forKey: self.frontierKey)
    }

    func get(_ id: Int) -> ChatScrollState? {
        guard let value = self.states["\(id)"], let messageId = value["m"], let offset = value["o"] else {
            return nil
        }
        return ChatScrollState(messageId: Int(messageId), offset: CGFloat(offset), height: value["h"].map { CGFloat($0) })
    }

    func set(_ state: ChatScrollState?, for id: Int) {
        if let state {
            var value = ["m": Double(state.messageId), "o": Double(state.offset)]
            if let height = state.height {
                value["h"] = Double(height)
            }
            self.states["\(id)"] = value
        } else {
            self.states.removeValue(forKey: "\(id)")
        }
        UserDefaults.standard.set(self.states, forKey: self.key)
    }
}
