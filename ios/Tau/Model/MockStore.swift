import UIKit
import SwiftSignalKit

/// In-memory stand-in for the tau server. Sending a message streams a canned answer the way the server does: a partial
/// message that grows every ~100 ms (one `pi.live` commit each), then a final entry.
final class MockStore: TauStore, TauServer {
    private var dialogs: [Int: DialogModel] = [:]
    private var conversations: [Int: ConversationState] = [:]
    private var nextId = 10_000

    private let dialogsPromise = ValuePromise<[DialogModel]>([], ignoreRepeated: true)
    private var conversationPromises: [Int: ValuePromise<ConversationState>] = [:]
    private var streams: [Int: SwiftSignalKit.Timer] = [:]
    /// Where the user left each chat, as Telegram keeps it in the chat's interface state.
    private var scrollStates: [Int: ChatScrollState] = [:]
    /// New conversations with no message yet: not in the chat list, and gone if left empty.
    private var drafts = Set<Int>()

    init() {
        let now = Date()
        let seeds: [(String, String, [(MessageRole, String)])] = [
            ("Fix flaky login test", "~/work/webapp", [
                (.user, "The login test fails about one run in five on CI. Can you find out why?"),
                (.assistant, "I'll look at the test and the code it exercises."),
                (.tool(name: "bash"), "$ npm test -- login --repeat 20\n4 of 20 runs failed: expected redirect to /home, got /login"),
                (.assistant, "The test clicks **Sign in** before the CSRF token request resolves. When the token arrives late, the form posts without it and the server redirects back to `/login`.\n\nI'll make the test wait for the token request first."),
                (.tool(name: "edit"), "test/login.spec.ts: +2 -0"),
                (.assistant, "Done. 50 consecutive runs pass now."),
            ]),
            ("tau server", "~/work/tau", [
                (.user, "Add a cwd picker to the protocol"),
                (.assistant, "Added `fs.list`, validated `cwd` on create and configure, and put each conversation's cwd in its dialog."),
            ]),
            ("Rust borrow checker", "~/src/engine", [
                (.user, "Why does this not compile? `let a = &mut v; v.push(1); a.len()`"),
                (.assistant, "`a` holds a mutable borrow of `v` until its last use, `a.len()`. `v.push(1)` needs a second mutable borrow while the first is still alive, which Rust forbids. Move `a.len()` before the push, or take the borrow after it."),
            ]),
            ("Release notes", "~/work/webapp", [
                (.user, "Draft release notes for 2.4 from the merged PRs"),
                (.assistant, "Here's a draft:\n\n**2.4**\n- Faster search on large projects\n- Dark mode for the settings page\n- Fixed: uploads over 2 GB failed silently"),
                (.user, "Compare the three storage backends in a table"),
                (.assistant, MockStore.tableAnswer),
            ]),
        ]
        for (index, seed) in seeds.enumerated() {
            let id = index + 1
            var messages: [ChatMessage] = []
            var date = now.addingTimeInterval(-Double(index) * 3_600 * 7 - 600)
            for (role, text) in seed.2 {
                messages.append(ChatMessage(id: self.mintId(), role: role, text: text, date: date))
                date = date.addingTimeInterval(20)
            }
            self.conversations[id] = ConversationState(messages: messages, streaming: nil, busy: false)
            self.dialogs[id] = DialogModel(id: id, title: seed.0, model: "claude-opus-5-5", last: nil, busy: false)
            self.refreshDialog(id)
        }
        // The canned timers' chats (docs/timers.md), for their menus.
        self.dialogs[2]?.timers = 1
        self.dialogs[3]?.timers = 1

        // A long conversation, to scroll.
        let longId = seeds.count + 1
        var messages: [ChatMessage] = []
        var date = now.addingTimeInterval(-86_400 * 3)
        for i in 0 ..< 300 {
            let role: MessageRole = i % 2 == 0 ? .user : .assistant
            let text = i % 2 == 0
                ? "Question \(i / 2 + 1): \(MockStore.questions[(i / 2) % MockStore.questions.count])"
                : MockStore.answers[(i / 2) % MockStore.answers.count]
            messages.append(ChatMessage(id: self.mintId(), role: role, text: text, date: date))
            date = date.addingTimeInterval(97)
        }
        self.conversations[longId] = ConversationState(messages: messages, streaming: nil, busy: false)
        self.dialogs[longId] = DialogModel(id: longId, title: "Long conversation", model: "claude-opus-5-5", last: nil, busy: false)
        self.refreshDialog(longId)
        // Formulas as models write them, in every place Markdown puts them.
        let mathId = seeds.count + 2
        let mathMessages = MockStore.mathAnswers.enumerated().map { index, text in
            ChatMessage(id: self.mintId(), role: index % 2 == 0 ? .user : .assistant, text: text, date: now.addingTimeInterval(-7_200 + Double(index) * 30))
        }
        self.conversations[mathId] = ConversationState(messages: mathMessages, streaming: nil, busy: false)
        self.dialogs[mathId] = DialogModel(id: mathId, title: "Math stress", model: "claude-opus-5-5", last: nil, busy: false)
        self.refreshDialog(mathId)
        // A chat its timers fire into (docs/timers.md): the call that set one, a fire with something to say, and a quiet one.
        let briefId = seeds.count + 3
        self.conversations[briefId] = ConversationState(messages: self.briefMessages(now: now), streaming: nil, busy: false)
        self.dialogs[briefId] = DialogModel(id: briefId, title: "Morning brief", model: "claude-opus-5-5", last: nil, busy: false)
        self.dialogs[briefId]?.timers = 2
        self.refreshDialog(briefId)
        // Some unread answers, and one chat in the archive, to show the badges and Archived Chats.
        self.dialogs[2]?.unreadCount = 2
        self.dialogs[3]?.markedUnread = true
        self.dialogs[seeds.count]?.archived = true
        self.publishDialogs()
    }

