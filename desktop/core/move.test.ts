import { Storage } from "nsh";
import { expect, test } from "nsh/test";
import { moved, takeOver } from "./move";
import { repair } from "./windows/workspace";

const NAME = "home:7878";
const OLD = {
  "servers.v1": [{ origin: "http://away:7878", token: "b" }, { origin: `http://${NAME}`, machine: "home" }],
  "workspace.v3": {
    style: "sidebar",
    sidebar: false,
    next: 200,
    sessions: [
      { id: "s1", name: "other", host: "away:7878", active: "t9", tabs: [{ id: "t9", tree: { kind: "pane", id: "p9" }, focus: "p9", zoom: null, views: { p9: "tau:away:7878:5" } }] },
      {
        id: "s2", name: "tau", host: NAME, active: "t2",
        tabs: [
          { id: "t1", tree: { kind: "split", axis: "row", ratio: 0.4, a: { kind: "pane", id: "p1" }, b: { kind: "pane", id: "p2" } }, focus: "p2", zoom: null, raised: null, views: { p1: `tau:${NAME}:41`, p2: `tau:${NAME}:42` }, title: "Two", muted: true },
          { id: "t2", tree: { kind: "pane", id: "p3" }, focus: "p3", zoom: null, views: { p3: "v7" } },
        ],
      },
    ],
    windows: [{ id: "main", session: "s2", tab: "t1" }],
    views: { [`tau:${NAME}:41`]: { id: `tau:${NAME}:41`, kind: "chat", title: "The desktop" }, [`tau:${NAME}:42`]: { id: `tau:${NAME}:42`, kind: "subagent", title: "reader" }, v7: { id: "v7", kind: "new", title: "New Tab", host: NAME } },
  },
  "drafts.v1": { [`tau:${NAME}:42`]: { text: "half a sentence", files: [] }, v7: { text: "a new chat", files: [] }, "tau:away:7878:5": { text: "there", files: [] } },
  "reading.v1": [[`tau:${NAME}:41`, { key: "e1", offset: 3, height: 600, end: false, stamp: "e1:1:10" }]],
  [`outbox.v1:${NAME}`]: { items: [], creates: [], withdrawOutcomes: {}, created: {}, nextSeq: 4 },
  "keys.v1": { "New Tab": "mod+b", "Close Tab": "" },
};
const now = async (key: string) => JSON.parse((await Storage.getItem(key)) ?? "null");

test("what the app before this one kept is taken over, for the server used last, and stays as it was", async () => {
  await moved;
  for (const [key, value] of Object.entries(OLD)) await Storage.setItem(key, JSON.stringify(value));
  await takeOver(async () => "7fa1b2c3");
  expect(await now("server")).toEqual({ origin: `http://${NAME}`, machine: "home", key: "7fa1b2c3" });
  expect(await now("servers.others")).toEqual([{ origin: "http://away:7878", token: "b" }]);
  const ws = repair(await now("workspace.7fa1b2c3"));
  expect(ws.sessions.map((s) => s.name)).toEqual(["tau"]);
  expect(ws.sessions[0].tabs.map((t) => Object.values(t.pages))).toEqual([
    [{ kind: "chat", key: "7fa1b2c3/41", title: "The desktop" }, { kind: "chat", key: "7fa1b2c3/42", title: "reader" }],
    [{ kind: "new", key: "v7" }],
  ]);
  expect(ws.sessions[0].tabs[0]).toMatchObject({ focus: "p2", title: "Two", muted: true });
  expect(ws.windows).toEqual([{ id: "main", session: "s2", tab: "t1" }]);
  expect(Object.keys(await now("drafts"))).toEqual(["7fa1b2c3/42", "7fa1b2c3/v7", "tau:away:7878:5"]);
  expect((await now("reading"))[0][0]).toBe("7fa1b2c3/41");
  expect((await now("outbox.7fa1b2c3")).nextSeq).toBe(4);
  expect(await now("tabs.look")).toEqual({ side: true, shown: false });
  expect(await now("shortcuts")).toEqual([["=New Tab", "mod+b"], ["=Close Tab", ""]]);
  // For going back.
  for (const [key, value] of Object.entries(OLD)) expect(await now(key)).toEqual(value);
});
