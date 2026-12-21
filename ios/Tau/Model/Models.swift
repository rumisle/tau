import UIKit

/// One row of the chat list; mirrors the server's `Dialog` (docs/protocol.md).
struct DialogModel: Equatable {
    var id: Int
    var title: String
    /// A subagent's conversation, owned by a tool call in another one.
    var parentConversationId: Int? = nil
    /// The server it is on (TauServer.slot).
    var serverSlot: Int = 0
    /// That server's name, while there is more than one server.
    var serverName: String?

    var model: String
    var last: EntrySummary?
    var busy: Bool
    /// Assistant messages the user has not seen.
    var unreadCount: Int = 0
    /// Marked unread by hand (Telegram's Mark as Unread); opening the chat clears it.
    var markedUnread: Bool = false
    /// In Archived Chats.
    var archived: Bool = false
    /// Hidden by Hide, on every device: out of every list and search. The server keeps it, as it keeps every chat.
    var hidden: Bool = false
    /// Pinned to the top of its list: the sort key, higher first (when it was pinned).
    var pinned: Double?
    /// A fork's: what the history it started with cost, in the chat it came from.
    var spentBefore: Double?
    /// A message to it was refused; Telegram marks the chat with a red badge.
    var hasFailedMessage: Bool = false
    /// This device's latest message to it that is not in the transcript yet: shown as the last message, with the clock
    /// or the red badge.
    var outgoing: Outgoing?
    /// What is written in its input field and not sent: Telegram's red "Draft:" in the list.
    var draft: InputDraft?
    /// Its background subagents working now, by name: the chat shows them as Telegram shows who is typing.
    var workingSubagents: [String] = []
    /// A channel (docs/channels.md), by name: it runs no model; what is sent there goes to its members.
    var channel: String?
    /// Memory is on in it (docs/memory.md), fixed when it was created.
    var memory: Bool = false
    /// Its timers that can still fire (docs/timers.md): its menu offers them.
    var timers: Int = 0
    /// A channel's members, by conversation, in the order they joined.
    var members: [Int] = []

    /// "reader working", "2 subagents working".
    var subagentActivity: String? {
        switch self.workingSubagents.count {
        case 0:
            return nil
        case 1:
            return "\(self.workingSubagents[0]) working"
        default:
            return "\(self.workingSubagents.count) subagents working"
        }
    }

    struct Outgoing: Equatable {
        var text: String
        var date: Date
        var failed: Bool
        /// Queued behind a run that failed: nothing works on it until the next message.
        var held: Bool = false
    }

    var isUnread: Bool {
        return self.unreadCount > 0 || self.markedUnread
    }

    struct EntrySummary: Equatable {
        var id: Int
        var role: MessageRole
        var text: String
        var date: Date
    }

}

enum MessageRole: Equatable {
    case user
    case assistant
    case tool(name: String)
    /// The model's reasoning before an answer, shown dimmed.
    case thinking
    /// Not a message: what happened to the conversation (a compaction), centered as Telegram's service messages.
    case service
}

/// What a service row says.
enum ServiceContent: Equatable {
    /// A summary being made, since `since`; `waiting` once made, until a run's next step places it.
    case compacting(since: Date, waiting: Bool)
    /// The summary that now stands in for what came before it, for the model: the context's size before and after it
    /// (tokens) and what it cost, when known.
    case compacted(summary: String, reason: String, before: Int?, after: Int?, cost: Double?)
    /// A compaction that ended unused: the chat moved past it (`stale`), it failed (`error`), or there was nothing to
    /// compact (`empty`).
    case compactionUnused(state: String, error: String?)
    /// A run that ended without an answer (a model error after the server's own retries, or durable's
    /// `pi.live.runFailure`): what happened, why, cleaned up to read, and whether Retry continues it (the latest run's
    /// failure, while nothing runs, with something left to answer).
    case failed(title: String, error: String, retry: Bool)
    /// A report of a command its call left running (server/src/bash.ts), where the agent read it, which it woke when
    /// idle: "Finished in 1m 00s: sleep 60". Its card shows the command itself.
    case commandReport(text: String)
}

