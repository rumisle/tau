// The `memory` extension (docs/memory.md): the memory tool and the memory section. A chat has memory when its agent
// selects this extension, which is fixed when the chat is created; the server's switch is read at each call and render.
import type { Context } from "@earendil-works/chord/context";
import { type ConversationId, defineExtension, defineTool, type Extension, section, type Storage } from "@earendil-works/pi-durable";
import { arr, int, lit, obj, opt, str, union } from "@earendil-works/pi-schema";
import { modelCallId } from "../shown.ts";
import { overBudget, POLICY } from "./policy.ts";
import { type Change, description, isTop, MemoryPathError, type MemoryStore, normalizePath, type Refusal, ROOT, within } from "./store.ts";

export const MEMORY_EXTENSION = "memory";

/** Roughly what the top of the tree may cost in every request, in tokens. */
export const TOP_BUDGET_TOKENS = 8_000;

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

/**
 * The tree as the prompt shows it: the top files whole, the others by path and description, cut at the budget. The top
 * files shown whole count as seen by the chat.
 */
export function renderTree(store: MemoryStore, conversation: number, budget = TOP_BUDGET_TOKENS): string {
	const files = store.files();
	const blocks: { text: string; path?: string }[] = [];
	for (const file of files.filter((each) => isTop(each.path))) blocks.push({ text: `<file path="${file.path}">\n${file.content ?? ""}\n</file>`, path: file.path });
	const below = files.filter((each) => !isTop(each.path));
	if (below.length > 0) {
		blocks.push({ text: "Below the top (view a file to read it):" });
		for (const file of below) {
			const about = description(file.content ?? "");
			blocks.push({ text: `- ${file.path}${about === undefined ? "" : `: ${about}`}` });
		}
	}
	if (blocks.length === 0) return "<memory_files>\nNo memory files yet.\n</memory_files>";
	const out: string[] = [];
	let used = 0;
	let cut: number | undefined;
	for (const block of blocks) {
		const cost = estimateTokens(block.text) + 1;
		if (cut === undefined && used + cost <= budget) {
			out.push(block.text);
			used += cost;
			if (block.path !== undefined) store.see(conversation, block.path);
			continue;
		}
		if (cut === undefined) {
			// The part of the block that fits, by lines.
			cut = 0;
			const lines = block.text.split("\n");
			let kept = 0;
			for (const line of lines) {
				const lineCost = estimateTokens(line) + 1;
				if (used + lineCost > budget) break;
				used += lineCost;
				kept++;
			}
			if (kept > 0) out.push(lines.slice(0, kept).join("\n"));
			cut += lines.length - kept;
			continue;
		}
		cut += block.text.split("\n").length;
	}
	if (cut !== undefined) out.push(overBudget(cut));
	return `<memory_files>\n${out.join("\n")}\n</memory_files>`;
}

/** The section's whole text, as the prompt shows it. */
export function memorySection(store: MemoryStore, conversation: number): string {
	return `<memory>\n${POLICY}\n\n${renderTree(store, conversation)}\n</memory>`;
}

const DESCRIPTION =
	"Read and change the user's memory: files under /memories that last across chats (the memory section of the prompt " +
	"says what is in them). Commands: view (path: a file, with line numbers, view_range [first, last] for part of it, " +
	"-1 for the end; or a directory: its files with size and description), create (path, file_text: a new file, or a " +
	"whole file you have seen), str_replace (path, old_str: text that occurs once in it, new_str), insert (path, " +
	"insert_line: the line to insert after, 0 for the start, insert_text), delete (path: a file or a directory), rename " +
	"(old_path, new_path: a file or a directory). A change to a file that changed since you last saw it is refused, with " +
	"the file as it is now.";

type Args = {
	command: "view" | "create" | "str_replace" | "insert" | "delete" | "rename";
	path?: string;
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
	const lines = content.split("\n");
	return lines.map((line, index) => `${String(index + first).padStart(6)}\t${line}`).join("\n");
}

function size(bytes: number): string {
	return bytes < 1024 ? `${bytes}B` : `${(bytes / 1024).toFixed(1)}K`;
}

function need<K extends keyof Args>(args: Args, key: K): NonNullable<Args[K]> {
	const value = args[key];
	if (value === undefined || value === null) throw new MemoryToolError(`${args.command} needs ${key}`);
	return value as NonNullable<Args[K]>;
}

