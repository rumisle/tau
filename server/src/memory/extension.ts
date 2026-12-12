// The `memory` extension (docs/memory.md): the memory tool and the memory section. A chat has memory when its agent
// selects this extension, which is fixed when the chat is created; the server's switch is read at each call and render.
import type { Context } from "@earendil-works/chord/context";
import { defineExtension, defineTool, type Extension, section, type Storage, type TaskId } from "@earendil-works/pi-durable";
import { arr, int, lit, obj, opt, str, union } from "@earendil-works/pi-schema";
import { overBudget, POLICY } from "./policy.ts";
import { type Actor, type Change, description, isTop, MemoryPathError, type MemoryStore, normalizePath, type Refusal, type Version } from "./store.ts";

export const MEMORY_EXTENSION = "memory";

/** Roughly what the top of the tree may cost in every request, in tokens. */
export const TOP_BUDGET_TOKENS = 4_000;

export type MemoryHost = {
	readonly store: MemoryStore;
	/** The server's switch. */
	enabled(): boolean;
	storage(): Storage;
};

const CJK = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/gu;

/** Tokens, roughly: a CJK character is about one, other text about four characters to one. */
export function estimateTokens(text: string): number {
	const cjk = text.match(CJK)?.length ?? 0;
	return cjk + Math.ceil((text.length - cjk) / 4);
}

/** The tree as the prompt shows it: the top files whole with their versions, the others by path and description, cut at the budget. */
export function renderTree(store: MemoryStore, budget = TOP_BUDGET_TOKENS): string {
	const files = store.files();
	const blocks: string[] = [];
	for (const file of files.filter((each) => isTop(each.path))) blocks.push(`<file path="${file.path}" version="${file.seq}">\n${file.content ?? ""}\n</file>`);
	const below = files.filter((each) => !isTop(each.path));
	if (below.length > 0) {
		blocks.push("Below the top (view a file to read it):");
		for (const file of below) {
			const about = description(file.content ?? "");
			blocks.push(`- ${file.path}${about === undefined ? "" : `: ${about}`}`);
		}
	}
	if (blocks.length === 0) return "<memory_files>\nNo memory files yet.\n</memory_files>";
	const out: string[] = [];
	let used = 0;
	let cut = 0;
	for (const line of blocks.join("\n").split("\n")) {
		const cost = estimateTokens(line) + 1;
		if (cut === 0 && used + cost <= budget) {
			out.push(line);
			used += cost;
		} else cut++;
	}
	if (cut > 0) out.push(overBudget(cut));
	return `<memory_files>\n${out.join("\n")}\n</memory_files>`;
}

/** The section's whole text, as the prompt shows it. */
export function memorySection(store: MemoryStore): string {
	return `<memory>\n${POLICY}\n\n${renderTree(store)}\n</memory>`;
}

const DESCRIPTION =
	"Read and change the user's memory: files that last across chats (the memory section of the prompt says what is in " +
	"them). Commands: view (path: a file, with its version and line numbers, view_range [first, last] for part of it, -1 " +
	"for the end; or a directory, / for all: its files with size, version and description), create (path, file_text: " +
	"a new file; to replace one, give its version), str_replace (path, version, old_str: text that occurs once in it, " +
	"new_str), insert (path, version, insert_line: the line to insert after, 0 for the start, insert_text), delete (path, " +
	"version), rename (old_path, version, new_path). version is the file's version as you last saw it, in the prompt or " +
	"from view; a change to a file at another version is refused, with the file as it is now.";

type Args = {
	command: "view" | "create" | "str_replace" | "insert" | "delete" | "rename";
	path?: string;
	version?: number;
	view_range?: number[];
	file_text?: string;
	old_str?: string;
	new_str?: string;
	insert_line?: number;
	insert_text?: string;
	old_path?: string;
	new_path?: string;
};

class MemoryToolError extends Error {}

function numbered(content: string, first = 1): string {
	return content
		.split("\n")
		.map((line, index) => `${String(index + first).padStart(6)}\t${line}`)
		.join("\n");
}

function size(bytes: number): string {
	return bytes < 1024 ? `${bytes}B` : `${(bytes / 1024).toFixed(1)}K`;
}