    /// The Morning brief chat: as the server's entries build it (ConversationReplica, `tau.timer`).
    private func briefMessages(now: Date) -> [ChatMessage] {
        let calendar = Calendar.current
        let today = calendar.date(bySettingHour: 9, minute: 0, second: 0, of: now)!
        let yesterday = calendar.date(byAdding: .day, value: -1, to: today)!
        let set = calendar.date(byAdding: .hour, value: -13, to: yesterday)!
        func fire(_ n: Int, at date: Date) -> ChatMessage {
            var card = ChannelCard(kind: .received, channel: "Weekdays at 09:00", sender: "Morning brief", senderId: nil, text: self.mockPrompts[1] ?? "", state: "fire \(n)")
            card.isTimer = true
            var tool = ToolCallInfo(callId: "timer-\(n)", name: "timer", summary: "", status: .done, output: nil, childConversationId: nil)
            tool.timerId = 1
            tool.channel = card
            return ChatMessage(id: self.mintId(), role: .tool(name: "timer"), text: "", date: date, tool: tool)
        }
        func call(_ summary: String, output: String, at date: Date) -> ChatMessage {
            let tool = ToolCallInfo(callId: "call-\(self.nextId)", name: "timer", summary: summary, status: .done, output: output, childConversationId: nil)
            return ChatMessage(id: self.mintId(), role: .tool(name: "timer"), text: "", date: date, tool: tool)
        }
        return [
            ChatMessage(id: self.mintId(), role: .user, text: "Every weekday at 9, brief me on the day: the weather, my calendar, and anything new in the chats I left working. Keep it short.", date: set),
            call(TimerFireText.summary(["action": "set", "title": "Morning brief", "daily": "09:00", "days": ["mon", "tue", "wed", "thu", "fri"]]), output: "Set. Timer 1 \"Morning brief\": Weekdays at 09:00, next Mon 2026-12-21 09:00 GMT+8 (in 13h 0m).", at: set.addingTimeInterval(4)),
            ChatMessage(id: self.mintId(), role: .assistant, text: "Set: **Morning brief**, weekdays at 9:00, from tomorrow. If a morning has nothing worth saying, I'll stay quiet.", date: set.addingTimeInterval(6)),
            fire(11, at: yesterday),
            ChatMessage(id: self.mintId(), role: .assistant, text: "**Monday.** 7°C and clear, rain from 17:00: take an umbrella.\n\n- 10:30 design review, 15:00 dentist\n- *Fix flaky login test* finished overnight: 50 runs pass", date: yesterday.addingTimeInterval(40)),
            fire(12, at: today),
            call(TimerFireText.summary(["action": "quiet"]), output: "Quiet: this answer will not notify the user. Answer briefly.", at: today.addingTimeInterval(20)),
            ChatMessage(id: self.mintId(), role: .assistant, text: "Nothing new since yesterday.", date: today.addingTimeInterval(22)),
        ]
    }

