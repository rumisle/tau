// Wire types of docs/protocol.md.
import type { JsonValue } from "@earendil-works/chord/json";
import type { ConversationRecord, EntryId } from "@earendil-works/pi-durable";

export const PROTOCOL_VERSION = 1;

export type Request = { id: number | string; method: string; params?: Record<string, unknown> };

/**
 * `internal` may pass on retry; every other code is final for the request. `too_large` and `unsupported` refuse
 * content the conversation's model cannot take; `withdrawn` refuses a submit whose request ID was withdrawn.
 */
export type ErrorCode =
	| "bad_request"
	| "not_found"
	| "busy"
	| "unauthorized"
	| "too_large"
	| "unsupported"
	| "withdrawn"
	/** A message names a file the server does not have (never uploaded, or swept a day after): upload it again. */
	| "file_missing"
	/** An edit or a version switch reaches before the context's summary, where it can't go in place: fork instead. */
	| "before_summary"
	| "internal";

export class ProtocolError extends Error {
	readonly code: ErrorCode;
	constructor(code: ErrorCode, message: string) {
		super(message);
		this.name = "ProtocolError";
		this.code = code;
	}
}

export type EntrySummary = {
	id: EntryId;
	kind: string;
	role?: string;
	text: string;
	timestamp?: number;
	/** An answer that did not come to its end: the model failed, or the run was stopped. */
	ended?: "failed" | "stopped";
};

export type Dialog = {
	conversation: ConversationRecord;
	title?: string;
	createdAt?: number;
	last?: EntrySummary;
	/** Effective model. */
	agent: { model?: { provider: string; modelId: string } };
	busy: boolean;
	/** The last entry the user has seen. */
	read?: EntryId;
	/** Assistant messages after `read`, up to 99. */
	unreadCount: number;
	markedUnread?: true;
	archived?: true;
	/** Hidden by the user, on every device: out of the chat lists and search. */
	hidden?: true;
	/** Pinned to the top of its list; higher first. */
	pinned?: number;
	/** Memory is on in this chat (docs/memory.md), fixed when it was created. */
	memory?: true;
	/** Timers of this chat that can still fire (docs/timers.md): its menu offers them. */
	timers?: number;
	/** A fork's: what the history it started with cost. */
	spentBefore?: number;
	/**
	 * Its prompt cache (src/cache.ts): while the entry is in the cache of the conversation's model, it expires `ttl` ms
	 * after `at`; `warming` while refreshes keep it, as long as its run works or, between runs, until `until`; the
	 * refresh counters are the conversation's life.
	 */
	cache?: { ttl?: number; at?: number; warming?: true; until?: number; warms?: number; cost?: number; saved?: number; failures?: number };
};

export type AgentPatch = {
	model?: { provider: string; modelId: string } | null;
	thinkingLevel?: string | null;
	instructions?: string | null;
};

// Param readers: throw bad_request on malformed input.

export function int(params: Record<string, unknown>, key: string): number;
export function int(params: Record<string, unknown>, key: string, optional: true): number | undefined;
export function int(params: Record<string, unknown>, key: string, optional?: true): number | undefined {
	const value = params[key];
	if (value === undefined && optional) return undefined;
	if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) {
		throw new ProtocolError("bad_request", `${key} must be a non-negative integer`);
	}
	return value;
}

/** A client's `tzOffset`: its minutes east of UTC, fewer than none west of it; none given, UTC. */
export function minutesEast(params: Record<string, unknown>): number {
	const value = params.tzOffset ?? 0;
	if (typeof value !== "number" || !Number.isInteger(value) || Math.abs(value) > 24 * 60) {
		throw new ProtocolError("bad_request", "tzOffset must be minutes east of UTC, within a day");
	}
	return value;
}

export function str(params: Record<string, unknown>, key: string): string;
export function str(params: Record<string, unknown>, key: string, optional: true): string | undefined;
export function str(params: Record<string, unknown>, key: string, optional?: true): string | undefined {
	const value = params[key];
	if (value === undefined && optional) return undefined;
	if (typeof value !== "string") throw new ProtocolError("bad_request", `${key} must be a string`);
	return value;
}

export function obj(params: Record<string, unknown>, key: string): Record<string, unknown> | undefined {
	const value = params[key];
	if (value === undefined) return undefined;
	if (typeof value !== "object" || value === null || Array.isArray(value)) {
		throw new ProtocolError("bad_request", `${key} must be an object`);
	}
	return value as Record<string, unknown>;
}

export function limit(params: Record<string, unknown>, fallback = 50): number {
	return Math.max(1, Math.min(500, int(params, "limit", true) ?? fallback));
}

export type Json = JsonValue;
