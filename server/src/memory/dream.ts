// Dreaming (docs/memory.md): a hidden chat, now and then, that reads the chats with memory that moved since the last
// dream and tidies the memory store with the same tool and policy. What a dream covered counts once it ends well.
import { BACKGROUND_CONTEXT, type Context } from "@earendil-works/chord/context";
import type { ModelThinkingLevel } from "@earendil-works/pi-ai";
import type { ConversationId, EntryId, Extension, Harness, ModelRef, Storage } from "@earendil-works/pi-durable";
import { DREAM_INSTRUCTIONS } from "./policy.ts";
import type { MemoryStore } from "./store.ts";

export const DREAM_EVERY_MS = 24 * 60 * 60 * 1000;
const CHECK_EVERY_MS = 60 * 60 * 1000;

export type DreamHost = {
	readonly store: MemoryStore;
	harness(): Harness;
	storage(): Storage;
	enabled(): boolean;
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

export class Dreamer {
	readonly #host: DreamHost;
	readonly #now: () => number;
	#timer: ReturnType<typeof setInterval> | undefined;
	#closed = false;
	#starting: Promise<unknown> | undefined;

	constructor(host: DreamHost, now: () => number = Date.now) {
		this.#host = host;
		this.#now = now;
	}

	/** Watches dreams a previous run left going, and looks for one to start every hour. */
	start(): void {
		for (const dream of this.#host.store.dreams()) if (dream.ended === undefined) void this.#watch(dream.conversation as ConversationId, dream.covers);
		this.#timer = setInterval(() => void this.maybe().catch((error) => console.error("[tau] memory dream not started:", error)), CHECK_EVERY_MS);
		this.#timer.unref();
	}

	close(): void {
		this.#closed = true;
		if (this.#timer !== undefined) clearInterval(this.#timer);
	}

	/** Starts a dream when memory is on, none ran in the last day, none runs, and a chat has something new. */
	async maybe(context: Context = BACKGROUND_CONTEXT): Promise<ConversationId | undefined> {
		if (!this.#host.enabled()) return undefined;
		const last = this.#host.store.dreams()[0];
		if (last !== undefined && (last.ended === undefined || this.#now() - last.started < DREAM_EVERY_MS)) return undefined;
		const work = await this.#material(context);
		if (work.length === 0) return undefined;
		return this.#begin(work, context);
	}

	/** Starts a dream now (Settings' "now"); refused while memory is off, one runs, or nothing is new. */
	async now(context: Context = BACKGROUND_CONTEXT): Promise<ConversationId> {
		if (!this.#host.enabled()) throw new DreamError("Memory is off");
		const work = await this.#material(context);
		if (work.length === 0) throw new DreamError("No chat with memory has anything new to review");
		return this.#begin(work, context);
	}

	/** Every material chat counts as covered up to now: what they did while memory was off is not material. */
	async coverAll(context: Context = BACKGROUND_CONTEXT): Promise<void> {
		const covers: Record<string, number> = {};
		for (const { conversation } of this.#host.store.material()) {
			const latest = await this.#latest(conversation as ConversationId, context);
			if (latest !== undefined) covers[conversation] = latest;
		}
		this.#host.store.cover(covers);
	}

	async #latest(conversation: ConversationId, context: Context): Promise<number | undefined> {
		return (await this.#host.storage().scanEntries({ conversationId: conversation }, 1, undefined, context)).items[0]?.id;
	}

	/** Material chats with entries past what dreams covered: from the first such entry to the newest. */
	async #material(context: Context): Promise<{ conversation: number; from: number; to: number }[]> {
		const work: { conversation: number; from: number; to: number }[] = [];
		for (const { conversation, covered } of this.#host.store.material()) {
			const page = await this.#host.storage().scanEntries({ conversationId: conversation as ConversationId, minEntryId: (covered + 1) as EntryId, order: "ascending" }, 1, undefined, context);
			const from = page.items[0]?.id;
			if (from === undefined) continue;
			const to = (await this.#latest(conversation as ConversationId, context))!;
			work.push({ conversation, from, to });
		}
		return work;
	}

	async #begin(work: { conversation: number; from: number; to: number }[], context: Context): Promise<ConversationId> {
		// One at a time: the timer and a request from Settings may come together.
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
			void this.#watch(conversation.id, covers);
			return conversation.id;
		})();
		this.#starting = started;
		try {
			return await started;
		} finally {
			this.#starting = undefined;
		}
	}

	/** Until the dream is idle; what it covered counts when its last answer did not fail. */
	async #watch(id: ConversationId, covers: Record<string, number>): Promise<void> {
		try {
			const conversation = await this.#host.harness().conversation(id, BACKGROUND_CONTEXT);
			if (conversation === undefined) {
				this.#host.store.endDream(id, false);
				return;
			}
			await conversation.waitForIdle(BACKGROUND_CONTEXT);
			if (this.#closed) return;
			const ok = await this.#endedWell(id);
			this.#host.store.endDream(id, ok);
			if (ok) this.#host.store.cover(covers);
		} catch (error) {
			if (!this.#closed) console.error(`[tau] memory dream ${id} not followed:`, error);
		}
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
