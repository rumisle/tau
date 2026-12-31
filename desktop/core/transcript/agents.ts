// Which chats have subagents at work.

import type { Dialog } from "../../../client/src/protocol.ts";

/** By chat: its subagents that are working, and theirs. */
export function workingUnder(dialogs: ReadonlyMap<number, Dialog>): Map<number, Dialog[]> {
  const out = new Map<number, Dialog[]>();
  for (const d of dialogs.values()) {
    if (!d.busy) continue;
    for (let owner = d.conversation.owner; owner; owner = dialogs.get(owner.conversationId)?.conversation.owner)
      out.set(owner.conversationId, [...(out.get(owner.conversationId) ?? []), d]);
  }
  return out;
}
