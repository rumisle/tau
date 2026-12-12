// The `memory.*` methods (docs/memory.md, docs/protocol.md): Settings > Memory reads the store and changes it as the
// user; a change names the version it was based on, checked as a chat's would be.
import type { Host } from "../host.ts";
import { int, limit, ProtocolError, str } from "../protocol.ts";
import { DreamError } from "./dream.ts";
import { description, type Dream, MemoryPathError, type MemoryStore, normalizePath, type Version } from "./store.ts";

export const MEMORY_METHODS: ReadonlySet<string> = new Set(["memory.files", "memory.file", "memory.version", "memory.changes", "memory.write", "memory.delete", "memory.redact", "memory.dream", "memory.dreams"]);

/** A version as the apps show it: no content, who made it (a dream says so). */
function change(version: Version, store: MemoryStore) {
	return {
		seq: version.seq,
		path: version.path,
		...(version.deleted ? { deleted: true as const } : {}),
		...(version.redacted ? { redacted: true as const } : {}),
		time: version.time,
		...(version.conversation === undefined ? {} : { conversationId: version.conversation, ...(store.isDream(version.conversation) ? { dream: true as const } : {}) }),
		...(version.entry === undefined ? {} : { entryId: version.entry }),
	};
}

function path(params: Record<string, unknown>): string {
	try {
		const value = normalizePath(str(params, "path"));
		if (value === "/") throw new MemoryPathError("/ is the directory of every file");
		return value;
	} catch (error) {
		if (error instanceof MemoryPathError) throw new ProtocolError("bad_request", error.message);
		throw error;
	}
}

/** A dream as the apps show it: running while it has no `ended`. */
function dreamOut(dream: Dream) {
	return { conversationId: dream.conversation, started: dream.started, ...(dream.ended === undefined ? {} : { ended: dream.ended, ok: dream.ok === true }) };
}

export async function memoryRequest(host: Host, method: string, params: Record<string, unknown>): Promise<unknown> {
	const { store, dreamer } = host.memory;
	switch (method) {
		case "memory.files": {
			// The last dream too, for Settings to say when it was and whether one runs.
			const dream = store.dreams()[0];
			return {
				files: store.files().map((file) => {
					const about = description(file.content ?? "");
					return { path: file.path, ...(about === undefined ? {} : { description: about }), bytes: Buffer.byteLength(file.content ?? ""), seq: file.seq, time: file.time };
				}),
				...(dream === undefined ? {} : { dream: dreamOut(dream) }),
			};
		}
		case "memory.dreams": {
			const files = store.dreamFiles();
			return { dreams: store.dreams().map((dream) => ({ ...dreamOut(dream), files: files.get(dream.conversation) ?? 0 })) };
		}
		case "memory.file": {
			const at = path(params);
			const file = store.file(at);
			if (file === undefined) throw new ProtocolError("not_found", `No memory file ${at}`);
			return { path: at, content: file.content ?? "", seq: file.seq, versions: store.history(at).map((each) => change(each, store)) };
		}
		case "memory.version": {
			const seq = int(params, "seq");
			const found = store.version(seq);
			if (found === undefined) throw new ProtocolError("not_found", `No memory version ${seq}`);
			return { ...change(found, store), ...(found.content === undefined ? {} : { content: found.content }) };
		}
		case "memory.changes":
			return { changes: store.changes(limit(params), int(params, "before", true)).map((each) => change(each, store)) };
		case "memory.write":
		case "memory.delete": {
			const at = path(params);
			const content = method === "memory.write" ? str(params, "content") : null;
			// As the tool: a change to a file names its version; a new file none.
			const seq = int(params, "seq", true);
			const result = store.change({}, [{ path: at, content, ...(seq === undefined ? {} : { version: seq }) }]);
			if ("refused" in result) {
				const { reason, current } = result.refused;
				throw new ProtocolError("busy", reason === "missing" ? `No memory file ${at}` : reason === "exists" ? `${at} exists, at version ${current!.seq}` : `${at} is at version ${current!.seq} now, not ${seq}`);
			}
			return { seq: result.versions[0] };
		}
		case "memory.redact": {
			const seq = int(params, "seq");
			const result = store.redact(seq);
			if (result === "missing") throw new ProtocolError("not_found", `No memory version ${seq}`);
			if (result === "current") throw new ProtocolError("bad_request", "That is the file as it is now: change the file first, then redact the version");
			return {};
		}
		case "memory.dream":
			try {
				return { conversationId: await dreamer.now() };
			} catch (error) {
				if (error instanceof DreamError) throw new ProtocolError("bad_request", error.message);
				throw error;
			}
		default:
			throw new ProtocolError("bad_request", `Unknown method ${method}`);
	}
}
