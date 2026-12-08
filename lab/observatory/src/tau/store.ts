// The observatory's view of one tau server, read only: the chat list (dialogs.subscribe), the live state of the
// conversations that work (conversation.subscribe while busy), and the model calls of the recently active ones
// (conversation.history, then what each dialog event says is new). Nothing here writes: the connection refuses every
// method but the reading ones, so no change to this page can touch a chat.
import { createStore, get, set } from "idb-keyval";
import { TauClient } from "tau-client/connection.ts";
import type { Dialog, DialogsResult, Entry, HistoryResult, JsonObject } from "tau-client/protocol.ts";
import { ConversationReplica } from "tau-client/replica.ts";

const READ_METHODS = new Set(["hello", "dialogs.subscribe", "conversation.subscribe", "conversation.unsubscribe", "conversation.history", "usage.report", "usage.background", "models.list"]);

/** How many recently active conversations' history is read at start, and how far back. */
const START_CONVERSATIONS = 30;
const START_SPAN_MS = 24 * 3600_000;
/** How often the requests that are no answers are asked for: they come as no event */
const BACKGROUND_POLL_MS = 5000;
const HISTORY_LIMIT = 60;
/** Reading further back (the timeline, the tools' window): larger pages, so a busy chat's day takes a few */
const OLDER_LIMIT = 300;
const MAX_REQUESTS = 5000;

/** A tool's run: from a result's end less its duration, or, while it runs, from the end of the call that asked for it */
export type ToolSpan = {
	key: string;
	conversationId: number;
	/** The result's entry; none while it runs */
	entryId?: number;
	name: string;
	start: number;
	/** None while it runs */
	end?: number;
	failed: boolean;
	/** What it was asked, on one line */
	preview: string;
	/** The row of the call that asked for it */
	callerKey?: string;
	/** A `subagent` call's: the subagent it started or wrote to */
	target?: { conversationId: number; action: string };
	/** A command's whole text, heredoc bodies left out, at most a few thousand characters (src/tau/toolkinds.ts) */
	command?: string;
	/** What the result says: the CPU time a command took, its exit code, and the output's length in characters */
	cpuMs?: number;
	exitCode?: number;
	outputChars?: number;
	/** Cut off by the server restarting, or stopped */
	interrupted?: boolean;
};

/** A subagent's answer coming back to its leader, as the leader's message (`<subagent … conversation="N">`) */
export type Report = { key: string; conversationId: number; from: number; at: number; failed: boolean };

type Caller = { key: string; at: number; end?: number; preview: string; command?: string };