/** Runs one command for `conversation` at `entry`; the text the model reads. */
export function runCommand(store: MemoryStore, conversation: number, entry: number | undefined, args: Args): string {
	const actor = { conversation, ...(entry === undefined ? {} : { entry }) };
	const apply = (changes: Change[], done: string): string => {
		const result = store.change(actor, changes);
		if ("refused" in result) return refusal(store, conversation, result.refused);
		return done;
	};
	switch (args.command) {
		case "view": {
			const path = normalizePath(need(args, "path"));
			const file = store.file(path);
			if (file !== undefined) {
				store.see(conversation, path);
				const content = file.content ?? "";
				const range = args.view_range;
				if (range === undefined) return `${path}, with line numbers:\n${numbered(content)}`;
				const lines = content.split("\n");
				const first = Math.max(1, range[0] ?? 1);
				const last = range[1] === undefined || range[1] === -1 ? lines.length : Math.min(lines.length, range[1]);
				return `${path}, lines ${first} to ${last}:\n${numbered(lines.slice(first - 1, last).join("\n"), first)}`;
			}
			const files = store.files(path);
			if (files.length === 0) {
				if (path === ROOT) return "No memory files yet.";
				throw new MemoryToolError(`No file or directory at ${path}`);
			}
			return [`${path}: ${files.length} file${files.length === 1 ? "" : "s"} (size, path, description)`, ...files.map((each) => {
				const content = each.content ?? "";
				const about = description(content);
				return `${size(Buffer.byteLength(content))}\t${each.path}${about === undefined ? "" : `\t${about}`}`;
			})].join("\n");
		}
		case "create": {
			const path = normalizePath(need(args, "path"));
			if (path === ROOT || store.files(path).length > 0) throw new MemoryToolError(`${path} is a directory`);
			const existed = store.file(path) !== undefined;
			return apply([{ path, content: need(args, "file_text") }], existed ? `Rewrote ${path}.` : `Created ${path}.`);
		}
		case "str_replace": {
			const path = normalizePath(need(args, "path"));
			const file = existing(store, path);
			if (store.seen(conversation, path) !== file.seq) return refusal(store, conversation, { path, current: file, reason: store.seen(conversation, path) === undefined ? "unseen" : "changed" });
			const content = file.content ?? "";
			const old = need(args, "old_str");
			if (old === "") throw new MemoryToolError("old_str is empty");
			const count = content.split(old).length - 1;
			if (count === 0) throw new MemoryToolError(`old_str is not in ${path}`);
			if (count > 1) throw new MemoryToolError(`old_str is in ${path} ${count} times; give more of it, so that it is there once`);
			return apply([{ path, content: content.replace(old, () => args.new_str ?? "") }], `Changed ${path}.`);
		}
		case "insert": {
			const path = normalizePath(need(args, "path"));
			const file = existing(store, path);
			if (store.seen(conversation, path) !== file.seq) return refusal(store, conversation, { path, current: file, reason: store.seen(conversation, path) === undefined ? "unseen" : "changed" });
			const lines = (file.content ?? "").split("\n");
			const at = need(args, "insert_line");
			if (at < 0 || at > lines.length) throw new MemoryToolError(`insert_line must be 0 to ${lines.length}`);
			lines.splice(at, 0, ...need(args, "insert_text").split("\n"));
			return apply([{ path, content: lines.join("\n") }], `Inserted into ${path}.`);
		}
		case "delete": {
			const path = normalizePath(need(args, "path"));
			const file = store.file(path);
			const paths = file !== undefined ? [path] : store.files(path).map((each) => each.path);
			if (paths.length === 0) throw new MemoryToolError(`No file or directory at ${path}`);
			return apply(paths.map((each) => ({ path: each, content: null })), file !== undefined ? `Deleted ${path}.` : `Deleted ${path} and its ${paths.length} file${paths.length === 1 ? "" : "s"}.`);
		}
		case "rename": {
			const from = normalizePath(need(args, "old_path"));
			const to = normalizePath(need(args, "new_path"));
			if (from === ROOT || to === ROOT) throw new MemoryToolError(`${ROOT} itself cannot be renamed`);
			if (within(to, from)) throw new MemoryToolError(`${to} is inside ${from}`);
			if (store.file(to) !== undefined || store.files(to).length > 0) throw new MemoryToolError(`${to} exists`);
			const file = store.file(from);
			const moving = file !== undefined ? [file] : store.files(from);
			if (moving.length === 0) throw new MemoryToolError(`No file or directory at ${from}`);
			const changes: Change[] = [];
			for (const each of moving) {
				changes.push({ path: each.path, content: null });
				changes.push({ path: to + each.path.slice(from.length), content: each.content ?? "" });
			}
			return apply(changes, `Renamed ${from} to ${to}.`);
		}
	}
}

function existing(store: MemoryStore, path: string) {
	const file = store.file(path);
	if (file === undefined) throw new MemoryToolError(`No file at ${path}`);
	return file;
}

/** A refused change: the file as it is now, which the chat has now seen. */
function refusal(store: MemoryStore, conversation: number, refused: Refusal): string {
	const { path, current } = refused;
	if (current === undefined) {
		store.see(conversation, path);
		return `Refused: ${path} was deleted since you last saw it. Nothing changed.`;
	}
	store.see(conversation, path);
	const why = refused.reason === "unseen" ? `you have not read ${path} in this chat` : `${path} changed since you last saw it`;
	return `Refused: ${why}. Nothing changed. It is now:\n${numbered(current.content ?? "")}\nMake the change against this.`;
}

/** The entry with the model's call: what a change links to. A script's call is the script's (code mode). */
async function callingEntry(storage: Storage, conversation: ConversationId, callId: string, context: Context): Promise<number | undefined> {
	const id = modelCallId(callId);
	const page = await storage.scanEntries({ conversationId: conversation }, 50, undefined, context);
	for (const entry of page.items) {
		for (const message of entry.model ?? []) {
			if (message.role === "assistant" && message.content.some((block) => block.type === "toolCall" && block.id === id)) return entry.id;
		}
	}
	return undefined;
}

export function memoryExtension(host: MemoryHost): Extension {
	const tool = defineTool({
		name: "memory",
		description: DESCRIPTION,
		parameters: obj({
			command: union([lit("view"), lit("create"), lit("str_replace"), lit("insert"), lit("delete"), lit("rename")]),
			path: opt(str({ description: "Under /memories" })),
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
				const entry = args.command === "view" ? undefined : await callingEntry(host.storage(), api.conversationId, api.callId, context);
				return { output: [{ type: "text" as const, text: runCommand(host.store, api.conversationId, entry, args as Args) }] };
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
				async (input) => {
					const id = input.conversationId;
					// Kept as the chat first saw it while it is in the context: writes elsewhere never move a running chat's prompt.
					const shown = input.shown.memory;
					if (shown !== undefined) return shown;
					if (!host.enabled()) return undefined;
					return memorySection(host.store, id);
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