function need<K extends keyof Args>(args: Args, key: K): NonNullable<Args[K]> {
	const value = args[key];
	if (value === undefined || value === null) throw new MemoryToolError(`${args.command} needs ${key}`);
	return value as NonNullable<Args[K]>;
}

function existing(store: MemoryStore, path: string): Version {
	const file = store.file(path);
	if (file === undefined) throw new MemoryToolError(`No file at ${path}`);
	return file;
}

/** A refused change: nothing changed; the file as it is now, with its version. */
function refusal(refused: Refusal, asked: number | undefined): string {
	const { path, current } = refused;
	if (current === undefined) return `Refused: there is no file at ${path} now. Nothing changed.`;
	const why =
		refused.reason === "exists"
			? `${path} exists, at version ${current.seq}; a change to it names that version`
			: `${path} is at version ${current.seq} now, not ${asked}`;
	return `Refused: ${why}. Nothing changed. It is:\n${numbered(current.content ?? "")}\nMake the change again with version: ${current.seq}.`;
}

/** Runs one command; the text the model reads. */
export function runCommand(store: MemoryStore, actor: Actor, args: Args): string {
	const apply = (changes: Change[], asked: number | undefined, done: (versions: number[]) => string): string => {
		const result = store.change(actor, changes);
		return "refused" in result ? refusal(result.refused, asked) : done(result.versions);
	};
	switch (args.command) {
		case "view": {
			const path = normalizePath(need(args, "path"));
			const file = store.file(path);
			if (file !== undefined) {
				const content = file.content ?? "";
				const range = args.view_range;
				if (range === undefined) return `${path}, version ${file.seq}, with line numbers:\n${numbered(content)}`;
				const lines = content.split("\n");
				const first = Math.max(1, range[0] ?? 1);
				const last = range[1] === undefined || range[1] === -1 ? lines.length : Math.min(lines.length, range[1]);
				return `${path}, version ${file.seq}, lines ${first} to ${last}:\n${numbered(lines.slice(first - 1, last).join("\n"), first)}`;
			}
			const files = store.files(path);
			if (files.length === 0) {
				if (path === "/") return "No memory files yet.";
				throw new MemoryToolError(`No file or directory at ${path}`);
			}
			return [
				`${path}: ${files.length} file${files.length === 1 ? "" : "s"} (size, version, path, description)`,
				...files.map((each) => {
					const content = each.content ?? "";
					const about = description(content);
					return `${size(Buffer.byteLength(content))}\t${each.seq}\t${each.path}${about === undefined ? "" : `\t${about}`}`;
				}),
			].join("\n");
		}
		case "create": {
			const path = normalizePath(need(args, "path"));
			if (path === "/" || store.files(path).length > 0) throw new MemoryToolError(`${path} is a directory`);
			const version = args.version;
			return apply([{ path, content: need(args, "file_text"), ...(version === undefined ? {} : { version }) }], version, ([seq]) =>
				version === undefined ? `Created ${path} (version ${seq}).` : `Replaced ${path} (version ${seq}).`,
			);
		}
		case "str_replace":
		case "insert": {
			const path = normalizePath(need(args, "path"));
			const file = existing(store, path);
			const version = args.version;
			// The new content comes from the version named, which must be the current one.
			if (version !== file.seq) return refusal({ path, reason: version === undefined ? "exists" : "stale", current: file }, version);
			const content = file.content ?? "";
			let next: string;
			if (args.command === "str_replace") {
				const old = need(args, "old_str");
				if (old === "") throw new MemoryToolError("old_str is empty");
				const count = content.split(old).length - 1;
				if (count === 0) throw new MemoryToolError(`old_str is not in ${path}`);
				if (count > 1) throw new MemoryToolError(`old_str is in ${path} ${count} times; give more of it, so that it is there once`);
				next = content.replace(old, () => args.new_str ?? "");
			} else {
				const lines = content.split("\n");
				const at = need(args, "insert_line");
				if (at < 0 || at > lines.length) throw new MemoryToolError(`insert_line must be 0 to ${lines.length}`);
				lines.splice(at, 0, ...need(args, "insert_text").split("\n"));
				next = lines.join("\n");
			}
			return apply([{ path, content: next, version }], version, ([seq]) => `Changed ${path} (version ${seq}).`);
		}
		case "delete": {
			const path = normalizePath(need(args, "path"));
			if (store.file(path) === undefined && store.files(path).length > 0) throw new MemoryToolError(`${path} is a directory: delete its files one by one`);
			existing(store, path);
			const version = args.version;
			return apply([{ path, content: null, ...(version === undefined ? {} : { version }) }], version, () => `Deleted ${path}.`);
		}
		case "rename": {
			const from = normalizePath(need(args, "old_path"));
			const to = normalizePath(need(args, "new_path"));
			if (store.file(from) === undefined && store.files(from).length > 0) throw new MemoryToolError(`${from} is a directory: rename its files one by one`);
			if (to === "/" || store.files(to).length > 0) throw new MemoryToolError(`${to} is a directory`);
			const file = existing(store, from);
			const version = args.version;
			if (version !== file.seq) return refusal({ path: from, reason: version === undefined ? "exists" : "stale", current: file }, version);
			if (store.file(to) !== undefined) throw new MemoryToolError(`${to} exists`);
			return apply([{ path: from, content: null, version }, { path: to, content: file.content ?? "" }], version, ([, seq]) => `Renamed ${from} to ${to} (version ${seq}).`);
		}
	}
}