/// The server waiting to ask the model again after an error (durable's retry backoff, `pi.live.generation`).
struct RetryState: Equatable {
    /// The attempt the next request is; 2 for the first retry.
    var attempt: Int
    /// When it asks again; nil once the request is out.
    var at: Date?
    /// The error that led to it, in a few words.
    var reason: String
}

/// When a run ended and how long it took, from its first message to its answer.
struct TurnInfo: Equatable {
    var finishedAt: Date
    /// Unknown when the run began before the loaded transcript.
    var duration: TimeInterval?
    /// Model errors the server retried past in this run.
    var retries: Int = 0
    /// How long its first request waited for a token (unknown for answers from before the server timed it), and how
    /// fast its requests wrote, thinking and tool calls included (unknown when too short to say).
    var firstToken: TimeInterval?
    var tokensPerSecond: Double?
}

/// A run's requests as they are read: the first's wait for a token, and what they all wrote in how long.
struct RunTiming: Equatable {
    var firstToken: TimeInterval?
    var isFirst = true
    var outputTokens = 0
    var writing: TimeInterval = 0.0

    /// A request that answered: its message's usage, `durationMs` and `firstTokenMs`.
    mutating func add(_ message: JSONObject) {
        let firstTokenMs = message.double("firstTokenMs")
        if self.isFirst {
            self.firstToken = firstTokenMs.map { $0 / 1000.0 }
            self.isFirst = false
        }
        guard let durationMs = message.double("durationMs") else {
            return
        }
        self.outputTokens += message.object("usage")?.int("output") ?? 0
        self.writing += max(0.0, durationMs - (firstTokenMs ?? 0.0)) / 1000.0
    }

    /// Under a second of writing says too little.
    var tokensPerSecond: Double? {
        return self.writing >= 1.0 && self.outputTokens > 0 ? Double(self.outputTokens) / self.writing : nil
    }
}

/// A tool call and, once it finished, its result: one card in the transcript.
struct ToolCallInfo: Equatable {
    enum Status: Equatable {
        /// The model is still writing the arguments.
        case preparing
        case pending
        case running
        case done
        case failed
        /// Cut off with its run (Stop while the model wrote it): it never ran, and will not.
        case stopped
    }

    var callId: String
    var name: String
    /// One line saying what the call does: the command, the file, the subagent's task.
    var summary: String
    var status: Status
    /// The end of the output, while running or once done.
    var output: String?
    /// A subagent's conversation, which the card opens.
    var childConversationId: Int?
    /// The message there the card opens at, marked: a channel's message (docs/channels.md).
    var childEntryId: Int?
    /// Whether that subagent is working now: a background subagent works on after its call has returned.
    var childBusy: Bool = false
    /// What the card shows for the coding tools.
    var detail: ToolDetail = .none
    /// When it began: the end of the answer that made the call. Nil while that answer is written.
    var startedAt: Date?
    /// How long it took, once done (the result's own measure).
    var duration: TimeInterval?
    /// A background subagent's call or answer, which has a card of its own.
    var subagent: SubagentCall?
    /// Images the result gave the model, as the read tool returns an image file: the card shows them.
    var images: [MessageAttachment] = []
    /// What `send_file` sent the user (server/src/send-file.ts): shown in the chat as photos and files, with no card.
    var sentFiles: [MessageAttachment] = []
    /// A code mode script's calls, in the order it made them (docs/codemode.md): lines of its card.
    var nested: [NestedToolCall] = []
    /// A channel's message (docs/channels.md): a call of the channel tool, or one this chat got.
    var channel: ChannelCard?
    /// A timer's fire (docs/timers.md), drawn as a channel message it got is: the card opens the timer.
    var timerId: Int?
    /// A command its call left running (server/src/bash.ts): its state entries say how it goes, not the call's live
    /// slot. Not the call's activity any more: no spinner, "background" by its time, and no hold on the waiting τ.
    var leftRunning = false
}

