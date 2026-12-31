// What the server half of an extension imports as "tau/server".
import type { Context } from "@earendil-works/chord/context";
import { type ConversationId, defineTool, type EntryId, type Extension, type Harness, type ToolExecutionApi, type ToolRegistration, type Tx } from "@earendil-works/pi-durable";
import type { Static } from "@earendil-works/pi-schema";
import { type Key, type Method, type Slot, slot, type Value } from "../../../desktop/core/contract.ts";

export * from "./chats.ts";
export { arr, bool, int, lit, map, nul, num, obj, opt, str, union, unknown } from "@earendil-works/pi-schema";

/** Runs when it is turned on, and does not wait for anything. What it adds goes when it is turned off. */
export type Start = (tau: Tau) => void;
export interface Tau {
	/** Puts one more thing into a slot. */
	add<T>(to: Slot<T>, thing: NoInfer<T>): void;
	/** Gives others a value of this extension's to read, such as its desktop half. They are told when what it keeps changes. */
	provide<T, K = void>(what: Value<T, K>, get: (...key: Key<K>) => T | undefined): void;
	/** Answers what its desktop half asks with `call`. */
	handle<A, R>(what: Method<A, R>, answer: (args: A) => R | Promise<R>): void;
	/** Data that lasts, as JSON. `initial` until it is changed. Data of another shape takes another name. */
	keep<T>(name: string, initial: T): Kept<T>;
	/** Runs when it is turned off, another version has taken its place, or the server stops. `off`: only in the first case. */
	cleanup(f: (off: boolean) => void): void;
	/** Once all extensions have started and the chats go on where they were. Before that, nothing may be sent to one. */
	readonly ready: Promise<void>;
	/** Durable's, with all chats and documents. */
	readonly harness: Harness;
}
export interface Kept<T> {
	(): T;
	/** Changes `now`, or returns what is to be in its place. Resolves once it is stored. */
	change(f: (now: T) => T | void): Promise<void>;
}
export const extension = (start: Start): Start => start;

/** What the agent can do, in every chat. */
export const tools: Slot<ToolRegistration> = slot("agent.tools");
/** Tools, prompts, hooks and tasks as durable has them (`tau/durable`), under the name by which chats choose them. */
export const durableExtensions: Slot<Extension> = slot("agent.extensions");
/** What a fork takes along from the chat it is of, besides the messages up to `at`. Reads first, as the fork is made in one
 * commit, and returns what is to be done in it. */
export const forked: Slot<(source: ConversationId, before: EntryId, context: Context) => Promise<(tx: Tx, fork: ConversationId) => Promise<void>>> = slot("chats.forked");
/** The chats that a chat started, by name: for history_read and history_search. */
export const subagentsOf: Slot<(chat: ConversationId, context: Context) => Promise<{ name: string; chat: ConversationId }[]>> = slot("chats.subagents");
export const tool = <P extends object>(it: {
	name: string;
	/** For the agent: what it does, and when to use it. */
	about: string;
	takes: P;
	/** What it returns is what the agent reads. What it throws, too. */
	run: (args: Static<P>, api: ToolExecutionApi, context: Context) => string | Promise<string>;
}): ToolRegistration =>
	defineTool({
		name: it.name,
		description: it.about,
		parameters: it.takes,
		execute: async (args, api, context) => ({ output: [{ type: "text", text: await it.run(args as Static<P>, api, context) }] }),
	}) as ToolRegistration;
