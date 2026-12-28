import { expect, test } from "nsh/test";
import * as C from "./chat";
import * as M from "./models";
import type { Link } from "./server/link";
import * as S from "./state";

test("a chat begun before its server said what it runs on leaves that to the server", async () => {
  const asked: Record<string, unknown>[] = [];
  const link = {
    status: () => "offline",
    draftView: (request: string) => `tau:a:1:new-${request}`,
    outbox: { enqueueCreate: (x: Record<string, unknown>) => asked.push(x), enqueue: () => {} },
  } as unknown as Link;
  const page = () => S.know({ id: `page${asked.length}`, kind: "new", title: "New Tab", detail: "", host: "a:1" });
  await C.begin(page(), link, "hello");
  const chosen = page();
  M.runsOn(chosen, M.offered({ provider: "x", id: "one", name: "One", thinkingLevels: ["off", "low"] }), "low");
  await C.begin(chosen, link, "hello");
  expect(asked.map((x) => x.agent)).toEqual([undefined, { model: { provider: "x", modelId: "one" }, thinkingLevel: "low" }]);
});