/// A call a code mode script made. Its result went to the script, not the transcript: the card keeps a line of it.
struct NestedToolCall: Equatable {
    enum Status: Equatable {
        case running
        case done
        case failed
        /// Still running when the script ended.
        case cancelled
    }

    var name: String
    /// What it works on, as a card's title says it: the command, the file.
    var summary: String
    var status: Status
    var duration: TimeInterval?
    /// A failed call's error, cut.
    var error: String?
    /// While it runs, the end of its output so far.
    var output: String?
}

/// A member's message in a channel's own chat (docs/channels.md): Telegram's incoming bubble under the member's name, by
/// its avatar.
struct ChannelMember: Equatable {
    var conversationId: Int
    var title: String
}

/// One step of a background subagent, as its card shows it: the subagent, as the quote Telegram puts over a reply, and
/// what happened.
struct SubagentCall: Equatable {
    enum Kind: Equatable {
        case spawn
        case send
        /// A send without a message, which only switches its model or effort.
        case configure
        case stop
        /// Its answer, posted back to the conversation that started it.
        case answer
        case failed
    }

    var kind: Kind
    var name: String
    /// The task, the message sent, or the answer.
    var text: String
    /// The task it was started with, which an answer's quote repeats.
    var task: String?
    /// Another model than the parent's, as `provider/id`.
    var model: String?
    var thinking: String?
    var fork: Bool = false
    /// A spawn or message: when it went out. An answer: how long the subagent took, from then.
    var startedAt: Date?
    var duration: TimeInterval?
}

/// The coding tools' calls, as their cards show them.
enum ToolDetail: Equatable {
    case none
    case bash(command: String)
    case read(path: String)
    case write(path: String, content: String)
    /// The edit's diff: the result's numbered diff once it ran, the replacements before.
    case edit(path: String, diff: String)
    /// A code mode script, and once it failed, its error (the output it wrote before is the call's output).
    case code(script: String, error: String?)
    /// history_search or history_read (docs/history.md): the call as its first line says it, what it is about
    /// (`code`: monospace, or words when `plain`) and the other arguments in words; the result is the call's output, JSON.
    case history(code: String, plain: Bool, words: String)
    /// The memory tool (docs/memory.md): its command, the file, and what it adds and takes away.
    case memory(command: String, path: String, removed: String, added: String)
}

/// A file of a message, the user's or what the agent sent (docs/files.md): on the server once it has its ID, fetched
/// from `/files/<id>` when opened.
struct FileAttachment: Equatable {
    var name: String
    var size: Int64
    var mimeType: String
    /// The server's ID for it.
    var serverId: String?
    /// The device's copy while it is on its way (the outbox's): opened from there.
    var localURL: URL?
    /// What the transfer of it is known by while it uploads (Server/FileTransfer.swift).
    var transferKey: String?
    /// An image's pixels, as the server read them from its header: the agent's images show as photos.
    var pixelSize: CGSize?

    var isImage: Bool {
        return ["image/jpeg", "image/png", "image/gif", "image/webp", "image/heic", "image/heif"].contains(self.mimeType)
    }
}

/// Something sent with a message: a photo or a file. Photos go to the model as image blocks too; files only by path.
struct MessageAttachment: Equatable {
    enum Kind {
        case image(UIImage)
        /// On the server, fetched when shown (Server/MediaLoader.swift).
        case remote(RemoteImage)
        case file(FileAttachment)
    }

    let id: Int
    let kind: Kind
    /// Still in the photo library, as the picker gave it: `kind` is what the chat shows meanwhile (a photo's preview, a
    /// file's name), and the outbox exports it before its upload (Server/LibraryExport.swift).
    var library: LibraryAsset? = nil

    /// A photo, here or on the server; not a file.
    var isPhoto: Bool {
        switch self.kind {
        case .image, .remote:
            return true
        case .file:
            return false
        }
    }

    static func == (lhs: MessageAttachment, rhs: MessageAttachment) -> Bool {
        return lhs.id == rhs.id
    }
}

/// A photo or video of the photo library, by its asset's ID: as a photo (at the size the model gets), or with Send as
/// File its original.
struct LibraryAsset: Equatable {
    let id: String
    let asFile: Bool
}

