// Dreaming (docs/memory.md): every day at 5:12 in the server's time zone (or when the server comes up past a 5:12 that
// had none), a hidden chat that reads what the user's chats said since the last dream that ended well and tidies the
// memory store with the same tool and policy. Which chats its history_search finds is the dream scope.
import { BACKGROUND_CONTEXT, type Context } from "@earendil-works/chord/context";
import type { ModelThinkingLevel } from "@earendil-works/pi-ai";
import type { ConversationId, ConversationRecord, Cursor, Extension, Harness, ModelRef, Storage } from "@earendil-works/pi-durable";
import { formatTime } from "../time.ts";
import { DREAM_INSTRUCTIONS } from "./policy.ts";
import type { MemoryStore } from "./store.ts";

/** When dreams start each day, in the server's time zone. */
export const DREAM_AT = { hour: 5, minute: 12 };

/** Which chats dreams find: those with memory on, or every chat. */
export type DreamScope = "memory" | "all";

export type DreamHost = {
	readonly store: MemoryStore;
	harness(): Harness;
	storage(): Storage;
	enabled(): boolean;
	/** When memory was last turned on. */
	enabledSince(): number | undefined;
	scope(): DreamScope;
	/** Whether a chat has memory on (its switch). */
	hasMemory(record: ConversationRecord, context: Context): Promise<boolean>;
	timeZone(): string;
	/** The model and thinking level a dream runs on. */
	model(): { model: ModelRef; thinkingLevel: ModelThinkingLevel };
	/** The extensions a dream selects: tau's own, history and memory. */
	extensions(): Extension[];
	/** Marks the new chat hidden and titles it, in its creating commit. */
	init: NonNullable<Parameters<Harness["createConversation"]>[0]["init"]>;
};

export class DreamError extends Error {}

type Parts = { year: number; month: number; day: number; hour: number; minute: number; second: number };