/** A command without its heredocs' bodies (the files it writes), kept short */
function commandOf(args: JsonObject | undefined): string | undefined {
	const command = args?.command;
	if (typeof command !== "string") return undefined;
	return command.replace(/<<-?\s*['"]?(\w+)['"]?([^\n]*)\n[\s\S]*?\n\1\b/g, "<<$1$2").slice(0, 4000);
}

/** A `subagent` tool result's subagent: from its details, `{ name, conversationId, action }` */
function subagentTarget(message: JsonObject): { target?: ToolSpan["target"] } {
	if (message.toolName !== "subagent") return {};
	const details = message.details as JsonObject | undefined;
	const id = details?.conversationId;
	return typeof id === "number" ? { target: { conversationId: id, action: String(details?.action ?? "") } } : {};
}

/** A tool call on one line: its command or code, or its arguments as `key value` pairs */
export function callPreview(args: JsonObject | undefined): string {
	const all = args ?? {};
	if (typeof all.command === "string") return all.command.split("\n")[0].slice(0, 200);
	if (typeof all.code === "string") return (all.code.split("\n").find((line) => line.trim() && !line.startsWith("//")) ?? "").slice(0, 200);
	return Object.entries(all)
		.map(([key, value]) => `${key} ${typeof value === "string" ? value.split("\n")[0] : JSON.stringify(value)}`)
		.join("   ")
		.slice(0, 200);
}

export type BackgroundKind = "cache-warming" | "compaction";
type BackgroundCall = { kind: BackgroundKind; conversationId: number; time: number; input: number; output: number; cacheRead: number; cacheWrite: number; cost: number };

function backgroundRequest(call: BackgroundCall): Request {
	const key = `bg:${call.kind}:${call.conversationId}:${call.time}`;
	return {
		key,
		rowKey: key,
		conversationId: call.conversationId,
		at: call.time,
		kind: call.kind,
		usage: { input: call.input, output: call.output, cacheRead: call.cacheRead, cacheWrite: call.cacheWrite, cost: { total: call.cost } },
	};
}

export type Usage = { input: number; output: number; cacheRead: number; cacheWrite: number; cost?: { total?: number } };

/** One model call: an answer the model gave, or one being given now. */
export type Request = {
	key: string;
	conversationId: number;
	entryId?: number;
	at: number;
	model?: string;
	usage?: Usage;
	durationMs?: number;
	firstTokenMs?: number;
	stopReason?: string;
	error?: string;
	/** Being answered now: no usage yet. */
	running?: true;
	/** A request that is no answer (a prompt cache refresh, a compaction summary), from the usage ledger */
	kind?: BackgroundKind;
	/** What the list knows the row by: a call being answered keeps it when it becomes its answer, so it finishes in place */
	rowKey: string;
	/** When it finished while the page watched, for a moment's highlight */
	doneAt?: number;
};

/** What a working conversation is doing, from its `pi.live`. */
export type Doing = { conversationId: number; text: string; since?: number; tools: string[]; retry?: string; callStart?: number };

export type Status = "connecting" | "open" | "closed" | "unconfigured";

export type Snapshot = {
	status: Status;
	error?: string;
	server?: string;
	/** The server's ID's first eight characters, for tau:// links */
	serverPrefix?: string;
	/** Whether older calls can still be read */
	hasOlder: boolean;
	loadingOlder: boolean;
	/**
	 * Since when every chat's calls are read: before it, a chat with older history, or one not read at all, may have
	 * calls still to read
	 */
	completeSince: number;
	dialogs: Map<number, Dialog>;
	doing: Map<number, Doing>;
	requests: Request[];
	/** Tools run, oldest first, and those running now */
	tools: ToolSpan[];
	/** Subagents' answers back to their leaders, oldest first */
	reports: Report[];
	/** A call another pane asked to show (an alert's), and when */
	focus?: { rowKey: string; at: number };
};

export type Config = { server: string; token: string };

/** Served by a tau server, under /observatory/: it reads that server, with the token its web app keeps */
export const servedByTau = location.pathname.startsWith("/observatory");

// Where the web app keeps a server's token (web/src/tau/auth.ts): IndexedDB, database `tau`, store `tokens`, by origin
const TOKENS = createStore("tau", "tokens");

/** This server's socket, as the web app's: `wss:` for an `https:` page */
function ownSocket(): string {
	return `${location.protocol === "https:" ? "wss:" : "ws:"}//${location.host}/socket`;
}

/**
 * The server and token. Served by a tau server: that server, and the token its web app keeps for it, or a `#token=`
 * link's, kept the same way, so signing in to either signs in both. From a dev server: the page's hash
 * (`#server=…&token=…`), kept in localStorage.
 */
export async function loadConfig(): Promise<Config | undefined> {
	const hash = new URLSearchParams(location.hash.slice(1));
	if (hash.has("token")) history.replaceState(null, "", location.pathname + location.search);
	if (servedByTau) {
		const linked = hash.get("token");
		if (linked) await set(location.origin, linked, TOKENS);
		const token = linked ?? (await get<string>(location.origin, TOKENS));
		return token ? { server: ownSocket(), token } : undefined;
	}
	const server = hash.get("server") ?? localStorage.getItem("tau.server") ?? undefined;
	const token = hash.get("token") ?? localStorage.getItem("tau.token") ?? undefined;
	if (!server || !token) return undefined;
	localStorage.setItem("tau.server", server);
	localStorage.setItem("tau.token", token);
	return { server, token };
}

export async function saveConfig(config: Config) {
	if (servedByTau) {
		await set(location.origin, config.token, TOKENS);
		return;
	}
	localStorage.setItem("tau.server", config.server);
	localStorage.setItem("tau.token", config.token);
}

function socketTo({ server, token }: Config): WebSocket {
	const protocols = ["tau.v1", `tau.token.${btoa(token).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "")}`];
	return new WebSocket(server, protocols);
}

/** A client that only reads: any other method rejects before it is sent. */
function readOnly(client: TauClient): TauClient {
	const request = client.request.bind(client);
	client.request = ((method: string, params?: Record<string, unknown>) => {
		if (!READ_METHODS.has(method)) return Promise.reject(new Error(`the observatory only reads: ${method} refused`));
		return request(method, params);
	}) as TauClient["request"];
	return client;
}

function requestOf(conversationId: number, entry: Entry): Request | undefined {
	if (entry.kind !== "pi.assistant") return undefined;
	const message = (entry.model as JsonObject[] | undefined)?.[0] as JsonObject | undefined;
	if (message === undefined) return undefined;
	return {
		key: `${conversationId}:${entry.id}`,
		rowKey: `${conversationId}:${entry.id}`,
		conversationId,
		entryId: entry.id,
		at: (message.timestamp as number | undefined) ?? 0,
		model: message.model as string | undefined,
		usage: message.usage as Usage | undefined,
		durationMs: message.durationMs as number | undefined,
		firstTokenMs: message.firstTokenMs as number | undefined,
		stopReason: message.stopReason as string | undefined,
		error: message.errorMessage as string | undefined,
	};
}

/** The time of an entry, from its message */
function timeOf(entry: Entry | undefined): number | undefined {
	return ((entry?.model as JsonObject[] | undefined)?.[0]?.timestamp as number | undefined) ?? undefined;
}

/** What `pi.live` says a conversation is doing; undefined while idle. `starts` has run starts read on their own. */
function doingOf(conversationId: number, replica: ConversationReplica, starts: Map<number, number>): Doing | undefined {
	const live = replica.docs["pi.live"] as JsonObject | undefined;
	const run = live?.run as JsonObject | undefined;
	if (run === undefined) return undefined;
	const firstId = run.first as number | undefined;
	const started = firstId === undefined ? undefined : (timeOf(replica.entries.get(firstId)) ?? starts.get(firstId));
	// NaN: being read
	const since = started !== undefined && Number.isFinite(started) ? started : undefined;
	const tools = ((live!.tools as JsonObject[] | undefined) ?? []).filter((slot) => slot.status === "running" || slot.status === "sleeping" || slot.status === "waiting").map((slot) => slot.name as string);
	const generation = live!.generation as JsonObject | undefined;
	const retry = (generation?.retry as JsonObject | undefined)?.error as string | undefined;
	let text = "working";
	if (tools.length > 0) text = `running ${[...new Set(tools)].join(", ")}`;
	else if (retry !== undefined) text = "retrying";
	else if (generation !== undefined) text = generation.message === undefined ? "waiting for the first token" : "answering";
	else if (run.afterRun !== undefined) text = "finishing";
	// The call's start, as its answer will have it
	const callStart = (generation?.message as JsonObject | undefined)?.timestamp as number | undefined;
	return { conversationId, text, since, tools, retry, callStart };
}

export class Observatory {
	#snapshot: Snapshot = { status: "unconfigured", dialogs: new Map(), doing: new Map(), requests: [], tools: [], reports: [], hasOlder: true, loadingOlder: false, completeSince: Date.now() };
	readonly #listeners = new Set<() => void>();
	#client: TauClient | undefined;
	readonly #replicas = new Map<number, ConversationReplica>();
	/** The newest entry each conversation's requests were read up to. */
	readonly #readUpTo = new Map<number, number>();
	/** The oldest entry read of each conversation whose history goes further back. */
	readonly #olderFrom = new Map<number, number>();
	/** The time of the oldest entry read of each conversation */
	readonly #oldestAt = new Map<number, number>();
	readonly #requests = new Map<string, Request>();
	#config: Config | undefined;
	/** When runs began whose first entry the replica does not have (a long run), by that entry */
	readonly #runStarts = new Map<number, number>();
	/** Whether the first read is done: what comes after it is new, and finishes with a highlight */
	#started = false;
	#runSeq = 0;
	/** Tools run, by key, and those running now, by conversation */
	readonly #tools = new Map<string, ToolSpan>();
	readonly #liveTools = new Map<number, ToolSpan[]>();
	readonly #reports = new Map<string, Report>();
	/** The calls that asked for tools, by the tool call's ID */
	readonly #callers = new Map<string, Caller>();
	/** When a running tool was first seen, by its call ID: its start when its call's end is not known */
	readonly #toolSeen = new Map<string, number>();
	/** The row of a call that stopped being answered before its answer came, by conversation */
	readonly #pendingRows = new Map<number, string>();
	#retry: ReturnType<typeof setTimeout> | undefined;
	#backgroundPoll: ReturnType<typeof setInterval> | undefined;
	/** The newest and oldest request that is no answer read so far */
	#backgroundNewest = 0;
	#backgroundOldest = Number.MAX_SAFE_INTEGER;

	subscribe = (listener: () => void) => {
		this.#listeners.add(listener);
		return () => this.#listeners.delete(listener);
	};

	getSnapshot = () => this.#snapshot;

	#set(change: Partial<Snapshot>) {
		this.#snapshot = { ...this.#snapshot, ...change };
		for (const listener of this.#listeners) listener();
	}

	start(config: Config) {
		this.#config = config;
		void this.#connect();
	}

	async #connect() {
		const config = this.#config!;
		clearTimeout(this.#retry);
		this.#set({ status: "connecting", server: new URL(config.server).host, error: undefined });
		try {
			const client = readOnly(await TauClient.open(socketTo(config)));
			this.#client = client;
			this.#set({ serverPrefix: String(client.hello?.serverId ?? "").slice(0, 8).toLowerCase() });
			client.on((push) => {
				if (push.event === "dialog") this.#onDialog(push.dialog as Dialog);
			});
			const result = await client.request<DialogsResult>("dialogs.subscribe", {});
			const dialogs = new Map(result.dialogs.map((dialog) => [dialog.conversation.id, dialog]));
			this.#set({ status: "open", dialogs });
			for (const dialog of dialogs.values()) this.#watch(dialog);
			void this.#readRecent([...dialogs.values()]);
			void this.#readBackground({ since: Date.now() - START_SPAN_MS }, false);
			this.#backgroundPoll = setInterval(() => void this.#readBackground({ since: this.#backgroundNewest - 1 }, true), BACKGROUND_POLL_MS);
			void client.closed.then(() => this.#onClose());
		} catch (error) {
			this.#set({ status: "closed", error: String((error as Error).message ?? error) });
			this.#retry = setTimeout(() => void this.#connect(), 3000);
		}
	}

	/** Asks the requests pane to show a call */
	focus(rowKey: string) {
		this.#set({ focus: { rowKey, at: Date.now() } });
	}

	/** A page of a conversation's entries, for a request's details: those before `before`, newest last. */
	async history(conversationId: number, params: { before?: number; limit: number }): Promise<HistoryResult> {
		const client = this.#client;
		if (client === undefined) throw new Error("not connected");
		return client.request<HistoryResult>("conversation.history", { conversationId, ...params });
	}

	/** The answer a working conversation is streaming now, as far as it has come; undefined when none is. */
	liveMessage(conversationId: number): JsonObject | undefined {
		const live = this.#replicas.get(conversationId)?.docs["pi.live"] as JsonObject | undefined;
		return (live?.generation as JsonObject | undefined)?.message as JsonObject | undefined;
	}

	/**
	 * Requests that are no answers, from the server's usage ledger: in a span, `live` when they just came. A server
	 * without the method has none to show, and is not asked again.
	 */
	async #readBackground(span: { since?: number; before?: number }, live: boolean) {
		const client = this.#client;
		if (client === undefined) return;
		try {
			const { calls } = await client.request<{ calls: BackgroundCall[] }>("usage.background", { ...span, limit: 1000 });
			for (const call of calls) {
				const request = backgroundRequest(call);
				if (this.#requests.has(request.key)) continue;
				if (live && this.#started) request.doneAt = Date.now();
				this.#requests.set(request.key, request);
				this.#backgroundNewest = Math.max(this.#backgroundNewest, call.time);
				this.#backgroundOldest = Math.min(this.#backgroundOldest, call.time);
			}
			if (calls.length > 0) this.#set({ ...this.#lists() });
		} catch {
			clearInterval(this.#backgroundPoll);
		}
	}

	#onClose() {
		clearInterval(this.#backgroundPoll);
		for (const replica of this.#replicas.values()) replica.detach();
		this.#replicas.clear();
		this.#set({ status: "closed", doing: new Map() });
		this.#retry = setTimeout(() => void this.#connect(), 2000);
	}

	#onDialog(dialog: Dialog) {
		const dialogs = new Map(this.#snapshot.dialogs);
		dialogs.set(dialog.conversation.id, dialog);
		this.#set({ dialogs });
		this.#watch(dialog);
		// Something new in it: its requests since the last read
		const id = dialog.conversation.id;
		const last = dialog.last?.id;
		if (last !== undefined && this.#readUpTo.has(id) && last > this.#readUpTo.get(id)!) void this.#readNew(id);
		else if (last !== undefined && !this.#readUpTo.has(id)) void this.#readNew(id);
	}

	/** A working conversation is subscribed, for what it does; an idle one is let go. */
	#watch(dialog: Dialog) {
		const id = dialog.conversation.id;
		const replica = this.#replicas.get(id);
		if (dialog.busy && replica === undefined && this.#client !== undefined) {
			const next = new ConversationReplica(id);
			this.#replicas.set(id, next);
			next.onChange(() => this.#updateDoing(id));
			void next.sync(this.#client, { limit: 20 }).catch(() => undefined);
		} else if (!dialog.busy && replica !== undefined) {
			replica.detach();
			this.#replicas.delete(id);
			void this.#client?.request("conversation.unsubscribe", { conversationId: id }).catch(() => undefined);
			this.#updateDoing(id);
		}
	}

	#updateDoing(id: number) {
		const doing = new Map(this.#snapshot.doing);
		const replica = this.#replicas.get(id);
		const now = replica === undefined ? undefined : doingOf(id, replica, this.#runStarts);
		// A long run began before the entries the replica has: its first entry, read once
		const firstId = (((replica?.docs["pi.live"] as JsonObject | undefined)?.run as JsonObject | undefined)?.first) as number | undefined;
		if (now !== undefined && now.since === undefined && firstId !== undefined && !this.#runStarts.has(firstId) && this.#client !== undefined) {
			this.#runStarts.set(firstId, NaN);
			void this.#client
				.request<HistoryResult>("conversation.history", { conversationId: id, after: firstId - 1, before: firstId + 1, limit: 1 })
				.then((result) => {
					const at = timeOf(result.entries[0]);
					if (at !== undefined) this.#runStarts.set(firstId, at);
					this.#updateDoing(id);
				})
				.catch(() => undefined);
		}
		if (now === undefined) doing.delete(id);
		else doing.set(id, now);
		// The call being answered now, as a request without usage yet
		const runningKey = `${id}:running`;
		if (now !== undefined && (now.text === "answering" || now.text === "waiting for the first token" || now.text === "retrying")) {
			const dialog = this.#snapshot.dialogs.get(id);
			const model = dialog?.agent.model;
			const before = this.#requests.get(runningKey);
			// A new call: a row of its own, and an earlier call's answer that never came is not waited for
			if (before === undefined) this.#pendingRows.delete(id);
			const rowKey = before?.rowKey ?? `${id}:run:${++this.#runSeq}`;
			const at = now.callStart ?? before?.at ?? Date.now();
			this.#requests.set(runningKey, { key: runningKey, rowKey, conversationId: id, at, model: model?.modelId, running: true, ...(now.retry === undefined ? {} : { error: now.retry }) });
		} else {
			const before = this.#requests.get(runningKey);
			if (before !== undefined) this.#pendingRows.set(id, before.rowKey);
			this.#requests.delete(runningKey);
		}
		// New answers it streamed to completion come as entries of the replica too
		if (replica !== undefined) for (const entry of replica.entries.values()) this.#addEntry(id, entry, this.#started);
		this.#updateLiveTools(id, now === undefined ? undefined : replica);
		this.#set({ doing, ...this.#lists() });
	}

	/** `live`: an answer that just came, which takes the row of its call being answered and finishes with a highlight */
	#addEntry(conversationId: number, entry: Entry, live = false) {
		this.#addTools(conversationId, entry);
		const request = requestOf(conversationId, entry);
		if (request !== undefined && !this.#requests.has(request.key)) {
			if (live) {
				request.doneAt = Date.now();
				const runningKey = `${conversationId}:running`;
				const running = this.#requests.get(runningKey);
				// Its call still shows as being answered (the answer came first): this is that call
				if (running !== undefined && Math.abs(running.at - request.at) < 3000) {
					request.rowKey = running.rowKey;
					this.#requests.delete(runningKey);
				} else if (this.#pendingRows.has(conversationId)) {
					request.rowKey = this.#pendingRows.get(conversationId)!;
					this.#pendingRows.delete(conversationId);
				}
			}
			this.#requests.set(request.key, request);
		}
		this.#readUpTo.set(conversationId, Math.max(this.#readUpTo.get(conversationId) ?? 0, entry.id));
	}

	/** The requests, newest first, and the tools, oldest first, with what asked for each */
	/** Since when every chat's calls are read: the latest of a partly read chat's oldest entry and an unread chat's last */
	#completeSince(): number {
		let since = 0;
		for (const id of this.#olderFrom.keys()) since = Math.max(since, this.#oldestAt.get(id) ?? 0);
		for (const dialog of this.#snapshot.dialogs.values()) {
			if (!this.#readUpTo.has(dialog.conversation.id)) since = Math.max(since, dialog.last?.timestamp ?? 0);
		}
		return since;
	}

	#lists(): { requests: Request[]; tools: ToolSpan[]; reports: Report[]; completeSince: number } {
		const requests = this.#sortedRequests();
		const tools: ToolSpan[] = [];
		for (const tool of this.#tools.values()) tools.push(tool);
		for (const running of this.#liveTools.values()) tools.push(...running);
		tools.sort((a, b) => a.start - b.start);
		// As many as the requests kept: the oldest go
		if (this.#tools.size > MAX_REQUESTS * 2) for (const tool of tools.slice(0, this.#tools.size - MAX_REQUESTS * 2)) this.#tools.delete(tool.key);
		const reports = [...this.#reports.values()].sort((a, b) => a.at - b.at);
		return { requests, tools, reports, completeSince: this.#completeSince() };
	}

	/** A tool call's caller noted, and a tool result kept as the run it was */
	#addTools(conversationId: number, entry: Entry) {
		const message = (entry.model as JsonObject[] | undefined)?.[0];
		if (message === undefined) return;
		const at = message.timestamp as number | undefined;
		if (at !== undefined && at < (this.#oldestAt.get(conversationId) ?? Number.POSITIVE_INFINITY)) this.#oldestAt.set(conversationId, at);
		if (entry.kind === "pi.assistant") {
			const at = message.timestamp as number | undefined;
			const duration = message.durationMs as number | undefined;
			for (const part of (message.content as JsonObject[] | undefined) ?? []) {
				if (part.type !== "toolCall") continue;
				this.#callers.set(part.id as string, {
					key: `${conversationId}:${entry.id}`,
					at: at ?? 0,
					end: at === undefined || duration === undefined ? undefined : at + duration,
					preview: callPreview(part.arguments as JsonObject | undefined),
					command: commandOf(part.arguments as JsonObject | undefined),
				});
			}
		} else if (entry.kind === "pi.user") {
			const text = typeof message.content === "string" ? message.content : (((message.content as JsonObject[] | undefined) ?? []).find((part) => part.type === "text")?.text as string | undefined);
			const report = text?.match(/^<subagent [^>]*conversation="(\d+)"[^>]*status="(\w+)"/);
			if (report !== null && report !== undefined && message.timestamp !== undefined) {
				const key = `${conversationId}:${entry.id}`;
				this.#reports.set(key, { key, conversationId, from: Number(report[1]), at: message.timestamp as number, failed: report[2] === "failed" });
			}
		} else if (entry.kind === "pi.tool-result") {
			const key = `${conversationId}:${entry.id}`;
			if (this.#tools.has(key)) return;
			const end = message.timestamp as number | undefined;
			const duration = message.durationMs as number | undefined;
			if (end === undefined) return;
			const caller = this.#callers.get(message.toolCallId as string);
			const text = ((message.content as JsonObject[] | undefined) ?? [])
				.filter((part) => part.type === "text")
				.map((part) => part.text as string)
				.join("\n");
			const tail = text.slice(-400);
			const exit = tail.match(/exited with code (\d+)/);
			const cpuMs = (message.details as JsonObject | undefined)?.cpuMs;
			this.#tools.set(key, {
				key,
				conversationId,
				entryId: entry.id,
				name: (message.toolName as string) ?? "tool",
				start: end - (duration ?? 0),
				end,
				failed: message.isError === true,
				preview: caller?.preview ?? "",
				callerKey: caller?.key,
				...subagentTarget(message),
				...(caller?.command === undefined ? {} : { command: caller.command }),
				...(typeof cpuMs === "number" ? { cpuMs } : {}),
				...(exit === null ? {} : { exitCode: Number(exit[1]) }),
				outputChars: text.length,
				...(/was interrupted|tau server restarted|\baborted\b/i.test(tail) ? { interrupted: true } : {}),
			});
		}
	}

	/** The tools a working conversation runs now, from its `pi.live` */
	#updateLiveTools(conversationId: number, replica: ConversationReplica | undefined) {
		const slots = (((replica?.docs["pi.live"] as JsonObject | undefined)?.tools as JsonObject[] | undefined) ?? []).filter(
			(slot) => slot.status === "running" || slot.status === "sleeping" || slot.status === "waiting",
		);
		if (slots.length === 0) {
			this.#liveTools.delete(conversationId);
			return;
		}
		this.#liveTools.set(
			conversationId,
			slots.map((slot) => {
				const callId = slot.callId as string;
				const caller = this.#callers.get(callId);
				const seen = this.#toolSeen.get(callId) ?? this.#toolSeen.set(callId, Date.now()).get(callId)!;
				return { key: `live:${callId}`, conversationId, name: (slot.name as string) ?? "tool", start: caller?.end ?? seen, failed: false, preview: caller?.preview ?? "", callerKey: caller?.key };
			}),
		);
	}

	#sortedRequests(): Request[] {
		const all = [...this.#requests.values()].sort((a, b) => Number(b.running ?? 0) - Number(a.running ?? 0) || b.at - a.at);
		if (all.length > MAX_REQUESTS) for (const request of all.splice(MAX_REQUESTS)) this.#requests.delete(request.key);
		return all;
	}

	/** At start: the history of the conversations active lately, newest first. */
	async #readRecent(dialogs: Dialog[]) {
		const since = Date.now() - START_SPAN_MS;
		const recent = dialogs
			.filter((dialog) => (dialog.last?.timestamp ?? 0) >= since)
			.sort((a, b) => (b.last?.timestamp ?? 0) - (a.last?.timestamp ?? 0))
			.slice(0, START_CONVERSATIONS);
		await Promise.all(recent.map((dialog) => this.#readNew(dialog.conversation.id)));
		this.#started = true;
	}

	/**
	 * Older calls: a page further back of each conversation read so far whose history goes on, and the next
	 * conversations by recency not read yet.
	 */
	async loadOlder() {
		const client = this.#client;
		if (client === undefined || this.#snapshot.loadingOlder) return;
		this.#set({ loadingOlder: true });
		const unread = [...this.#snapshot.dialogs.values()]
			.filter((dialog) => !this.#readUpTo.has(dialog.conversation.id) && dialog.last !== undefined)
			.sort((a, b) => (b.last?.timestamp ?? 0) - (a.last?.timestamp ?? 0))
			.slice(0, START_CONVERSATIONS);
		const older = [...this.#olderFrom.entries()];
		await Promise.all([
			...unread.map((dialog) => this.#readNew(dialog.conversation.id)),
			...older.map(async ([conversationId, before]) => {
				try {
					const result = await client.request<HistoryResult>("conversation.history", { conversationId, before, limit: OLDER_LIMIT });
					for (const entry of result.entries) {
						this.#addTools(conversationId, entry);
						const request = requestOf(conversationId, entry);
						if (request !== undefined) this.#requests.set(request.key, request);
					}
					const first = result.entries[0]?.id;
					if (result.hasOlder && first !== undefined) this.#olderFrom.set(conversationId, first);
					else this.#olderFrom.delete(conversationId);
				} catch {
					this.#olderFrom.delete(conversationId);
				}
			}),
		]);
		// The requests that are no answers as far back as the answers now go
		const oldest = Math.min(...[...this.#requests.values()].filter((request) => request.kind === undefined).map((request) => request.at));
		if (Number.isFinite(oldest) && oldest < this.#backgroundOldest) await this.#readBackground({ since: oldest - 1, before: this.#backgroundOldest }, false);
		const hasOlder = this.#olderFrom.size > 0 || [...this.#snapshot.dialogs.values()].some((dialog) => !this.#readUpTo.has(dialog.conversation.id) && dialog.last !== undefined);
		this.#set({ ...this.#lists(), loadingOlder: false, hasOlder });
	}

	async #readNew(conversationId: number) {
		const client = this.#client;
		if (client === undefined) return;
		const after = this.#readUpTo.get(conversationId);
		this.#readUpTo.set(conversationId, after ?? 0);
		try {
			const result = await client.request<HistoryResult>("conversation.history", { conversationId, limit: HISTORY_LIMIT, ...(after ? { after } : {}) });
			for (const entry of result.entries) this.#addEntry(conversationId, entry, this.#started && after !== undefined);
			// The first read of it: where an older page would start
			const first = result.entries[0]?.id;
			if (!after && result.hasOlder && first !== undefined) this.#olderFrom.set(conversationId, first);
			this.#set({ ...this.#lists() });
		} catch {
			// A conversation that cannot be read is left out
		}
	}
}

export const observatory = new Observatory();

if (import.meta.env.DEV) (window as unknown as { observatory: Observatory }).observatory = observatory;
