import { expect, test } from "nsh/test";
import { mentioned, withMentions } from "./mentions";

const title = (id: number) => ({ 812: "Release [v2]", 7: "Fix the build" })[id];

test("a chat named reads by its title, and links to it", () => {
  expect(withMentions("@812 and @7: done", "3fbf1390", title)).toBe("[@Release \\[v2\\]](tau://3fbf1390/812?mention=1) and [@Fix the build](tau://3fbf1390/7?mention=1): done");
  expect(withMentions("@9", "3fbf1390", title, [{ conversationId: 9, title: "As it was" }])).toBe("[@As it was](tau://3fbf1390/9?mention=1)");
});

test("an address, code and a chat nobody knows stay as written", () => {
  for (const s of ["me@812.dev", "`@812`", "```\n@812\n```", "@99", "x@7"]) expect(withMentions(s, "3fbf1390", title)).toBe(s);
  expect(mentioned("@7 `@8` @9")).toEqual([7, 9]);
});
