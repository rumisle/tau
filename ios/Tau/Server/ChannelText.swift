import Foundation

/// A channel's message in an agent's chat (docs/channels.md), drawn by who it is from: this chat's own call as its other
/// calls, a card that starts with what it did ("Said in #tau"); a message it got in a quote, as a subagent's report,
/// that starts with who said it ("Fix the build in #tau").
struct ChannelCard: Equatable {
    enum Kind: Equatable {
        case said
        case joined
        case left
        case received
    }

    var kind: Kind
    /// The channel's name, without its #.
    var channel: String
    /// Who said a message it got: a chat's title, or "You" for the user's.
    var sender: String?
    /// That chat, whose title now the store shows (nil for the user's).
    var senderId: Int?
    /// What was said, as written (`@812`) until the store links its mentions.
    var text: String
    /// The titles of the chats it names when it was said.
    var mentionTitles: [Int: String] = [:]
    /// What came of it, on the right: "to 3 members, woke 1", "4 members", "mentioned you".
    var state: String?
    /// It names this chat, so it woke it.
    var isMention = false
    /// A timer's fire (docs/timers.md) rather than a channel's message: `sender` is the timer's title, `channel` its
    /// schedule, `text` its prompt.
    var isTimer = false
}

/// Channels' text (server/src/channels.ts, docs/channels.md): mentions, a call's card, a message as the server delivers it.
enum ChannelText {
    /// `@812`, a chat named by its conversation; not inside a word, as in me@5.dev.
    private static let mention = try! NSRegularExpression(pattern: "(?<![A-Za-z0-9_.-])@(\\d+)(?![A-Za-z0-9_])")
    /// Markdown's code: a fenced block, or a span in backticks.
    private static let code = try! NSRegularExpression(pattern: "```[\\s\\S]*?(```|$)|`[^`\\n]*`")

    /// The conversations `text` names.
    static func mentioned(_ text: String) -> [Int] {
        let range = NSRange(text.startIndex..., in: text)
        return self.mention.matches(in: text, range: range).compactMap { match in
            Range(match.range(at: 1), in: text).flatMap { Int(text[$0]) }
        }
    }

    /// A message's `named`: the title of each chat it names, when it was said.
    static func titles(_ named: [JSONObject]) -> [Int: String] {
        var titles: [Int: String] = [:]
        for each in named {
            if let id = each.int("conversationId"), let title = each.string("title") {
                titles[id] = title
            }
        }
        return titles
    }

    /// Each `@812` as a Markdown link to the chat, which reads as its title (`[@Fix the build](tau://3fbf1390/812?mention=1)`)
    /// and opens it: for the chats `title` knows, the others left as written. The `mention` query keeps it from being a
    /// link's card (LinkReferenceResolver).
    static func linked(_ text: String, title: (Int) -> String?, link: (Int) -> String) -> String {
        guard text.contains("@") else {
            return text
        }
        var result = text
        let all = NSRange(text.startIndex..., in: text)
        // Code keeps `@812` as written.
        let code = self.code.matches(in: text, range: all).map(\.range)
        let matches = self.mention.matches(in: text, range: all).filter { match in !code.contains { NSIntersectionRange($0, match.range).length > 0 } }
        for match in matches.reversed() {
            guard let whole = Range(match.range, in: result), let idRange = Range(match.range(at: 1), in: result), let id = Int(result[idRange]), let name = title(id) else {
                continue
            }
            result.replaceSubrange(whole, with: "[@\(self.escaped(name))](\(link(id)))")
        }
        return result
    }

    /// A title as Markdown's text, its marks as written.
    private static func escaped(_ text: String) -> String {
        var result = ""
        for character in text {
            if "\\`*_[]()<>#!~|".contains(character) {
                result.append("\\")
            }
            result.append(character)
        }
        return result
    }

    /// Each `@812` as the chat's title when the message named it (its `named`), `@Fix the build`.
    static func withTitles(_ text: String, named: [JSONObject]) -> String {
        let titles = self.titles(named)
        guard !titles.isEmpty else {
            return text
        }
        var result = text
        let matches = self.mention.matches(in: text, range: NSRange(text.startIndex..., in: text))
        for match in matches.reversed() {
            guard let whole = Range(match.range, in: result), let idRange = Range(match.range(at: 1), in: result), let id = Int(result[idRange]), let title = titles[id] else {
                continue
            }
            result.replaceSubrange(whole, with: "@" + title)
        }
        return result
    }

    /// A call of the channel tool, from its arguments, until its result says what came of it.
    static func call(_ arguments: JSONObject) -> ChannelCard {
        let kind: ChannelCard.Kind
        switch arguments.string("action") {
        case "join":
            kind = .joined
        case "leave":
            kind = .left
        default:
            kind = .said
        }
        var channel = arguments.string("channel") ?? ""
        if channel.hasPrefix("#") {
            channel.removeFirst()
        }
        return ChannelCard(kind: kind, channel: channel, text: kind == .said ? (arguments.string("text") ?? "") : "")
    }

    /// What came of a call, from its result's details: "to 3 members, woke 1", "quietly, 4 members".
    static func state(_ details: JSONObject) -> String? {
        switch details.string("action") {
        case "leave":
            return nil
        case "join":
            let count = details.array("members")?.count ?? 1
            let members = count <= 1 ? "the first here" : "\(count) members"
            return details.bool("quiet") == true ? "quietly, \(members)" : members
        default:
            let recipients = details.int("recipients") ?? 0
            // "to no one": everyone else here is quiet, and none of them named.
            let none = (details.int("skipped") ?? 0) > 0 ? "to no one" : "no one else here yet"
            let to = recipients == 0 ? none : recipients == 1 ? "to 1 member" : "to \(recipients) members"
            let woken = details.array("woken")?.count ?? 0
            return woken > 0 ? "\(to), woke \(woken)" : to
        }
    }
}

/// A channel's message as the server delivers it to a member (server/src/channels.ts, `deliveryText`):
/// `<tau:channel name="#tau" from="812" title="Fix the build" link="…">text</tau:channel>`.
struct ChannelDelivery {
    let channel: String
    let sender: String
    let text: String

    init?(_ message: String) {
        guard message.hasPrefix("<tau:channel "), let headerEnd = message.firstIndex(of: ">") else {
            return nil
        }
        let header = String(message[message.startIndex ..< headerEnd])
        func attribute(_ key: String) -> String? {
            guard let range = header.range(of: " \(key)=\"") else {
                return nil
            }
            let rest = header[range.upperBound...]
            guard let end = rest.firstIndex(of: "\"") else {
                return nil
            }
            return String(rest[..<end]).replacingOccurrences(of: "&quot;", with: "\"").replacingOccurrences(of: "&lt;", with: "<").replacingOccurrences(of: "&amp;", with: "&")
        }
        var channel = attribute("name") ?? ""
        if channel.hasPrefix("#") {
            channel.removeFirst()
        }
        self.channel = channel
        let from = attribute("from") ?? ""
        self.sender = from == "user" ? "You" : (attribute("title") ?? from)
        var body = String(message[message.index(after: headerEnd)...])
        if body.hasSuffix("</tau:channel>") {
            body = String(body.dropLast("</tau:channel>".count))
        }
        self.text = body.trimmingCharacters(in: .whitespacesAndNewlines)
    }
}