function parts(time: number, zone: string): Parts {
	const format = new Intl.DateTimeFormat("en-US", { timeZone: zone, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", second: "numeric" });
	const value = Object.fromEntries(format.formatToParts(time).map((part) => [part.type, Number(part.value)]));
	return { year: value.year!, month: value.month!, day: value.day!, hour: value.hour!, minute: value.minute!, second: value.second! };
}

/** The instant the zone's clock shows this date and time (the later one, in a repeated hour). */
function instant(year: number, month: number, day: number, hour: number, minute: number, zone: string): number {
	const wall = Date.UTC(year, month - 1, day, hour, minute);
	const offset = (time: number) => {
		const p = parts(time, zone);
		return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - Math.floor(time / 1000) * 1000;
	};
	const first = wall - offset(wall);
	return wall - offset(first);
}

/** The latest 5:12 at or before `now` in `zone`, and the one after it. */
export function dreamTimes(now: number, zone: string): { last: number; next: number } {
	const today = parts(now, zone);
	const at = (dayOffset: number) => {
		const date = new Date(Date.UTC(today.year, today.month - 1, today.day + dayOffset));
		return instant(date.getUTCFullYear(), date.getUTCMonth() + 1, date.getUTCDate(), DREAM_AT.hour, DREAM_AT.minute, zone);
	};
	const todays = at(0);
	return todays <= now ? { last: todays, next: at(1) } : { last: at(-1), next: todays };
}

export class Dreamer {
	readonly #host: DreamHost;
	readonly #now: () => number;
	#timer: ReturnType<typeof setTimeout> | undefined;
	#closed = false;
	#starting: Promise<unknown> | undefined;
	/** What each dream's history_search leaves out: chats out of its scope, worked out when it starts (or first asked). */
	readonly #outOfScope = new Map<number, Promise<ReadonlySet<number>>>();

	constructor(host: DreamHost, now: () => number = Date.now) {
		this.#host = host;
		this.#now = now;
	}

	/** Follows a dream a previous run left going; dreams now if a 5:12 passed without one; plans the next. */
	start(): void {
		const last = this.#host.store.dreams()[0];
		if (last !== undefined && last.ended === undefined) void this.#follow(last.conversation as ConversationId);
		else void this.#due();
	}

	close(): void {
		this.#closed = true;
		if (this.#timer !== undefined) clearTimeout(this.#timer);
	}

	/** Plans the next dream at the next 5:12. */
	plan(): void {
		if (this.#closed) return;
		if (this.#timer !== undefined) clearTimeout(this.#timer);
		const { next } = dreamTimes(this.#now(), this.#host.timeZone());
		// A timer holds at most about 24.8 days; this is never more than a day.
		this.#timer = setTimeout(() => void this.#due(), Math.max(0, next - this.#now()) + 1000);
		this.#timer.unref();
	}

	/**
	 * A dream when a 5:12 passed while memory was on and none started since (the server was down then, or this is that
	 * 5:12); then the next is planned, by the dream's end when one runs.
	 */
	async #due(): Promise<void> {
		const { last } = dreamTimes(this.#now(), this.#host.timeZone());
		const latest = this.#host.store.dreams()[0];
		const since = this.#host.enabledSince();
		const missed = this.#host.enabled() && since !== undefined && since <= last && (latest === undefined || (latest.ended !== undefined && latest.started < last));
		if (missed) {
			try {
				await this.#begin(BACKGROUND_CONTEXT);
				return;
			} catch (error) {
				console.error("[tau] memory dream not started:", error);
			}
		}
		this.plan();
	}

	/** A dream now, from Settings; refused while memory is off or one runs. */
	async now(context: Context = BACKGROUND_CONTEXT): Promise<ConversationId> {
		if (!this.#host.enabled()) throw new DreamError("Memory is off");
		return this.#begin(context);
	}

	/** Chats a dream's history_search leaves out; undefined for a chat that is no dream. */
	async outOfScope(conversation: number, context: Context): Promise<ReadonlySet<number> | undefined> {
		if (!this.#host.store.isDream(conversation)) return undefined;
		let found = this.#outOfScope.get(conversation);
		if (found === undefined) {
			found = this.#scan(context);
			this.#outOfScope.set(conversation, found);
		}
		return found;
	}

	/** Under the scope "memory", every chat without memory; under "all", none. */
	async #scan(context: Context): Promise<ReadonlySet<number>> {
		const out = new Set<number>();
		if (this.#host.scope() === "all") return out;
		const storage = this.#host.storage();
		let cursor: Cursor | undefined;
		do {
			const page = await storage.scanConversations({}, 500, cursor, context);
			for (const record of page.items) if (!(await this.#host.hasMemory(record, context))) out.add(record.id);
			cursor = page.next;
		} while (cursor !== undefined);
		return out;
	}

	async #begin(context: Context): Promise<ConversationId> {
		// One at a time: the day's dream and one from Settings may come together.
		while (this.#starting !== undefined) await this.#starting.catch(() => undefined);
		const running = this.#host.store.dreams()[0];
		if (running !== undefined && running.ended === undefined) throw new DreamError("A memory review is running");
		const started = (async () => {
			const { model, thinkingLevel } = this.#host.model();
			const since = this.#host.store.lastGoodDream();
			const conversation = await this.#host.harness().createConversation(
				{
					ownership: { kind: "ownerless" },
					agent: { model, ...(thinkingLevel === "off" ? {} : { thinkingLevel }), extensions: this.#host.extensions(), instructions: DREAM_INSTRUCTIONS },
					init: this.#host.init,
				},
				context,
			);
			this.#host.store.addDream(conversation.id, this.#now());
			this.#outOfScope.set(conversation.id, this.#scan(context));
			const content = since === undefined ? "There was no review before this one." : `The last review was at ${formatTime(since, this.#host.timeZone())}.`;
			await conversation.submit({ type: "input", content, requestId: `memory-dream:${conversation.id}` }, context);
			void this.#follow(conversation.id);
			return conversation.id;
		})();
		this.#starting = started;
		try {
			return await started;
		} finally {
			this.#starting = undefined;
		}
	}

	/** Until the dream is idle; it counts as a review when its last answer did not fail. Then the next is planned. */
	async #follow(id: ConversationId): Promise<void> {
		try {
			const conversation = await this.#host.harness().conversation(id, BACKGROUND_CONTEXT);
			if (conversation !== undefined) await conversation.waitForIdle(BACKGROUND_CONTEXT);
			if (this.#closed) return;
			this.#host.store.endDream(id, conversation !== undefined && (await this.#endedWell(id)));
			this.#outOfScope.delete(id);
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
