import { Notifications } from "nsh";
import { expect, test } from "nsh/test";
import type { Dialog } from "../../../client/src/protocol.ts";
import * as S from "../state";
import { tell } from "./notify";

test("what is told of a chat: an answer that ended, a failure as such; nothing of one stopped, muted or looked at", async () => {
  const said: string[] = [];
  Notifications.show = (async (n: { title: string; body: string }) => void said.push(`${n.title}: ${n.body}`)) as unknown as typeof Notifications.show;
  let entry = 0;
  const now = (id: number, busy: boolean, last: Partial<NonNullable<Dialog["last"]>> = {}, looks = false) => {
    tell((n) => `n${n}`, [{ conversation: { id }, title: `Chat ${id}`, busy, unreadCount: busy ? 0 : 1, agent: {}, last: { id: ++entry, kind: "pi.assistant", role: "assistant", text: "Done", ...last } } as unknown as Dialog], true, () => looks);
    return said.splice(0).join();
  };
  expect(now(1, true)).toBe("");
  expect(now(1, false)).toBe("Chat 1: Done");
  expect(now(1, false)).toBe("Chat 1: Done");
  expect(now(1, false, { text: "", ended: "failed" })).toBe("Chat 1: Failed");
  expect(now(1, false, { ended: "stopped" })).toBe("");
  expect(now(1, false, {}, true)).toBe("");
  expect(now(1, false, { id: entry })).toBe("");
  S.reset();
  S.newSession("main", "work", "a:1");
  S.newTab("main", S.know({ id: "n2", kind: "chat", title: "Chat 2", detail: "" }));
  S.toggleMute("main", S.tab("main").id);
  expect(S.isMuted("n2")).toBe(true);
  expect(now(2, false)).toBe("");
  S.toggleMute("main", S.tab("main").id);
  expect(now(2, false)).toBe("Chat 2: Done");
});