/** The entry with the model's call: a model call's task names it; a script's call (code mode) is its script's. */
async function callingEntry(storage: Storage, taskId: TaskId, context: Context): Promise<number | undefined> {
	let id: TaskId | undefined = taskId;
	for (let depth = 0; id !== undefined && depth < 8; depth++) {
		const input = (await storage.task(id, context))?.input as { kind?: string; assistant?: number; parent?: TaskId } | undefined;
		if (input?.kind === "model") return input.assistant;
		id = input?.kind === "nested" ? input.parent : undefined;
	}
	return undefined;
}

export function memoryExtension(host: MemoryHost): Extension {
	const tool = defineTool({
		name: "memory",
		description: DESCRIPTION,
		parameters: obj({
			command: union([lit("view"), lit("create"), lit("str_replace"), lit("insert"), lit("delete"), lit("rename")]),
			path: opt(str({ description: "From /, as /profile.md or /topics/diet.md" })),
			version: opt(int({ description: "The file's version as you last saw it" })),
			view_range: opt(arr(int())),
			file_text: opt(str()),
			old_str: opt(str()),
			new_str: opt(str()),
			insert_line: opt(int({ minimum: 0 })),
			insert_text: opt(str()),
			old_path: opt(str()),
			new_path: opt(str()),
		}),
		execute: async (args, api, context: Context) => {
			const fail = (text: string) => ({ output: [{ type: "text" as const, text }], isError: true });
			if (!host.enabled()) return fail("Memory is turned off in this server's Settings.");
			try {
				let actor: Actor = { conversation: api.conversationId, call: api.callId };
				if (args.command !== "view") {
					const entry = await callingEntry(host.storage(), api.taskId, context);
					if (entry !== undefined) actor = { ...actor, entry };
				}
				return { output: [{ type: "text" as const, text: runCommand(host.store, actor, args as Args) }] };
			} catch (error) {
				if (error instanceof MemoryToolError || error instanceof MemoryPathError) return fail(error.message);
				throw error;
			}
		},
	});
	return defineExtension({
		name: MEMORY_EXTENSION,
		tools: [tool],
		sections: [
			section(
				"memory",
				(input) => {
					// Kept as the chat first saw it while it is in the context: writes elsewhere never move a running chat's prompt.
					const shown = input.shown.memory;
					if (shown !== undefined) return shown;
					if (!host.enabled()) return undefined;
					return memorySection(host.store);
				},
				{ tag: false },
			),
		],
	});
}

/** Whether a chat's stored agent selects memory: its switch, fixed when it was created. */
export function selectsMemory(agent: { extensions?: string[] | { add?: string[]; remove?: string[] } } | undefined): boolean {
	const extensions = agent?.extensions;
	if (extensions === undefined) return false;
	if (Array.isArray(extensions)) return extensions.includes(MEMORY_EXTENSION);
	return extensions.add?.includes(MEMORY_EXTENSION) === true && extensions.remove?.includes(MEMORY_EXTENSION) !== true;
}

/** Stands for the memory extension by its name in an agent change (durable resolves selections by name). */
export const MemorySelection: Extension = defineExtension({ name: MEMORY_EXTENSION });