/// A transcript entry as the chat shows it. The server's entries are richer (`pi.user`, `pi.assistant`,
/// `pi.tool-result`, ...); the client flattens them into these.
struct ChatMessage: Equatable {
    var id: Int
    var role: MessageRole
    var text: String
    var date: Date
    var attachments: [MessageAttachment] = []
    var tool: ToolCallInfo?
    /// Still being written by the model (`pi.live`).
    var isStreaming: Bool = false
    /// A user message's status, as Telegram's clock, checks and red badge (docs/sending.md).
    var delivery: Delivery = .delivered
    /// The outgoing message a sending or failed row shows: its request ID, for Resend and Delete.
    var outgoingId: String?
    /// The entry this row comes from, for forking at it.
    var entryId: Int?
    /// On the last answer of a run: when it ended, and how long it took.
    var turn: TurnInfo?
    /// Not a message: the agent is working and has nothing to show yet (ChatWaitingNode).
    var isWaiting: Bool = false
    /// On the waiting row: the server retrying after a model error.
    var retry: RetryState?
    var service: ServiceContent?
    /// A user message with other versions (docs/edits-and-forks.md): "edited" by its time, Versions in its menu.
    var isEdited: Bool = false
    /// In a channel's own chat, a member's message: who said it.
    var member: ChannelMember?
    /// In a channel's own chat, the titles of the chats a message names (`@812`) when it was said: what a mention reads
    /// as when the chat is not in the list.
    var mentionTitles: [Int: String] = [:]

    enum Delivery: Equatable {
        /// Not acknowledged by the server: the clock.
        case sending
        /// In the transcript: the model has it. Two checks.
        case delivered
        /// Refused by the server; Resend or Delete.
        case failed(reason: String)
    }
}

/// A message waiting for the agent's next step (steer) or the end of its run (follow-up), or a queued new context:
/// what the input panel's queue shows. It is not in the transcript yet; the server's inbox (`pi.inbox`) holds it, or it
/// is still on its way there.
struct QueuedMessage: Equatable {
    enum Mode: Equatable {
        case steer
        case followUp
        case newContext
    }

    /// Stable across the switch from on its way to queued.
    let id: String
    var mode: Mode
    var text: String
    /// What it carries, for its row without text ("Photo", "report.pdf"): this device's message as its uploads count
    /// them, another's as its attachments block names them.
    var photoCount: Int
    var fileNames: [String]
    /// Another device's message's photos and files as the server keeps them: they go again by their IDs when it is
    /// moved or sent now from here. Empty for this device's, which the outbox moves itself.
    var attachmentLines: [AttachmentLine] = []
    /// On its way to the server: the clock; queued: one check.
    var isSending: Bool
    /// The outgoing message this device sent; nil when another device sent it.
    var outgoingId: String?
    var submissionId: Int?
    /// In the server's inbox behind a run that failed: it goes with the next message (or Retry).
    var isHeld: Bool = false

    /// A subagent's report or a channel's message the server queued (server/src/subagent.ts, channels.ts): kept through
    /// Stop, never the user's to edit.
    var isReport: Bool {
        return self.outgoingId == nil && (SubagentReport(self.text) != nil || ChannelDelivery(self.text) != nil)
    }

    /// The text to show: a report as its subagent's answer, a channel's message as who said what there; without text,
    /// what it carries.
    var displayText: String {
        if self.outgoingId == nil, let report = SubagentReport(self.text) {
            return "\(report.name) \(report.status): \(report.text)"
        }
        if self.outgoingId == nil, let delivery = ChannelDelivery(self.text) {
            return "#\(delivery.channel) \(delivery.sender): \(delivery.text)"
        }
        if self.text.isEmpty {
            return attachmentsSummary(photos: self.photoCount, files: self.fileNames) ?? ""
        }
        return self.text
    }
}

