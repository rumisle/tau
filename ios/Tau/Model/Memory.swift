import Foundation
import SwiftSignalKit

/// A server's memory switch and how it dreams (docs/memory.md).
struct MemorySettings: Equatable {
    var enabled: Bool
    /// Dreaming's model as `provider/id`; nil for the server's default model.
    var dreamModel: String?
    /// Which chats dreaming finds: "memory" (those with memory on) or "all".
    var dreamScope: String

    static let off = MemorySettings(enabled: false, dreamModel: nil, dreamScope: "memory")

    init(enabled: Bool, dreamModel: String?, dreamScope: String) {
        self.enabled = enabled
        self.dreamModel = dreamModel
        self.dreamScope = dreamScope
    }

    init(json: JSONObject?) {
        guard let json else {
            self = .off
            return
        }
        let model = json.object("dreamModel")
        self.enabled = json.bool("enabled") ?? false
        self.dreamModel = model.flatMap { model in model.string("provider").flatMap { provider in model.string("modelId").map { "\(provider)/\($0)" } } }
        self.dreamScope = json.string("dreamScope") ?? "memory"
    }
}

/// A memory file as Settings list it.
struct MemoryFile: Equatable {
    var path: String
    /// When to read it, from its front matter.
    var description: String?
    var bytes: Int
    /// Its current version.
    var seq: Int
    var time: Date

    init?(json: JSONObject) {
        guard let path = json.string("path"), let seq = json.int("seq") else {
            return nil
        }
        self.path = path
        self.description = json.string("description")
        self.bytes = json.int("bytes") ?? 0
        self.seq = seq
        self.time = Date(timeIntervalSince1970: (json.double("time") ?? 0.0) / 1000.0)
    }

    /// The file's name, without its directory or `.md`.
    var name: String {
        let last = self.path.split(separator: "/").last.map(String.init) ?? self.path
        return last.hasSuffix(".md") ? String(last.dropLast(3)) : last
    }

    /// Its directory, as `topics`; nil at the top.
    var directory: String? {
        let parts = self.path.split(separator: "/")
        return parts.count > 1 ? parts.dropLast().joined(separator: "/") : nil
    }
}

/// One change to a memory file: who made it, when, and whether it is still readable.
struct MemoryChange: Equatable {
    var seq: Int
    var path: String
    var deleted: Bool
    var redacted: Bool
    var time: Date
    /// The chat that made it (a global ID), with the entry of its call; nil for the user's own, from Settings.
    var conversationId: Int?
    var entryId: Int?
    /// Made by a dream.
    var dream: Bool

    init?(json: JSONObject, globalId: (Int) -> Int) {
        guard let seq = json.int("seq"), let path = json.string("path") else {
            return nil
        }
        self.seq = seq
        self.path = path
        self.deleted = json.bool("deleted") ?? false
        self.redacted = json.bool("redacted") ?? false
        self.time = Date(timeIntervalSince1970: (json.double("time") ?? 0.0) / 1000.0)
        self.conversationId = json.int("conversationId").map(globalId)
        self.entryId = json.int("entryId")
        self.dream = json.bool("dream") ?? false
    }
}

/// A YAML scalar's text: a quoted one without its quotes ("..." with JSON's escapes, '...' with '' for '), as the
/// server's YAML parser reads it; a plain one as it is.
private func unquotedYAML(_ value: String) -> String {
    if value.count >= 2, value.hasPrefix("\""), value.hasSuffix("\"") {
        if let data = value.data(using: .utf8), let decoded = try? JSONDecoder().decode(String.self, from: data) {
            return decoded
        }
        return String(value.dropFirst().dropLast())
    }
    if value.count >= 2, value.hasPrefix("'"), value.hasSuffix("'") {
        return String(value.dropFirst().dropLast()).replacingOccurrences(of: "''", with: "'")
    }
    return value
}

/// A file's text split as the server reads it: the front matter's description, and the text after it.
func memoryFrontMatter(_ content: String) -> (description: String?, body: String) {
    guard content.hasPrefix("---\n"), let end = content.range(of: "\n---", range: content.index(content.startIndex, offsetBy: 3) ..< content.endIndex) else {
        return (nil, content)
    }
    var description: String?
    for line in content[content.index(content.startIndex, offsetBy: 4) ..< end.lowerBound].split(separator: "\n") where line.hasPrefix("description:") {
        let value = unquotedYAML(line.dropFirst("description:".count).trimmingCharacters(in: .whitespaces))
        description = value.isEmpty ? nil : value
    }
    let rest = content[end.upperBound...].drop(while: { $0 == "\n" })
    return (description, String(rest))
}

/// A file's content and every version of it, newest first.
struct MemoryFileDetail: Equatable {
    var path: String
    var content: String
    var seq: Int
    var versions: [MemoryChange]
}

/// A dream (a hidden chat).
struct MemoryDream: Equatable {
    var conversationId: Int
    var started: Date
    var ended: Date?
    var ok: Bool
    /// How many files it changed; known in the list of dreams.
    var files: Int = 0

    init(conversationId: Int, started: Date, ended: Date?, ok: Bool, files: Int = 0) {
        self.conversationId = conversationId
        self.started = started
        self.ended = ended
        self.ok = ok
        self.files = files
    }

    /// `conversationId` turned into a global ID by `globalId`.
    init?(json: JSONObject, globalId: (Int) -> Int) {
        guard let id = json.int("conversationId"), let started = json.double("started") else {
            return nil
        }
        self.init(conversationId: globalId(id), started: Date(timeIntervalSince1970: started / 1000.0), ended: json.double("ended").map { Date(timeIntervalSince1970: $0 / 1000.0) }, ok: json.bool("ok") ?? false, files: json.int("files") ?? 0)
    }

    var isRunning: Bool {
        return self.ended == nil
    }
}

struct MemoryOverview: Equatable {
    var files: [MemoryFile]
    var dream: MemoryDream?
}

/// What Settings > Memory asks a server for (the `memory.*` methods).
protocol MemoryService: AnyObject {
    var memory: MemorySettings { get }
    func setMemoryEnabled(_ enabled: Bool)
    /// Nil: the server's default model.
    func setMemoryDreamModel(_ model: ModelInfo?)
    func setMemoryDreamScope(_ scope: String)
    func memoryOverview() -> Signal<MemoryOverview, RequestError>
    func memoryFile(_ path: String) -> Signal<MemoryFileDetail, RequestError>
    /// A version's content: nil when it was a delete or is redacted.
    func memoryVersion(_ seq: Int, path: String) -> Signal<String?, RequestError>
    func memoryChanges(before: Int?) -> Signal<[MemoryChange], RequestError>
    /// `seq`: the version the change is based on; nil for a new file. Gives the new version.
    func writeMemory(path: String, content: String, seq: Int?) -> Signal<Int, RequestError>
    func deleteMemory(path: String, seq: Int) -> Signal<Int, RequestError>
    func redactMemory(seq: Int) -> Signal<Void, RequestError>
    /// A dream now; gives its chat (a global ID).
    func dreamNow() -> Signal<Int, RequestError>
    /// Every dream, newest first.
    func memoryDreams() -> Signal<[MemoryDream], RequestError>
}
