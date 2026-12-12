// Dreaming (docs/memory.md): once a day, a hidden chat that reads every chat with something new since the last dream and
// tidies the memory store with the same tool and policy. What a dream reviewed counts once it ends well.
import { BACKGROUND_CONTEXT, type Context } from "@earendil-works/chord/context";
import type { ModelThinkingLevel } from "@earendil-works/pi-ai";
import { type ConversationId, type ConversationRecord, type Cursor, type EntryId, type Extension, type Harness, type ModelRef, type Storage } from "@earendil-works/pi-durable";
import { DREAM_INSTRUCTIONS } from "./policy.ts";
import type { MemoryStore } from "./store.ts";

export const DREAM_EVERY_MS = 24 * 60 * 60 * 1000;

/** Which chats dreams read: those with memory on, or every chat of the user's. */
export type DreamScope = "memory" | "all";

export type DreamHost = {
	readonly store: MemoryStore;
	harness(): Harness;
	storage(): Storage;
	enabled(): boolean;
	scope(): DreamScope;
	/** Whether a chat is one dreams read under the scope: the user's own (no subagent, channel or hidden chat). */
	readable(record: ConversationRecord, scope: DreamScope, context: Context): Promise<boolean>;
	/** The model and thinking level a dream runs on. */
	model(): { model: ModelRef; thinkingLevel: ModelThinkingLevel };
	/** The extensions a dream selects: tau's own, history and memory. */
	extensions(): Extension[];
	/** A tau link to a chat, or to an entry of it. */
	link(conversation: number, entry?: number): string;
	/** Marks the new chat hidden and titles it, in its creating commit. */
	init: NonNullable<Parameters<Harness["createConversation"]>[0]["init"]>;
};

export class DreamError extends Error {}

type Work = { conversation: number; from: number; to: number };

export class Dreamer {
	readonly #host: DreamHost;
	readonly #now: () => number;
	#timer: ReturnType<typeof setTimeout> | undefined;
	#closed = false;
	#starting: Promise<unknown> | undefined;

	constructor(host: DreamHost, now: () => number = Date.now) {
		this.#host = host;
		this.#now = now;
	}

	/** Follows a dream a previous run left going, and plans the next. */
	start(): void {
		const last = this.#host.store.dreams()[0];
		if (last !== undefined && last.ended === undefined) void this.#follow(last.conversation as ConversationId, last.covers);
		else this.plan();
	}

