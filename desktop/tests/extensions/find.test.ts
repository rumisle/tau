import { expect, test } from "nsh/test";
import * as F from "../../../extensions/chat/find";
import type { Hit } from "tau/search";

test("a find goes from mark to mark, the newest first, through each message's and around", () => {
  const hits: Hit[] = [30, 20, 10].map((entryId) => ({ entryId, kind: "assistant", time: 0 }));
  const marks: Record<number, number> = { 30: 2, 20: 0, 10: 3 };
  F.openFind("p", "x");
  F.countWith("p", (h) => marks[h.entryId]);
  F.answer("p", "x", hits, [{ tokens: ["x"], prefix: false, variants: [] }]);
  const at = () => [F.targetOf("p")!.entryId, F.nthOf("p", marks[F.targetOf("p")!.entryId] || 1, () => 0), F.countOf("p")!.at, F.countOf("p")!.of];
  const seen = [at()];
  for (let i = 0; i < 6; i++) F.step("p", 1), seen.push(at());
  expect(seen).toEqual([[30, 1, 1, 6], [30, 0, 2, 6], [20, 0, 3, 6], [10, 2, 4, 6], [10, 1, 5, 6], [10, 0, 6, 6], [30, 1, 1, 6]]);
  F.step("p", -1);
  expect(at()).toEqual([10, 0, 6, 6]);
  F.step("p", -1);
  expect(at()).toEqual([10, 1, 5, 6]);
});
