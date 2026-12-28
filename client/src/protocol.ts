// The wire types a client reads (docs/protocol.md). The server's own, with its request validation, are in
// server/src/protocol.ts.

export type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
export type JsonObject = { [key: string]: Json };

export type EntryId = number;

/** An immutable record of a conversation; `kind` names its shape (`pi.user`, `pi.assistant`, `pi.tool-result`, ...). */
export type Entry = { id: EntryId; kind: string; conversationId: number; head?: number; [key: string]: unknown };

export type Op =
	| ["r", Json]
	| ["s", (string | number)[], Json]
	| ["d", (string | number)[]]
	| ["a", (string | number)[], string]
	| ["t", (string | number)[], number]
	| ["p", (string | number)[], number, number, Json[]]
	| ["m", (string | number)[], number[]];

/** A frame the server sends without a request: `conv.commit`, `dialog`, `submission`. */
export type Push = { event: string; [key: string]: unknown };

export type EntrySummary = {
	id: EntryId;
	kind: string;
	role?: string;
	text: string;
	timestamp?: number;
	/** An answer that did not come to its end: the model failed, or the run was stopped. */
	ended?: "failed" | "stopped";
};

export type ConversationRecord = {
	id: number;
	parent?: { conversationId: number; at: EntryId };
	owner?: { conversationId: number; taskId: number };
};

export type Dialog = {
	conversation: ConversationRecord;
	title?: string;
	createdAt?: number;
	/** A channel (docs/channels.md), by name: it runs no model. */
	channel?: string;
	/** A channel's members, by conversation ID, in the order they joined. */
	members?: number[];
	last?: EntrySummary;
	agent: { model?: { provider: string; modelId: string } };
	busy: boolean;
	read?: EntryId;
	unreadCount: number;
	markedUnread?: true;
	archived?: true;
	hidden?: true;
	pinned?: number;
	/** Memory is on in this chat (docs/memory.md), fixed when it was created. */
	memory?: true;
	/** Timers of this chat that can still fire (docs/timers.md): its menu offers them. */
	timers?: number;
	cache?: JsonObject;
};

export type SubscribeResult = {
	conversation: ConversationRecord;
	docs: JsonObject;
	entries: Entry[];
	head?: EntryId;
	hasOlder: boolean;
	gap?: { after: EntryId; before: EntryId };
	submissions: JsonObject[];
};

export type HistoryResult = { entries: Entry[]; hasOlder: boolean };

export type DialogsResult = { dialogs: Dialog[]; version: string; full: boolean };
