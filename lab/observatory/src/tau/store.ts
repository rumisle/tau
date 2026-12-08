// The observatory's view of one tau server, read only: the chat list (dialogs.subscribe), the live state of the
// conversations that work (conversation.subscribe while busy), and the model calls of the recently active ones
// (conversation.history, then what each dialog event says is new). Nothing here writes: the connection refuses every
// method but the reading ones, so no change to this page can touch a chat.
import { TauClient } from "tau-client/connection.ts";
import type { Dialog, DialogsResult, Entry, HistoryResult, JsonObject } from "tau-client/protocol.ts";
import { ConversationReplica } from "tau-client/replica.ts";

const READ_METHODS = new Set(["hello", "dialogs.subscribe", "conversation.subscribe", "conversation.unsubscribe", "conversation.history", "usage.report", "models.list"]);

/** How many recently active conversations' history is read at start, and how far back. */
const START_CONVERSATIONS = 30;
const START_SPAN_MS = 24 * 3600_000;
const HISTORY_LIMIT = 60;
const MAX_REQUESTS = 2000;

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
};

/** What a working conversation is doing, from its `pi.live`. */
export type Doing = { conversationId: number; text: string; since?: number; tools: string[]; retry?: string };

export type Status = "connecting" | "open" | "closed" | "unconfigured";

export type Snapshot = {
	status: Status;
	error?: string;
	server?: string;
	dialogs: Map<number, Dialog>;
	doing: Map<number, Doing>;
	requests: Request[];
};

type Config = { server: string; token: string };

/** The server and token: from the page's hash (`#server=…&token=…`), kept in localStorage for the next visit. */
export function readConfig(): Config | undefined {
	const hash = new URLSearchParams(location.hash.slice(1));
	const server = hash.get("server") ?? localStorage.getItem("tau.server") ?? undefined;
	const token = hash.get("token") ?? localStorage.getItem("tau.token") ?? undefined;
	if (hash.has("token")) history.replaceState(null, "", location.pathname + location.search);
	if (!server || !token) return undefined;
	localStorage.setItem("tau.server", server);
	localStorage.setItem("tau.token", token);
	return { server, token };
}

export function saveConfig(config: Config) {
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

/** What `pi.live` says a conversation is doing; undefined while idle. */
function doingOf(conversationId: number, replica: ConversationReplica): Doing | undefined {
	const live = replica.docs["pi.live"] as JsonObject | undefined;
	const run = live?.run as JsonObject | undefined;
	if (run === undefined) return undefined;
	const first = run.first === undefined ? undefined : replica.entries.get(run.first as number);
	const since = ((first?.model as JsonObject[] | undefined)?.[0]?.timestamp as number | undefined) ?? undefined;
	const tools = ((live!.tools as JsonObject[] | undefined) ?? []).filter((slot) => slot.status === "running" || slot.status === "sleeping" || slot.status === "waiting").map((slot) => slot.name as string);
	const generation = live!.generation as JsonObject | undefined;
	const retry = (generation?.retry as JsonObject | undefined)?.error as string | undefined;
	let text = "working";
	if (tools.length > 0) text = `running ${[...new Set(tools)].join(", ")}`;
	else if (retry !== undefined) text = "retrying";
	else if (generation !== undefined) text = generation.message === undefined ? "waiting for the first token" : "answering";
	else if (run.afterRun !== undefined) text = "finishing";
	return { conversationId, text, since, tools, retry };
}

export class Observatory {
	#snapshot: Snapshot = { status: "unconfigured", dialogs: new Map(), doing: new Map(), requests: [] };
	readonly #listeners = new Set<() => void>();
	#client: TauClient | undefined;
	readonly #replicas = new Map<number, ConversationReplica>();
	/** The newest entry each conversation's requests were read up to. */
	readonly #readUpTo = new Map<number, number>();
	readonly #requests = new Map<string, Request>();
	#config: Config | undefined;
	#retry: ReturnType<typeof setTimeout> | undefined;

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
			client.on((push) => {
				if (push.event === "dialog") this.#onDialog(push.dialog as Dialog);
			});
			const result = await client.request<DialogsResult>("dialogs.subscribe", {});
			const dialogs = new Map(result.dialogs.map((dialog) => [dialog.conversation.id, dialog]));
			this.#set({ status: "open", dialogs });
			for (const dialog of dialogs.values()) this.#watch(dialog);
			void this.#readRecent([...dialogs.values()]);
			void client.closed.then(() => this.#onClose());
		} catch (error) {
			this.#set({ status: "closed", error: String((error as Error).message ?? error) });
			this.#retry = setTimeout(() => void this.#connect(), 3000);
		}
	}

	#onClose() {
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
		const now = replica === undefined ? undefined : doingOf(id, replica);
		if (now === undefined) doing.delete(id);
		else doing.set(id, now);
		// The call being answered now, as a request without usage yet
		const runningKey = `${id}:running`;
		if (now !== undefined && (now.text === "answering" || now.text === "waiting for the first token" || now.text === "retrying")) {
			const dialog = this.#snapshot.dialogs.get(id);
			const model = dialog?.agent.model;
			this.#requests.set(runningKey, { key: runningKey, conversationId: id, at: this.#requests.get(runningKey)?.at ?? Date.now(), model: model?.modelId, running: true, ...(now.retry === undefined ? {} : { error: now.retry }) });
		} else {
			this.#requests.delete(runningKey);
		}
		// New answers it streamed to completion come as entries of the replica too
		if (replica !== undefined) for (const entry of replica.entries.values()) this.#addEntry(id, entry);
		this.#set({ doing, requests: this.#sortedRequests() });
	}

	#addEntry(conversationId: number, entry: Entry) {
		const request = requestOf(conversationId, entry);
		if (request !== undefined && !this.#requests.has(request.key)) this.#requests.set(request.key, request);
		this.#readUpTo.set(conversationId, Math.max(this.#readUpTo.get(conversationId) ?? 0, entry.id));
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
	}

	async #readNew(conversationId: number) {
		const client = this.#client;
		if (client === undefined) return;
		const after = this.#readUpTo.get(conversationId);
		this.#readUpTo.set(conversationId, after ?? 0);
		try {
			const result = await client.request<HistoryResult>("conversation.history", { conversationId, limit: HISTORY_LIMIT, ...(after ? { after } : {}) });
			for (const entry of result.entries) this.#addEntry(conversationId, entry);
			this.#set({ requests: this.#sortedRequests() });
		} catch {
			// A conversation that cannot be read is left out
		}
	}
}

export const observatory = new Observatory();