	close(): void {
		this.#closed = true;
		if (this.#timer !== undefined) clearTimeout(this.#timer);
	}

	/** Plans the next dream: a day after the last one started, or now when there was none; again when memory is turned on. */
	plan(): void {
		if (this.#closed) return;
		if (this.#timer !== undefined) clearTimeout(this.#timer);
		const last = this.#host.store.dreams()[0];
		const at = last === undefined ? this.#now() : last.started + DREAM_EVERY_MS;
		// setTimeout holds at most about 24.8 days; a later time is planned again when that fires.
		this.#timer = setTimeout(() => void this.#due(), Math.min(Math.max(0, at - this.#now()), 2 ** 31 - 1));
		this.#timer.unref();
	}

	async #due(): Promise<void> {
		const last = this.#host.store.dreams()[0];
		if (last !== undefined && this.#now() < last.started + DREAM_EVERY_MS) return this.plan();
		try {
			if (this.#host.enabled()) {
				const work = await this.#work(BACKGROUND_CONTEXT);
				if (work.length > 0) {
					await this.#begin(work, BACKGROUND_CONTEXT);
					return;
				}
			}
		} catch (error) {
			console.error("[tau] memory dream not started:", error);
		}
		// Nothing to do (or memory off): look again in a day.
		if (this.#closed) return;
		this.#timer = setTimeout(() => void this.#due(), DREAM_EVERY_MS);
		this.#timer.unref();
	}

	/** A dream now, from Settings; refused while memory is off, one runs, or nothing is new. */
	async now(context: Context = BACKGROUND_CONTEXT): Promise<ConversationId> {
		if (!this.#host.enabled()) throw new DreamError("Memory is off");
		const work = await this.#work(context);
		if (work.length === 0) throw new DreamError("No chat has anything new to review");
		return this.#begin(work, context);
	}

	/** Every chat the scope reads with entries past what dreams reviewed: from the first such entry to the newest. */
	async #work(context: Context): Promise<Work[]> {
		const storage = this.#host.storage();
		const scope = this.#host.scope();
		const work: Work[] = [];
		let cursor: Cursor | undefined;
		do {
			const page = await storage.scanConversations({}, 200, cursor, context);
			for (const record of page.items) {
				if (this.#host.store.isDream(record.id)) continue;
				if (!(await this.#host.readable(record, scope, context))) continue;
				const reviewed = this.#host.store.reviewed(record.id);
				const first = (await storage.scanEntries({ conversationId: record.id, minEntryId: (reviewed + 1) as EntryId, order: "ascending" }, 1, undefined, context)).items[0];
				if (first === undefined) continue;
				const last = (await storage.scanEntries({ conversationId: record.id }, 1, undefined, context)).items[0]!;
				work.push({ conversation: record.id, from: first.id, to: last.id });
			}
			cursor = page.next;
		} while (cursor !== undefined);
		return work;
	}

	async #begin(work: Work[], context: Context): Promise<ConversationId> {
		// One at a time: the day's dream and one from Settings may come together.
		while (this.#starting !== undefined) await this.#starting.catch(() => undefined);
		const running = this.#host.store.dreams()[0];
		if (running !== undefined && running.ended === undefined) throw new DreamError("A memory review is running");
		const started = (async () => {
			const { model, thinkingLevel } = this.#host.model();
			const conversation = await this.#host.harness().createConversation(
				{
					ownership: { kind: "ownerless" },
					agent: { model, ...(thinkingLevel === "off" ? {} : { thinkingLevel }), extensions: this.#host.extensions(), instructions: DREAM_INSTRUCTIONS },
					init: this.#host.init,
				},
				context,
			);
			const covers = Object.fromEntries(work.map((each) => [String(each.conversation), each.to]));
			this.#host.store.addDream({ conversation: conversation.id, started: this.#now(), covers });
			const lines = work.map((each) => `- ${this.#host.link(each.conversation, each.from)} (entries ${each.from} to ${each.to})`);
			await conversation.submit({ type: "input", content: `Chats to review, each from the entry linked:\n${lines.join("\n")}`, requestId: `memory-dream:${conversation.id}` }, context);
			void this.#follow(conversation.id, covers);
			return conversation.id;
		})();
		this.#starting = started;
		try {
			return await started;
		} finally {
			this.#starting = undefined;
		}
	}

	/** Until the dream is idle; what it reviewed counts when its last answer did not fail. Then the next is planned. */
	async #follow(id: ConversationId, covers: Record<string, number>): Promise<void> {
		try {
			const conversation = await this.#host.harness().conversation(id, BACKGROUND_CONTEXT);
			if (conversation !== undefined) await conversation.waitForIdle(BACKGROUND_CONTEXT);
			if (this.#closed) return;
			const ok = conversation !== undefined && (await this.#endedWell(id));
			this.#host.store.endDream(id, ok);
			if (ok) this.#host.store.cover(covers);
		} catch (error) {
			if (!this.#closed) console.error(`[tau] memory dream ${id} not followed:`, error);
		}
		this.plan();
	}

	async #endedWell(id: ConversationId): Promise<boolean> {
		const page = await this.#host.storage().scanEntries({ conversationId: id }, 20, undefined, BACKGROUND_CONTEXT);
		for (const entry of page.items) {
			const message = entry.model?.[0] as { role?: string; stopReason?: string } | undefined;
			if (message?.role !== "assistant") continue;
			return message.stopReason !== "error" && message.stopReason !== "aborted";
		}
		return false;
	}
}