/// A message of attachments alone, in words: "Photo", "3 Photos", a file's name, "2 Files", or both ("2 Photos, 1
/// File"); nil for none. Its queue row, its chat's last message in the list, a new chat's title.
func attachmentsSummary(photos: Int, files: [String]) -> String? {
    var parts: [String] = []
    if photos > 0 {
        parts.append(photos == 1 ? "Photo" : "\(photos) Photos")
    }
    if files.count == 1 && photos == 0 {
        parts.append(files[0])
    } else if !files.isEmpty {
        parts.append(files.count == 1 ? "1 File" : "\(files.count) Files")
    }
    return parts.isEmpty ? nil : parts.joined(separator: ", ")
}

/// What a chat screen renders: committed entries plus the answer still streaming (`pi.live.generation`).
/// Equatable by the synthesized ==, so no property can be left out of it; only the rows compare their own way
/// (`Transcript`).
struct ConversationState: Equatable {
    /// The rows with their stable prefix.
    var transcript: Transcript
    /// The partial assistant message while the model streams; replaced by an entry when it finishes.
    var streaming: ChatMessage?
    var busy: Bool
    /// Waiting to reach the model, in the order they will.
    var queued: [QueuedMessage] = []
    /// More history exists before the first message.
    var hasOlder: Bool = false
    /// False until the transcript is known (cached or synced), so a chat can wait before showing it.
    var isLoaded: Bool = true
    /// The server's transcript is in (not only the phone's copy): what is not in it now is not coming.
    var isSynced: Bool = true
    /// The model and thinking level, which the title shows.
    var agent: AgentSettings?
    /// The conversation's title, so a rename reaches an open chat.
    var title: String?
    /// While it works: when the run began, for the title's timer.
    var runStartedAt: Date?
    /// The newest compaction that failed, until one succeeds: its task and why.
    var compactionFailure: CompactionFailure?
    /// While the server retries after a model error.
    var retry: RetryState?
    /// The run waits for a compaction (past the blocking threshold): the title says compacting, not working.
    var compactionBlocksRun = false
    /// The versions of its edited messages (`tau.versions`).
    var versions = MessageVersions([:])

    init(messages: [ChatMessage], streaming: ChatMessage?, busy: Bool, queued: [QueuedMessage] = [], hasOlder: Bool = false, isLoaded: Bool = true) {
        self.transcript = Transcript(messages: messages)
        self.streaming = streaming
        self.busy = busy
        self.queued = queued
        self.hasOlder = hasOlder
        self.isLoaded = isLoaded
    }

    var messages: [ChatMessage] {
        get {
            return self.transcript.messages
        }
        // In place: a row changed through it does not copy the others.
        _modify {
            yield &self.transcript.messages
        }
    }

    /// The first `count` messages are the same in every state with this token: the chat compares and lays out only
    /// what comes after them.
    var stablePrefix: StablePrefix? {
        get {
            return self.transcript.stablePrefix
        }
        _modify {
            yield &self.transcript.stablePrefix
        }
    }
}

/// A state's rows: two with one stable prefix are compared after it only.
struct Transcript: Equatable {
    var messages: [ChatMessage]
    var stablePrefix: StablePrefix?

    static func == (lhs: Transcript, rhs: Transcript) -> Bool {
        guard lhs.stablePrefix == rhs.stablePrefix, lhs.messages.count == rhs.messages.count else {
            return false
        }
        let start = min(lhs.stablePrefix?.count ?? 0, lhs.messages.count)
        return lhs.messages[start...] == rhs.messages[start...]
    }
}

struct StablePrefix: Equatable {
    var token: Int
    var count: Int
}

struct CompactionFailure: Equatable {
    var taskId: Int
    var error: String
}

/// Where the user left a chat: the message at the bottom of the screen and how far it was scrolled past, as Telegram's
/// ChatInterfaceHistoryScrollState. Nil means the end of the conversation.
struct ChatScrollState: Equatable {
    var messageId: Int
    /// Distance from the bottom of the visible area to the bottom of that message.
    var offset: CGFloat
    /// The message's height then: a row that grew at its end since (an answer streaming) keeps its top where it was.
    var height: CGFloat?
}