    static let mathAnswers: [String] = [
        "Show me some calculus",
        #"""
        The Gaussian integral is $\int_{-\infty}^{\infty} e^{-x^2}\,dx = \sqrt{\pi}$, and the limit $\lim_{x \to 0} \frac{\sin x}{x} = 1$.

        $$
        \frac{d}{dx}\left( \int_{a}^{x} f(t)\,dt \right) = f(x)
        $$

        Taylor: \( e^x = \sum_{n=0}^{\infty} \frac{x^n}{n!} \) and display \[ \sin x = x - \frac{x^3}{3!} + \frac{x^5}{5!} - \cdots \]
        """#,
        "Linear algebra and probability",
        #"""
        1. The normal equations give $\hat{\boldsymbol{\beta}} = (X^\top X)^{-1} X^\top \mathbf{y}$.
        2. For a matrix $A = \begin{pmatrix} a & b \\ c & d \end{pmatrix}$, $\det A = ad - bc$.
        3. Bayes: $P(A \mid B) = \dfrac{P(B \mid A)\,P(A)}{P(B)}$

        - Expectation $\mathbb{E}[X] = \sum_x x\,p(x)$, variance $\operatorname{Var}(X) = \mathbb{E}[X^2] - \mathbb{E}[X]^2$
        - Markov: $\Pr[X \ge t] \le \frac{\mathbb{E}[X]}{t}$ for $t > 0$

        > Note: $\|\mathbf{x}\|_2 = \sqrt{\sum_i x_i^2}$ inside a quote.

        | Quantity | Formula |
        |---|---|
        | Mean | $\mu = \frac{1}{n}\sum_i x_i$ |
        | Std | $\sigma = \sqrt{\frac{1}{n}\sum_i (x_i - \mu)^2}$ |
        """#,
        "Piecewise and aligned",
        #"""
        $$
        f(x) = \begin{cases}
        x^2 & \text{if } x \ge 0 \\
        -x & \text{otherwise}
        \end{cases}
        $$

        $$
        \begin{align}
        (a+b)^2 &= a^2 + 2ab + b^2 \\
        &\le 2(a^2 + b^2)
        \end{align}
        $$

        $$\begin{equation} E = mc^2 \tag{1} \end{equation}$$

        $$\operatorname*{arg\,max}_{\theta} \; \mathcal{L}(\theta) \quad\text{and}\quad \underbrace{a + \cdots + a}_{n \text{ times}} = na$$

        $$x \xrightarrow{f} y \implies \overset{?}{=} \quad \boxed{42}$$
        """#,
        "Edge cases",
        #"""
        Prices like $5 and $10 stay text, as does a lone $ sign. Escaped \$ too.

        Inline at the end of a sentence $a^2+b^2=c^2$. Then $x$, $y$ and $z$ with punctuation.

        Code is untouched: `$not math$` and

        ```python
        cost = "$" + str(x)  # $y$
        ```

        A long display formula that must shrink to fit the column:

        $$\sum_{i=1}^{n} \sum_{j=1}^{m} \left( a_{ij} + b_{ij} \right)^2 = \sum_{i=1}^{n} \sum_{j=1}^{m} a_{ij}^2 + 2 \sum_{i,j} a_{ij} b_{ij} + \sum_{i,j} b_{ij}^2$$

        Sets: $\{x \in \mathbb{R} \mid x > 0\}$, $A \subseteq B$, $\emptyset$, $\forall \epsilon > 0\ \exists \delta > 0$.
        Logic: $p \land q \Rightarrow \neg r$, $\therefore$ done. Not equal $a \not\equiv b \pmod{n}$.
        Greek $\alpha, \beta, \gamma, \Gamma, \varphi, \omega$ and $45^\circ$.
        Typed as Unicode: $x ∈ ℝ, a ≤ b, α → β$. Symbols $A \vdash B$, $f \hookrightarrow g$, $a \lesssim b$, $\checkmark$.
        """#,
    ]

    func dialogsSignal() -> Signal<[DialogModel], NoError> {
        return self.dialogsPromise.get()
    }

    func dialog(_ id: Int) -> DialogModel? {
        return self.dialogs[id]
    }

    func conversationSignal(_ id: Int) -> Signal<ConversationState, NoError> {
        return self.promise(id).get()
    }

    var connectionStatus: Signal<ConnectionStatus, NoError> {
        return .single(.online)
    }

    var serverInfo: ServerInfo? {
        return nil
    }

    private var inputDrafts: [String: InputDraft] = [:]

    func inputDraft(_ id: Int) -> InputDraft? {
        return self.inputDrafts[InputDraftStorage.key(id)]
    }

    func setInputDraft(_ draft: InputDraft?, for id: Int) {
        self.inputDrafts[InputDraftStorage.key(id)] = draft.flatMap { $0.isEmpty ? nil : $0 }
    }

    // MARK: - One demo server

    let slot = 0
    let name = "demo"
    let address = "demo"
    let status: ConnectionStatus = .online
    let latency: Double? = 0.012
    private(set) var defaultThinkingLevel = "off"

    func setDefaultThinkingLevel(_ level: String) {
        self.defaultThinkingLevel = level
    }

    private(set) var cacheWarming = "idle"

    func setCacheWarming(_ mode: String) {
        self.cacheWarming = mode
    }

    private(set) var compaction = CompactionThreshold.standard

    func setCompaction(_ threshold: CompactionThreshold) {
        self.compaction = threshold
    }

    private(set) var subagentDepth = 2

    func setSubagentDepth(_ depth: Int) {
        self.subagentDepth = depth
    }

    private(set) var timeZone: String?

    var systemTimeZone: String {
        return TimeZone.current.identifier
    }

    func setTimeZone(_ zone: String?) {
        self.timeZone = zone
    }

    // MARK: - Timers (docs/timers.md): a few canned ones, changed in place.

    private lazy var mockTimers: [TimerInfo] = {
        let calendar = Calendar.current
        let now = Date()
        func at(days: Int, hour: Int, minute: Int = 0) -> Date {
            let day = calendar.date(byAdding: .day, value: days, to: calendar.startOfDay(for: now))!
            return calendar.date(bySettingHour: hour, minute: minute, second: 0, of: day)!
        }
        let tomorrowNine = at(days: 1, hour: 9)
        return [
            TimerInfo(id: 1, conversationId: 7, title: "Morning brief", schedule: "Weekdays at 09:00", state: .active, nextAt: tomorrowNine, fires: 12, createdAt: now.addingTimeInterval(-86_400 * 16), lastAt: at(days: 0, hour: 9)),
            TimerInfo(id: 2, conversationId: 2, title: "Fare to Chengdu under ¥800", schedule: "Every 6h", state: .active, nextAt: now.addingTimeInterval(3_600 * 2 + 600), fires: 31, createdAt: now.addingTimeInterval(-86_400 * 8), lastAt: now.addingTimeInterval(-3_600 * 4 + 600), skipped: 2),
            TimerInfo(id: 3, conversationId: 3, title: "See a doctor about the cough", schedule: "Every 3d", state: .active, nextAt: at(days: 2, hour: 19, minute: 30), fires: 4, createdAt: now.addingTimeInterval(-86_400 * 12), lastAt: at(days: -1, hour: 19, minute: 30)),
            TimerInfo(id: 4, conversationId: 7, title: "Weekly review", schedule: "Every Sun at 20:00", state: .paused, nextAt: nil, fires: 3, createdAt: now.addingTimeInterval(-86_400 * 30), lastAt: at(days: -8, hour: 20)),
            TimerInfo(id: 5, conversationId: 2, title: "Check the deploy's error rate", schedule: "Every 2h", state: .ended, nextAt: nil, fires: 12, createdAt: now.addingTimeInterval(-86_400 * 3), lastAt: at(days: -2, hour: 14), times: 12, endedAt: at(days: -2, hour: 14)),
        ]
    }()

    private let mockPrompts: [Int: String] = [
        1: "Brief me on the day: the weather in Shanghai, my calendar, and anything new in the chats I left working. Three short paragraphs at most. If there is nothing worth saying, go quiet.",
        2: "Check the fares from Shanghai to Chengdu for Jan 18–20 (flights-cn). Tell me only when one is under ¥800, with the flight and how to book it. Otherwise go quiet.",
        3: "They have coughed for three weeks and keep putting off a doctor. Check in: ask how the cough is, and bring one new thing each time (a clinic with a Saturday slot, a reason to go). Stop once they have been.",
        4: "Go through the week's chats and commits and write a short review: what got done, what is stuck, what to do next week.",
        5: "Look at the deploy's error rate over the last two hours. Say something only if it is above 0.5%.",
    ]

    func timers(conversationId: Int?) -> Signal<[TimerInfo], RequestError> {
        return .single(self.mockTimers.filter { conversationId == nil || $0.conversationId == conversationId })
    }

    func timer(_ id: Int) -> Signal<TimerDetail, RequestError> {
        guard let timer = self.mockTimers.first(where: { $0.id == id }) else {
            return .fail(RequestError(code: "not_found", message: "No timer \(id)"))
        }
        let last = timer.lastAt ?? Date()
        let step: TimeInterval = timer.id == 2 ? 6 * 3_600 : timer.id == 3 ? 3 * 86_400 : 86_400
        var recent: [TimerFire] = []
        for index in 0 ..< min(timer.fires, 6) {
            let n = timer.fires - index
            recent.append(TimerFire(n: n, at: last.addingTimeInterval(-step * Double(index)), quiet: timer.id == 2 && index != 3, status: .answered, entryId: nil))
        }
        if timer.id == 2 {
            recent.insert(TimerFire(n: nil, at: last.addingTimeInterval(-step * 2.0 + 60), dropped: true, status: nil), at: 2)
        }
        return .single(TimerDetail(timer: timer, prompt: self.mockPrompts[id] ?? "", recent: recent))
    }

    func timerAction(_ id: Int, _ action: TimerAction) -> Signal<TimerInfo, RequestError> {
        guard let index = self.mockTimers.firstIndex(where: { $0.id == id }) else {
            return .fail(RequestError(code: "not_found", message: "No timer \(id)"))
        }
        var timer = self.mockTimers[index]
        switch action {
        case .run:
            timer.fires += 1
            timer.lastAt = Date()
        case .pause:
            timer.state = .paused
            timer.nextAt = nil
        case .resume:
            timer.state = .active
            timer.nextAt = Date().addingTimeInterval(3_600 * 14)
        case .cancel:
            timer.state = .cancelled
            timer.nextAt = nil
            timer.endedAt = Date()
        }
        self.mockTimers[index] = timer
        return .single(timer)
    }

    // MARK: - Memory (docs/memory.md): a few canned files, changed in place.

    private(set) var memory = MemorySettings(enabled: true, dreamModel: nil, dreamScope: "memory")
    private var memoryFiles: [String: (content: String, seq: Int, time: Date)] = [
        "/profile.md": ("Ada, a software engineer in Lisbon.\nWorks on tau: its server in TypeScript, its iOS app in Swift.", 3, Date().addingTimeInterval(-86_400)),
        "/preferences.md": ("- Short answers; tables for comparisons.\n- Portuguese for conversation, English for code and commits.", 5, Date().addingTimeInterval(-7_200)),
        "/topics/diet.md": ("---\ndescription: Diet and food constraints; read before suggesting food or restaurants\n---\n- 2026-12: vegetarian", 8, Date().addingTimeInterval(-3_600)),
        "/projects/tau.md": ("---\ndescription: tau's design decisions; read when working on tau\n---\n- Memory: files with versions, dreaming at 5:12.", 9, Date().addingTimeInterval(-600)),
    ]
    private var memorySeq = 9
    private var chatMemories: [Int: Bool] = [:]

    func setMemoryEnabled(_ enabled: Bool) {
        self.memory.enabled = enabled
    }

    func setMemoryDreamModel(_ model: ModelInfo?) {
        self.memory.dreamModel = model.map { "\($0.provider)/\($0.id)" }
    }

    func setMemoryDreamScope(_ scope: String) {
        self.memory.dreamScope = scope
    }

    func memoryOverview() -> Signal<MemoryOverview, RequestError> {
        let files = self.memoryFiles.sorted { $0.key < $1.key }.compactMap { path, file in
            MemoryFile(json: ["path": path, "seq": file.seq, "bytes": file.content.utf8.count, "time": file.time.timeIntervalSince1970 * 1000.0, "description": descriptionOf(file.content) as Any])
        }
        return .single(MemoryOverview(files: files, dream: MemoryDream(conversationId: 1, started: Date().addingTimeInterval(-3_600 * 5), ended: Date().addingTimeInterval(-3_600 * 5 + 95), ok: true)))
    }

    func memoryFile(_ path: String) -> Signal<MemoryFileDetail, RequestError> {
        guard let file = self.memoryFiles[path] else {
            return .fail(RequestError(code: "not_found", message: "No memory file \(path)"))
        }
        let versions = [
            MemoryChange(json: ["seq": file.seq, "path": path, "time": file.time.timeIntervalSince1970 * 1000.0, "conversationId": 1, "entryId": 3], globalId: { $0 })!,
            MemoryChange(json: ["seq": file.seq - 1, "path": path, "time": file.time.timeIntervalSince1970 * 1000.0 - 86_400_000.0], globalId: { $0 })!,
        ]
        return .single(MemoryFileDetail(path: path, content: file.content, seq: file.seq, versions: versions))
    }

    func memoryVersion(_ seq: Int, path: String) -> Signal<String?, RequestError> {
        return .single(self.memoryFiles[path]?.content)
    }

    func memoryChanges(before: Int?) -> Signal<[MemoryChange], RequestError> {
        guard before == nil else {
            return .single([])
        }
        return .single(self.memoryFiles.sorted { $0.value.seq > $1.value.seq }.compactMap { path, file in
            MemoryChange(json: ["seq": file.seq, "path": path, "time": file.time.timeIntervalSince1970 * 1000.0, "conversationId": 1], globalId: { $0 })
        })
    }

    func writeMemory(path: String, content: String, seq: Int?) -> Signal<Int, RequestError> {
        if let current = self.memoryFiles[path], current.seq != seq {
            return .fail(RequestError(code: "busy", message: "\(path) is at version \(current.seq) now"))
        }
        self.memorySeq += 1
        self.memoryFiles[path] = (content, self.memorySeq, Date())
        return .single(self.memorySeq)
    }

    func deleteMemory(path: String, seq: Int) -> Signal<Int, RequestError> {
        self.memoryFiles[path] = nil
        self.memorySeq += 1
        return .single(self.memorySeq)
    }

    func redactMemory(seq: Int) -> Signal<Void, RequestError> {
        return .single(())
    }

    func dreamNow() -> Signal<Int, RequestError> {
        return .single(1)
    }

    func memoryDreams() -> Signal<[MemoryDream], RequestError> {
        let day = 86_400.0
        return .single([
            MemoryDream(conversationId: 1, started: Date().addingTimeInterval(-3_600 * 5), ended: Date().addingTimeInterval(-3_600 * 5 + 95), ok: true, files: 3),
            MemoryDream(conversationId: 1, started: Date().addingTimeInterval(-3_600 * 5 - day), ended: Date().addingTimeInterval(-3_600 * 5 - day + 4), ok: true, files: 0),
            MemoryDream(conversationId: 1, started: Date().addingTimeInterval(-3_600 * 5 - day * 2), ended: Date().addingTimeInterval(-3_600 * 5 - day * 2 + 30), ok: false, files: 0),
        ])
    }

    func chatMemory(_ id: Int) -> ChatMemory {
        let isDraft = self.drafts.contains(id)
        let on = self.chatMemories[id] ?? self.memory.enabled
        return ChatMemory(on: on, choosable: isDraft && self.memory.enabled, shown: self.memory.enabled || on)
    }

    func setChatMemory(_ id: Int, _ on: Bool) {
        self.chatMemories[id] = on
    }

    var servers: [TauServer] {
        return [self]
    }

    var serversSignal: Signal<[TauServer], NoError> {
        return .single([self])
    }

    func server(_ slot: Int) -> TauServer? {
        return self
    }

    func server(of id: Int) -> TauServer? {
        return self
    }

    func createConversation(server slot: Int) -> Int {
        return self.createConversation()
    }

    func recentServers() -> [TauServer] {
        return [self]
    }

    func linkedEntryText(_ id: Int, entryId: Int, completion: @escaping (String?) -> Void) {
        completion(nil)
    }

    let isDemo = true

    var answers: Signal<ChatAnswer, NoError> {
        return .never()
    }

    func storageUsage() -> StorageUsage {
        return StorageUsage(chats: self.dialogs.keys.sorted().map { ($0, Int64(40_000 * $0)) }, unsentBytes: 0, draftBytes: 120)
    }

    func clearCache() {
    }

    var canPush: Bool {
        return false
    }

    var pushAlerts: Bool {
        return false
    }

    func setPushAlerts(_ value: Bool) {}

    func relocateDraft(_ id: Int, toServer slot: Int) -> Int {
        return id
    }

    func addServer(address: String, token: String?, name: String?) {
    }

    func updateServer(_ slot: Int, address: String, token: String?, name: String?) {
    }

    func removeServer(_ slot: Int) {
    }

    func moveServer(from: Int, to: Int) {
    }

    func serverToken(_ slot: Int) -> String? {
        return nil
    }

    private(set) var defaultModel: String? = "anthropic/claude-opus-5-5"

    func setDefaultModel(_ model: ModelInfo) {
        self.defaultModel = "\(model.provider)/\(model.id)"
    }

    func markSeen(_ id: Int) {
        guard let dialog = self.dialogs[id], dialog.isUnread else {
            return
        }
        self.dialogs[id]?.unreadCount = 0
        self.dialogs[id]?.markedUnread = false
        self.publishDialogs()
    }

    func setUnread(_ id: Int, _ unread: Bool) {
        self.dialogs[id]?.markedUnread = unread
        if !unread {
            self.dialogs[id]?.unreadCount = 0
        }
        self.publishDialogs()
    }

    func setArchived(_ id: Int, _ archived: Bool) {
        self.dialogs[id]?.archived = archived
        self.publishDialogs()
    }

    func fileStatus(_ file: FileAttachment, in id: Int) -> Signal<FileTransferStatus, NoError> {
        return .single(file.localURL.map { .local($0) } ?? .remote)
    }

    func uploadProgress(_ outgoingId: String, index: Int, in id: Int) -> Signal<Double, NoError> {
        return .single(1.0)
    }

    func downloadFile(_ file: FileAttachment, in id: Int) {
    }

    func cancelFileDownload(_ file: FileAttachment, in id: Int) {
    }

    func setPinned(_ id: Int, _ pinned: Bool) {
        self.dialogs[id]?.pinned = pinned ? Date().timeIntervalSince1970 * 1000.0 : nil
        self.publishDialogs()
    }

    func close() {
        for stream in self.streams.values {
            stream.invalidate()
        }
    }

    func stop(_ id: Int) {
        let queued = self.conversations[id]?.queued ?? []
        self.conversations[id]?.queued = []
        self.abortStream(id)
        for message in queued {
            self.emit(id, .restoreInput(message.text))
        }
    }

    func stopAndSend(_ text: String, attachments: [MessageAttachment], in id: Int) {
        self.stop(id)
        self.send(text, attachments: attachments, to: id, mode: .steer)
    }

    func sendNow(_ queued: QueuedMessage, in id: Int) {
        let others = (self.conversations[id]?.queued ?? []).filter { $0.id != queued.id }
        self.conversations[id]?.queued = []
        self.abortStream(id)
        for message in others {
            self.emit(id, .restoreInput(message.text))
        }
        self.send(queued.text, attachments: [], to: id, mode: .steer)
    }

    func withdraw(_ queued: QueuedMessage, in id: Int, restore: Bool) {
        self.conversations[id]?.queued.removeAll { $0.id == queued.id }
        self.publish(id)
        if restore {
            self.emit(id, .restoreInput(queued.text))
        }
    }

    func move(_ queued: QueuedMessage, in id: Int, to mode: SendMode) {
        guard let index = self.conversations[id]?.queued.firstIndex(where: { $0.id == queued.id }) else {
            return
        }
        self.conversations[id]?.queued[index].mode = mode == .steer ? .steer : .followUp
        self.publish(id)
    }

    func resend(_ outgoingId: String, in id: Int) {
    }

    func discard(_ outgoingId: String, in id: Int) {
    }

    private var eventSubscribers: [Int: Bag<(ChatEvent) -> Void>] = [:]

    private func emit(_ id: Int, _ event: ChatEvent) {
        for subscriber in self.eventSubscribers[id]?.copyItems() ?? [] {
            subscriber(event)
        }
    }

    func chatEvents(_ id: Int) -> Signal<ChatEvent, NoError> {
        return Signal { [weak self] subscriber in
            guard let self else {
                return EmptyDisposable
            }
            let bag = self.eventSubscribers[id] ?? Bag()
            self.eventSubscribers[id] = bag
            let index = bag.add { subscriber.putNext($0) }
            return ActionDisposable { [weak bag] in
                Queue.mainQueue().async {
                    bag?.remove(index)
                }
            }
        } |> runOn(Queue.mainQueue())
    }

    private func abortStream(_ id: Int) {
        self.streams[id]?.invalidate()
        self.streams[id] = nil
        if var state = self.conversations[id] {
            if let streaming = state.streaming {
                state.messages.append(streaming)
            }
            state.streaming = nil
            state.busy = false
            self.conversations[id] = state
            self.publish(id)
        }
    }

    func loadHistory(_ id: Int, through entryId: Int) {
    }

    func search(_ query: String, typing: Bool, offset: Int) -> Signal<SearchPage, NoError> {
        return .single(SearchPage(matches: [], hasMore: false, terms: []))
    }

    func searchConversation(_ id: Int, query: String, typing: Bool) -> Signal<ChatSearchResult, NoError> {
        return .single(ChatSearchResult(entryIds: [], terms: []))
    }

    func loadOlder(_ id: Int) {
    }

    func cachedModel(provider: String, id: String) -> ModelInfo? {
        return ModelInfo(provider: provider, id: id, name: id, reasoning: true, thinkingLevels: ["off", "minimal", "low", "medium", "high"])
    }

    func models(query: String?, reload: Bool) -> Signal<[ModelInfo], NoError> {
        return .single([
            ModelInfo(provider: "anthropic", id: "claude-opus-5-5", name: "Claude Opus 5.5", reasoning: true),
            ModelInfo(provider: "anthropic", id: "claude-haiku-5-5", name: "Claude Haiku 5.5", reasoning: true),
        ])
    }

    func agent(_ id: Int) -> AgentSettings {
        return AgentSettings(provider: "anthropic", modelId: self.dialogs[id]?.model, thinkingLevel: nil)
    }

    func configure(_ id: Int, model: ModelInfo?, thinkingLevel: String?) {
        if let model {
            self.dialogs[id]?.model = model.id
            self.publish(id)
        }
    }

    func compact(_ id: Int) {
    }

    func continueRun(_ id: Int) {
    }

    func usage(_ id: Int) -> ConversationUsage {
        return ConversationUsage(models: [("anthropic/claude-opus-5-5", TokenUsage(input: 1_204, output: 18_330, cacheRead: 412_900, cacheWrite: 38_200, cost: 0.87))], contextTokens: 41_200, contextWindow: 200_000, cache: PromptCache(at: Date().addingTimeInterval(-48.0), ttl: 300.0, warming: true, warms: 4, cost: 0.12, saved: 1.30))
    }

    func usageReport(days: Int) -> Signal<UsageReport?, NoError> {
        return .single(nil)
    }

    // MARK: - Accounts

    private let accountsPromise = ValuePromise<AccountsState?>(MockStore.demoAccounts(), ignoreRepeated: true)
    private(set) var accountsState: AccountsState? = MockStore.demoAccounts() {
        didSet {
            self.accountsPromise.set(self.accountsState)
        }
    }

    var accountsSignal: Signal<AccountsState?, NoError> {
        return self.accountsPromise.get()
    }

    private static func demoAccounts() -> AccountsState {
        let now = Date()
        var state = AccountsState()
        state.accounts = [
            ProviderAccount(id: "a1", provider: "anthropic", providerName: "Anthropic", type: "oauth", email: "me@example.com", plan: "Max", active: true, usage: PlanUsage(at: now, windows: [
                UsageWindow(id: "5h", label: "5h", title: "5-Hour Limit", usedPercent: 42, resetsAt: now.addingTimeInterval(2 * 3600 + 14 * 60), seconds: 5 * 3600),
                UsageWindow(id: "week", label: "Week", title: "Weekly Limit", usedPercent: 71, resetsAt: now.addingTimeInterval(3 * 86_400 + 5 * 3600), seconds: 7 * 86_400),
            ], credits: "$4.20 of $50.00 spent")),
            ProviderAccount(id: "a2", provider: "anthropic", providerName: "Anthropic", type: "oauth", label: "Work", email: "work@example.com", plan: "Pro", active: false, usage: PlanUsage(at: now, windows: [
                UsageWindow(id: "5h", label: "5h", usedPercent: 3, resetsAt: now.addingTimeInterval(4 * 3600), seconds: 5 * 3600),
                UsageWindow(id: "week", label: "Week", usedPercent: 18, resetsAt: now.addingTimeInterval(5 * 86_400), seconds: 7 * 86_400),
            ])),
            ProviderAccount(id: "a3", provider: "openai-codex", providerName: "OpenAI Codex", type: "oauth", email: "me@example.com", plan: "Plus", active: true, usage: PlanUsage(at: now, windows: [
                UsageWindow(id: "primary", label: "5h", usedPercent: 93, resetsAt: now.addingTimeInterval(41 * 60), seconds: 5 * 3600),
                UsageWindow(id: "secondary", label: "Week", usedPercent: 31, resetsAt: now.addingTimeInterval(6 * 86_400), seconds: 7 * 86_400),
            ])),
            ProviderAccount(id: "a4", provider: "openrouter", providerName: "OpenRouter", type: "api_key", keyHint: "9f3c", active: true, usage: PlanUsage(at: now, windows: [
                UsageWindow(id: "key_limit", label: "Key", title: "Key Limit", usedPercent: 80.2, amount: "$9.63 of $12.00 spent"),
                UsageWindow(id: "credits", label: "Credits", title: "Credits", usedPercent: 95.4, amount: "$4.77 of $103.00 left"),
            ])),
        ]
        state.ambient = [AmbientLogin(provider: "fireworks", providerName: "Fireworks", source: "FIREWORKS_API_KEY")]
        state.providers = [
            ProviderEntry(id: "anthropic", name: "Anthropic", oauthName: "Anthropic (Claude Pro/Max)", subscription: true, apiKeyName: "Anthropic API key"),
            ProviderEntry(id: "openai-codex", name: "OpenAI Codex", oauthName: "OpenAI (ChatGPT Plus/Pro)", subscription: true),
            ProviderEntry(id: "github-copilot", name: "GitHub Copilot", oauthName: "GitHub Copilot", subscription: true, apiKeyName: "GitHub Copilot token"),
            ProviderEntry(id: "openai", name: "OpenAI", oauthName: "OpenAI (ChatGPT subscription)", subscription: true, apiKeyName: "OpenAI API key"),
            ProviderEntry(id: "openrouter", name: "OpenRouter", oauthName: "OpenRouter OAuth", apiKeyName: "OpenRouter API key"),
            ProviderEntry(id: "google", name: "Google", apiKeyName: "Gemini API key"),
            ProviderEntry(id: "deepseek", name: "DeepSeek", apiKeyName: "DeepSeek API key"),
        ]
        return state
    }

    func refreshAccounts(_ id: String?) {
    }

    /// A device code shown, then the account added a few seconds later, as if signed in on the page.
    func startLogin(provider: String, type: String, completion: @escaping (Result<String, RequestError>) -> Void) {
        let id = "login-\(Int.random(in: 1 ... 1_000_000))"
        var state = self.accountsState ?? AccountsState()
        let name = state.providers.first { $0.id == provider }?.name ?? provider
        var login = LoginSession(id: id, provider: provider, providerName: name, type: type)
        if type == "oauth" {
            login.events = [.deviceCode(code: "WDJB-MJHT", url: URL(string: "https://example.com/device")!, expiresIn: 900)]
        } else {
            login.prompt = LoginSession.Prompt(id: "p1", kind: .secret, message: "Enter \(name) API key", placeholder: nil)
        }
        state.logins.append(login)
        self.accountsState = state
        completion(.success(id))
        if type == "oauth" {
            Queue.mainQueue().after(4.0) { [weak self] in
                self?.finishLogin(id, keyHint: nil)
            }
        }
    }

    private func finishLogin(_ id: String, keyHint: String?) {
        guard var state = self.accountsState, let index = state.logins.firstIndex(where: { $0.id == id }) else {
            return
        }
        let login = state.logins[index]
        let accountId = "a\(state.accounts.count + 10)"
        for other in state.accounts.indices where state.accounts[other].provider == login.provider {
            state.accounts[other].active = false
        }
        state.accounts.append(ProviderAccount(id: accountId, provider: login.provider, providerName: login.providerName, type: login.type, email: keyHint == nil ? "new@example.com" : nil, keyHint: keyHint, active: true))
        state.logins[index].prompt = nil
        state.logins[index].done = .account(accountId)
        self.accountsState = state
    }

    func answerLogin(_ login: String, prompt: String, value: String, completion: @escaping (RequestError?) -> Void) {
        completion(nil)
        self.finishLogin(login, keyHint: String(value.suffix(4)))
    }

    func cancelLogin(_ login: String) {
        guard var state = self.accountsState, let index = state.logins.firstIndex(where: { $0.id == login }) else {
            return
        }
        state.logins[index].done = .cancelled
        self.accountsState = state
    }

    func useAccount(_ id: String) {
        guard var state = self.accountsState, let account = state.account(id) else {
            return
        }
        for index in state.accounts.indices where state.accounts[index].provider == account.provider {
            state.accounts[index].active = state.accounts[index].id == id
        }
        self.accountsState = state
    }

    func renameAccount(_ id: String, label: String) {
        guard var state = self.accountsState, let index = state.accounts.firstIndex(where: { $0.id == id }) else {
            return
        }
        state.accounts[index].label = label.isEmpty ? nil : label
        self.accountsState = state
    }

    func removeAccount(_ id: String) {
        guard var state = self.accountsState, let account = state.account(id) else {
            return
        }
        state.accounts.removeAll { $0.id == id }
        if account.active, let next = state.accounts.lastIndex(where: { $0.provider == account.provider }) {
            state.accounts[next].active = true
        }
        self.accountsState = state
    }

    func resetContext(_ id: Int) {
    }

    func rename(_ id: Int, title: String) {
        self.dialogs[id]?.title = title
        self.publishDialogs()
        self.publish(id)
    }

    func edit(messageId: Int, text: String, attachments: [MessageAttachment], in id: Int, completion: @escaping (Int) -> Void) {
        self.edit(messageId: messageId, text: text, in: id)
        completion(id)
    }

    func createConversation() -> Int {
        let id = (self.dialogs.keys.max() ?? 0) + 1
        self.conversations[id] = ConversationState(messages: [], streaming: nil, busy: false)
        self.dialogs[id] = DialogModel(id: id, title: "New chat", model: "claude-opus-5-5", last: nil, busy: false)
        self.drafts.insert(id)
        return id
    }

    /// Drops a new conversation the user left without writing anything.
    func discardIfDraft(_ id: Int) {
        guard self.drafts.contains(id) else {
            return
        }
        self.drafts.remove(id)
        self.dialogs[id] = nil
        self.conversations[id] = nil
    }

    func scrollState(_ id: Int) -> ChatScrollState? {
        return self.scrollStates[id]
    }

    func setScrollState(_ state: ChatScrollState?, for id: Int) {
        self.scrollStates[id] = state
    }

    private var frontiers: [Int: SeenFrontier] = [:]

    func seenFrontier(_ id: Int) -> SeenFrontier? {
        return self.frontiers[id]
    }

    func setSeenFrontier(_ frontier: SeenFrontier?, for id: Int) {
        self.frontiers[id] = frontier
    }

    func markSeen(_ id: Int, through entryId: Int) {
        self.markSeen(id)
    }

    func setHidden(_ id: Int, _ hidden: Bool) {
        self.dialogs[id]?.hidden = hidden
        self.publishDialogs()
    }

    func forkBefore(entryId: Int, in id: Int) -> Int? {
        return nil
    }

    func switchVersion(in id: Int, to message: Int, completion: @escaping (Int?) -> Void) {
        completion(nil)
    }

    func subagents(of id: Int) -> [DialogModel] {
        return []
    }

    func duplicateConversation(_ id: Int, completion: @escaping (Int) -> Void) {
        guard let state = self.conversations[id], let dialog = self.dialogs[id] else {
            return
        }
        let newId = (self.dialogs.keys.max() ?? 0) + 1
        var copy = state
        copy.streaming = nil
        copy.busy = false
        copy.messages = copy.messages.map { message in
            var message = message
            message.id = self.mintId()
            return message
        }
        self.conversations[newId] = copy
        var newDialog = dialog
        newDialog.id = newId
        newDialog.title = dialog.title + " (copy)"
        newDialog.unreadCount = 0
        newDialog.markedUnread = false
        newDialog.archived = false
        self.dialogs[newId] = newDialog
        self.refreshDialog(newId)
        self.publishDialogs()
        completion(newId)
    }

    func deleteMessages(_ ids: Set<Int>, in id: Int) {
        guard var state = self.conversations[id] else {
            return
        }
        state.messages.removeAll(where: { ids.contains($0.id) })
        self.conversations[id] = state
        self.publish(id)
    }

    /// Replace a user message and run again from there, as editing works on the server: a fork at the message before
    /// it, with the new text submitted.
    func edit(messageId: Int, text: String, in id: Int) {
        guard var state = self.conversations[id], let index = state.messages.firstIndex(where: { $0.id == messageId }) else {
            return
        }
        self.streams[id]?.invalidate()
        self.streams[id] = nil
        let attachments = state.messages[index].attachments
        state.messages.removeSubrange(index...)
        state.streaming = nil
        self.conversations[id] = state
        self.send(text, attachments: attachments, to: id, mode: .steer)
    }

    func send(_ text: String, attachments: [MessageAttachment], to id: Int, mode: SendMode) {
        guard var state = self.conversations[id] else {
            return
        }
        if self.streams[id] != nil {
            // Queued until the answer ends, as the server's inbox holds it.
            state.queued.append(QueuedMessage(id: "mock\(self.mintId())", mode: mode == .steer ? .steer : .followUp, text: text, photoCount: 0, fileNames: [], isSending: false, outgoingId: nil, submissionId: nil))
            self.conversations[id] = state
            self.publish(id)
            return
        }
        state.messages.append(ChatMessage(id: self.mintId(), role: .user, text: text, date: Date(), attachments: attachments))
        if self.dialogs[id]?.title == "New chat" {
            self.dialogs[id]?.title = String(text.prefix(40))
        }
        self.drafts.remove(id)
        state.busy = true
        self.conversations[id] = state
        self.publish(id)
        if self.streams[id] == nil {
            Queue.mainQueue().after(0.6) {
                self.startStreaming(id, prompt: text.isEmpty ? "this attachment" : text)
            }
        }
    }

    private func startStreaming(_ id: Int, prompt: String) {
        let answer = MockStore.answer(to: prompt)
        let messageId = self.mintId()
        var revealed = 0
        let timer = SwiftSignalKit.Timer(timeout: 0.1, repeat: true, completion: { [weak self] in
            guard let self, var state = self.conversations[id] else {
                return
            }
            // Providers deliver uneven chunks; durable commits whatever arrived every 100 ms.
            revealed = min(answer.count, revealed + Int.random(in: 4 ... 18))
            let text = String(answer.prefix(revealed))
            if revealed < answer.count {
                state.streaming = ChatMessage(id: messageId, role: .assistant, text: text, date: Date())
            } else {
                state.streaming = nil
                state.messages.append(ChatMessage(id: messageId, role: .assistant, text: answer, date: Date()))
                state.busy = false
                self.streams[id]?.invalidate()
                self.streams[id] = nil
                if !state.queued.isEmpty {
                    // The run's end delivers the next queued message.
                    let next = state.queued.removeFirst()
                    self.conversations[id] = state
                    self.send(next.text, attachments: [], to: id, mode: .steer)
                    return
                }
            }
            self.conversations[id] = state
            self.publish(id)
        }, queue: Queue.mainQueue())
        self.streams[id] = timer
        timer.start()
    }

    private func publish(_ id: Int) {
        if let state = self.conversations[id] {
            self.promise(id).set(state)
        }
        self.refreshDialog(id)
        self.publishDialogs()
    }

    private func refreshDialog(_ id: Int) {
        guard let state = self.conversations[id], var dialog = self.dialogs[id] else {
            return
        }
        if let last = state.messages.last {
            var text = last.text
            if text.isEmpty, let attachment = last.attachments.first {
                if case let .file(file) = attachment.kind {
                    text = file.name
                } else {
                    text = last.attachments.count > 1 ? "\(last.attachments.count) Photos" : "Photo"
                }
            }
            dialog.last = DialogModel.EntrySummary(id: last.id, role: last.role, text: text, date: last.date)
        }
        dialog.busy = state.busy
        self.dialogs[id] = dialog
    }

    private func publishDialogs() {
        let sorted = self.dialogs.values.filter { !self.drafts.contains($0.id) }.sorted { ($0.last?.date ?? .distantFuture) > ($1.last?.date ?? .distantFuture) }
        self.dialogsPromise.set(sorted)
    }

    private func promise(_ id: Int) -> ValuePromise<ConversationState> {
        if let promise = self.conversationPromises[id] {
            return promise
        }
        let promise = ValuePromise<ConversationState>(self.conversations[id] ?? ConversationState(messages: [], streaming: nil, busy: false), ignoreRepeated: true)
        self.conversationPromises[id] = promise
        return promise
    }

    func mintAttachmentId() -> Int {
        return self.mintId()
    }

    private func mintId() -> Int {
        self.nextId += 1
        return self.nextId
    }

    private static func answer(to prompt: String) -> String {
        let lower = prompt.lowercased()
        if lower.contains("table") {
            return MockStore.tableAnswer
        }
        if lower.contains("hello") || lower.contains("hi") {
            return "Hi! I'm the mock agent. The real one runs on your tau server; this one only streams canned answers so the UI has something to draw."
        }
        return "Here's how I'd approach \"\(prompt.prefix(60))\":\n\n1. Read the relevant code and reproduce the problem.\n2. Write a failing test that captures it.\n3. Make the smallest change that fixes it, then run the whole suite.\n\nThis answer is streamed in uneven chunks every 100 ms, the way durable commits a provider's partial message, so the reveal animation can smooth it out."
    }

    static let tableAnswer = """
Here is how the three storage backends compare:

| Backend | Persists | Crash safety | Best for |
|---|---|---|---|
| Memory | No | — | Tests, previews |
| SQLite | Yes | WAL, commits survive a process crash | Long-running agents |
| JSONL | Yes | Append-only, optional `fsync` | Inspecting history by hand |

SQLite is the default for `tau-server`: it keeps memory flat however long a conversation gets, while JSONL holds the whole history in memory.
"""

    private static let questions = [
        "How do I undo the last git commit but keep the changes?",
        "What's the difference between a process and a thread?",
        "Can you explain what a monad is without the jargon?",
        "Why is my Docker image 2 GB?",
        "How should I structure a Swift package with several modules?",
    ]

    private static let answers = [
        "`git reset --soft HEAD~1` moves the branch back one commit and leaves the changes staged.",
        "A process has its own memory; threads share their process's memory. Switching between threads is cheaper, but they must coordinate access to what they share.",
        "It's a wrapper type with a way to chain steps that each produce a wrapped value: Optional chaining and Promise.then are both examples.",
        "Usually the build toolchain and caches end up in the final image. Use a multi-stage build and copy only the output into a slim base image.",
        "One target per module under Sources/, each with its own folder, and dependencies declared between targets in Package.swift. Keep the public surface of each small.",
    ]
}

/// The front matter's `description`, as the server reads it (server/src/memory/store.ts), for canned files.
private func descriptionOf(_ content: String) -> String? {
    guard content.hasPrefix("---\n"), let end = content.range(of: "\n---", range: content.index(content.startIndex, offsetBy: 4) ..< content.endIndex) else {
        return nil
    }
    for line in content[content.index(content.startIndex, offsetBy: 4) ..< end.lowerBound].split(separator: "\n") where line.hasPrefix("description:") {
        return line.dropFirst("description:".count).trimmingCharacters(in: .whitespaces)
    }
    return nil
}
