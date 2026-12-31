// What an extension that makes chats, or writes to them, needs to know of the server's own about them.
import type { ConversationId, EntryId, Extension, Tx } from "@earendil-works/pi-durable";
import { AgentDoc } from "@earendil-works/pi-durable";
import { MetaDoc, ServerDoc } from "../host.ts";
import { MemorySelection, selectsMemory } from "../memory/extension.ts";
import { TimersSelection } from "../timers.ts";
import { hiddenIn, VersionsDoc } from "../versions.ts";

export { SUBAGENT_REPORT_KIND } from "../reports.ts";
export { isNested, modelCallId, SubagentEntry } from "../shown.ts";
export { formatDuration } from "../time.ts";

/** A chat's link, as the app copies one (docs/links.md): the server by the start of its ID. */
export const linkOf = async (tx: Tx, chat: ConversationId): Promise<string> => `tau://${(await tx.doc(ServerDoc)).id.slice(0, 8).toLowerCase()}/${chat}`;
export const titleOf = async (tx: Tx, chat: ConversationId): Promise<string | undefined> => (await tx.doc(MetaDoc, chat)).title;
export async function setTitle(tx: Tx, chat: ConversationId, title: string): Promise<void> {
	(await tx.doc(MetaDoc, chat)).title = title;
}
/** Whether the entry is in a part of the chat that the user has since edited away (docs/edits-and-forks.md). */
export const isEditedAway = async (tx: Tx, chat: ConversationId, entry: EntryId): Promise<boolean> => hiddenIn((await tx.doc(VersionsDoc, chat)).hidden, entry);
/**
 * What a chat of `leader`'s has besides what every chat has: memory as the leader has it (docs/memory.md), and no
 * timers, which would fire into a chat the user does not see (docs/timers.md). The selection is written whole.
 */
export async function below(tx: Tx, leader: ConversationId): Promise<{ add: Extension[]; remove: Extension[] }> {
	return { add: selectsMemory(await tx.doc(AgentDoc, leader)) ? [MemorySelection] : [], remove: [TimersSelection] };
}
