import Foundation
import SwiftSignalKit

// Timers (docs/timers.md): a chat's message to itself, once or on a schedule, which the server fires into the chat.
// Settings > Timers and a chat's menu list them, and run, pause, resume or cancel one as the user.

/// A timer as the server lists it (`timers.list`, server/src/timers.ts `TimerOut`).
struct TimerInfo: Equatable {
    enum State: String {
        case active
        case paused
        case ended
        case cancelled
    }

    var id: Int
    /// Its chat, a global ID.
    var conversationId: Int
    var title: String
    /// The rule in words: "Weekdays at 09:00", "Every 2h", "Once".
    var schedule: String
    var state: State
    var nextAt: Date?
    var until: Date?
    var times: Int?
    var fires: Int
    var skipped: Int
    var createdAt: Date
    var lastAt: Date?
    var endedAt: Date?

    init?(json: JSONObject, globalId: (Int) -> Int) {
        guard let id = json.int("id"), let conversation = json.int("conversationId"), let title = json.string("title") else {
            return nil
        }
        let date = { (key: String) in json.double(key).map { Date(timeIntervalSince1970: $0 / 1000.0) } }
        self.id = id
        self.conversationId = globalId(conversation)
        self.title = title
        self.schedule = json.string("schedule") ?? ""
        self.state = json.string("state").flatMap(State.init(rawValue:)) ?? .active
        self.nextAt = date("nextAt")
        self.until = date("until")
        self.times = json.int("times")
        self.fires = json.int("fires") ?? 0
        self.skipped = json.int("skipped") ?? 0
        self.createdAt = date("createdAt") ?? Date()
        self.lastAt = date("lastAt")
        self.endedAt = date("endedAt")
    }

    init(id: Int, conversationId: Int, title: String, schedule: String, state: State, nextAt: Date?, fires: Int, createdAt: Date, lastAt: Date? = nil, until: Date? = nil, times: Int? = nil, skipped: Int = 0, endedAt: Date? = nil) {
        self.id = id
        self.conversationId = conversationId
        self.title = title
        self.schedule = schedule
        self.state = state
        self.nextAt = nextAt
        self.until = until
        self.times = times
        self.fires = fires
        self.skipped = skipped
        self.createdAt = createdAt
        self.lastAt = lastAt
        self.endedAt = endedAt
    }

    /// It can still fire.
    var isLive: Bool {
        return self.state == .active || self.state == .paused
    }
}

/// One of a timer's recent fires, or one that was dropped because the last one still waited.
struct TimerFire: Equatable {
    enum Status: String {
        case waiting
        case running
        case answered
        case unanswered
    }

    /// Its number; a dropped one has none.
    var n: Int?
    var at: Date
    var dropped: Bool
    /// Fires the server missed before it, while it was down.
    var missed: Int
    /// Its run had nothing to say, so it did not notify.
    var quiet: Bool
    var status: Status?
    /// Its message in the chat.
    var entryId: Int?

    init?(json: JSONObject) {
        guard let at = json.double("at") else {
            return nil
        }
        self.n = json.int("n")
        self.at = Date(timeIntervalSince1970: at / 1000.0)
        self.dropped = json.bool("dropped") ?? false
        self.missed = json.int("missed") ?? 0
        self.quiet = json.bool("quiet") ?? false
        self.status = json.string("status").flatMap(Status.init(rawValue:))
        self.entryId = json.int("entryId")
    }

    init(n: Int?, at: Date, dropped: Bool = false, missed: Int = 0, quiet: Bool = false, status: Status? = .answered, entryId: Int? = nil) {
        self.n = n
        self.at = at
        self.dropped = dropped
        self.missed = missed
        self.quiet = quiet
        self.status = status
        self.entryId = entryId
    }
}

/// A timer with its prompt and its recent fires, newest first (`timer.get`).
struct TimerDetail: Equatable {
    var timer: TimerInfo
    var prompt: String
    var recent: [TimerFire]
}

enum TimerAction: String {
    case run
    case pause
    case resume
    case cancel
}

/// What Settings > Timers and a chat's menu ask a server for (the `timers.*` and `timer.*` methods).
protocol TimerService: AnyObject {
    /// Every timer, or one chat's (a global ID): those that can fire, then those that ended in the last 30 days.
    func timers(conversationId: Int?) -> Signal<[TimerInfo], RequestError>
    func timer(_ id: Int) -> Signal<TimerDetail, RequestError>
    /// Run Now, Pause, Resume or Cancel, as the user; gives the timer as it is then.
    func timerAction(_ id: Int, _ action: TimerAction) -> Signal<TimerInfo, RequestError>
}

/// When a timer fires next, as a row says it: "Today at 18:30", "Tomorrow at 9:00", "Mon, Dec 28 at 9:00".
func timerTimeText(_ date: Date) -> String {
    let calendar = Calendar.current
    let time = DateFormatter.localizedString(from: date, dateStyle: .none, timeStyle: .short)
    if calendar.isDateInToday(date) {
        return "Today at \(time)"
    }
    if calendar.isDateInTomorrow(date) {
        return "Tomorrow at \(time)"
    }
    if calendar.isDateInYesterday(date) {
        return "Yesterday at \(time)"
    }
    let formatter = DateFormatter()
    let sameYear = calendar.component(.year, from: date) == calendar.component(.year, from: Date())
    formatter.setLocalizedDateFormatFromTemplate(sameYear ? "EEE MMM d" : "MMM d yyyy")
    return "\(formatter.string(from: date)) at \(time)"
}

/// `timerTimeText` inside a sentence: "next tomorrow at 9:00", "ended Mon, Dec 28 at 9:00".
func timerTimeInText(_ date: Date) -> String {
    let text = timerTimeText(date)
    for word in ["Today", "Tomorrow", "Yesterday"] where text.hasPrefix(word) {
        return word.lowercased() + text.dropFirst(word.count)
    }
    return text
}

/// A timer's next fire on its row's right, as the chat list dates a chat: the time today, then "Tomorrow", a weekday
/// within the week, else the date.
func timerShortTime(_ date: Date) -> String {
    let calendar = Calendar.current
    if calendar.isDateInToday(date) {
        return DateFormatter.localizedString(from: date, dateStyle: .none, timeStyle: .short)
    }
    if calendar.isDateInTomorrow(date) {
        return "Tomorrow"
    }
    let formatter = DateFormatter()
    let days = calendar.dateComponents([.day], from: calendar.startOfDay(for: Date()), to: calendar.startOfDay(for: date)).day ?? 0
    if days > 0 && days < 7 {
        formatter.setLocalizedDateFormatFromTemplate("EEE")
    } else {
        let sameYear = calendar.component(.year, from: date) == calendar.component(.year, from: Date())
        formatter.setLocalizedDateFormatFromTemplate(sameYear ? "MMM d" : "MMM d yyyy")
    }
    return formatter.string(from: date)
}

/// A timer's row, its second line: its schedule, or when it ended.
func timerSummaryText(_ timer: TimerInfo) -> String {
    switch timer.state {
    case .active, .paused:
        return timer.schedule
    case .ended:
        return timer.endedAt.map { "Ended \(timerTimeInText($0))" } ?? "Ended"
    case .cancelled:
        return timer.endedAt.map { "Cancelled \(timerTimeInText($0))" } ?? "Cancelled"
    }
}

/// What a timer's row says on its right: when it fires next, or that it is paused.
func timerRowLabel(_ timer: TimerInfo) -> String {
    switch timer.state {
    case .active:
        return timer.nextAt.map(timerShortTime) ?? ""
    case .paused:
        return "Paused"
    case .ended, .cancelled:
        return ""
    }
}
