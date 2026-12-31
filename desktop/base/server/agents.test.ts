import { expect, test } from "nsh/test";
import type { Dialog } from "../../../client/src/protocol.ts";
import { workingUnder } from "./agents";

const chat = (id: number, busy: boolean, owner?: number) => [id, { conversation: { id, ...(owner ? { owner: { conversationId: owner, taskId: 1 } } : {}) }, busy } as Dialog] as const;

test("a chat has the subagents at work that it started, and those they started", () => {
  const under = workingUnder(new Map([chat(1, false), chat(2, true, 1), chat(3, false, 1), chat(4, true, 3), chat(5, true)]));
  expect(under.get(1)!.map((d) => d.conversation.id)).toEqual([2, 4]);
  expect(under.get(3)!.map((d) => d.conversation.id)).toEqual([4]);
  expect([under.get(2), under.get(5)]).toEqual([undefined, undefined]);
});
