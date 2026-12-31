// Windows, tabs and panes, as the user has them. The rules behind them are tested in core/.

import { expect, open, test } from "nsh/test";

const SIZE = { width: 1400, height: 800 };
type Kept = { sessions: { id: string; name: string; tabs: { id: string; focus: string; zoom: string | null; floats?: unknown[]; pages: Record<string, { kind: string; key: string }> }[] }[]; windows: { id: string; tab: string; alone?: boolean }[] };
const tabOf = (n: number, ...chats: (number | "new")[]) => {
  const [a, b] = chats.map((_, i) => `p${n}${i || ""}`);
  return {
    id: `t${n}`,
    tree: b ? { kind: "split", axis: "row", ratio: 0.5, a: { kind: "pane", id: a }, b: { kind: "pane", id: b } } : { kind: "pane", id: a },
    focus: a,
    zoom: null,
    pages: Object.fromEntries(chats.map((c, i) => [`p${n}${i || ""}`, c === "new" ? { kind: "new", key: `n${n}` } : { kind: "chat", key: `7fa1b2c3/${c}` }])),
  };
};
const start = (tabs: object[], more: Record<string, string> = {}, aside: object[] = []) =>
  open("./App.fixture.tsx", {
    ...SIZE,
    platform: "macos",
    clock: {},
    storage: {
      "setup.v1": '["tabs","notify","keys"]',
      "extensions.off": '["blue-bubbles","broken-bubbles","duplicate-chat"]',
      server: '{"origin":"http://home:7878","token":"right"}',
      "workspace.last": "7fa1b2c3",
      "workspace.7fa1b2c3": JSON.stringify({ sessions: [{ id: "s1", name: "work", active: "t1", tabs }, ...(aside.length ? [{ id: "s2", name: "home", active: "t8", tabs: aside }] : [])], windows: [{ id: "main", session: "s1", tab: "t1" }], next: 100 }),
      ...more,
    },
  });
type App = Awaited<ReturnType<typeof start>>;
const kept = async (app: App) => (await app.wait(400), JSON.parse(app.storage()["workspace.7fa1b2c3"]) as Kept);
const run = async (app: App, command: string) => {
  const to = /^go to (.*)$/.exec(command)?.[1];
  if (to) {
    await app.keyboard.press("mod+p");
    await app.type("text:Search chats", to);
    return app.submit(`text:${to}`);
  }
  await app.keyboard.press("shift+mod+p");
  await app.type("text:Search commands and tabs", command);
  await app.submit(`text:${command}`);
};
const has = (app: App, words: string) => app.texts().some((t) => t.includes(words));
/** Where a pane is, by its header, once it has come to rest. */
const at = async (app: App, pane: string) => {
  await app.wait(600);
  const l = app.layout(`id:header:${pane}`);
  return l && [Math.round(l.x), Math.round(l.y), Math.round(l.width)];
};
const tabs = (app: App) => app.texts("role:tab");
/** How many panes are to be seen. */
const panes = (app: App) => {
  const count = (n: ReturnType<App["layoutTree"]>[number]): number => (n.testID?.startsWith("header:") && !n.hidden ? 1 : 0) + n.children.reduce((sum, c) => sum + count(c), 0);
  return app.layoutTree().reduce((sum, n) => sum + count(n), 0);
};
const FULL = 1400 - 2 * 8;
const HALF = (FULL - 8) / 2;

test("a chat opens in a tab, once, and in the new page of a split", async () => {
  const app = await start([tabOf(1, 1)]);
  expect(await at(app, "p1")).toEqual([8, 46, FULL]);
  await run(app, "go to bike");
  await run(app, "go to rain");
  await run(app, "go to bike");
  expect(tabs(app).length).toBe(2);
  await app.keyboard.press("mod+d");
  await run(app, "go to train");
  expect((await kept(app)).sessions[0].tabs.map((t) => Object.values(t.pages).map((p) => p.key))).toEqual([["7fa1b2c3/1"], ["7fa1b2c3/4", "7fa1b2c3/3"]]);
  await app.keyboard.press("mod+w");
  expect(panes(app)).toBe(1);
  await app.keyboard.press("mod+shift+t");
  expect(panes(app)).toBe(2);
});

test("a pane is dragged to a side of another, or over its middle to trade places", async () => {
  const app = await start([tabOf(1, 1, 4)]);
  expect([await at(app, "p1"), await at(app, "p11")]).toEqual([[8, 46, HALF], [8 + HALF + 8, 46, HALF]]);
  // The header is at the top of a pane, and the pointer goes by from its middle.
  await app.drag("id:header:p1", { x: HALF + 8, y: 350 });
  expect([await at(app, "p1"), await at(app, "p11")]).toEqual([[8 + HALF + 8, 46, HALF], [8, 46, HALF]]);
  await app.drag("id:header:p1", { x: -(HALF + 8), y: 700 });
  const [under, over] = [await at(app, "p1"), await at(app, "p11")];
  expect([under![0], under![2], over]).toEqual([8, FULL, [8, 46, FULL]]);
  expect(under![1] > 400).toBe(true);
});

test("while it is dragged the pane shows where it would land, and dropped on itself nothing changes", async () => {
  const app = await start([tabOf(1, 1, 4)]);
  const before = await kept(app);
  await app.dragAndHold("id:header:p1", { x: 200, y: 300 });
  await app.drop();
  expect(await kept(app)).toEqual(before);
});

test("a pane goes into another tab, and a tab into the panes", async () => {
  const app = await start([tabOf(1, 1, 4), tabOf(2, 3)]);
  await app.drag("id:header:p11", "id:tab:t2");
  expect(has(app, "hold the valve")).toBe(false);
  expect((await kept(app)).sessions[0].tabs.map((t) => Object.keys(t.pages))).toEqual([["p1"], ["p2", "p11"]]);
  await app.keyboard.press("mod+2");
  expect([has(app, "hold the valve"), has(app, "arrives at 8:27")]).toEqual([true, true]);
});

test("tabs trade places as one is dragged along the bar, and outside the window it gets one of its own", async () => {
  const app = await start([tabOf(1, 1), tabOf(2, 4), tabOf(3, 3)]);
  await app.drag("id:tab:t1", { x: 260, y: 0 });
  await app.wait(600);
  expect((await kept(app)).sessions[0].tabs.map((t) => t.id)).toEqual(["t2", "t1", "t3"]);
  await app.drag("id:tab:t1", { x: 100, y: 400 });
  expect(app.windowIds().length).toBe(2);
  expect(app.texts()).toContain("This tab is open in another window");
  const is = await kept(app);
  expect(is.windows[1]).toMatchObject({ tab: "t1", alone: true });
  await app.press("role:button[Restore to This Window] >> nth=1");
  expect(app.windowIds()).toEqual(["main"]);
  expect(has(app, "wind after lunch")).toBe(true);
});

test("a window of its own closes with its tab, and ⇧⌘T opens it again", async () => {
  const app = await start([tabOf(1, 1), tabOf(2, 4)]);
  await run(app, "move tab to new window");
  const [, own] = app.windowIds();
  await app.window(own).pressClose();
  expect(app.windowIds()).toEqual(["main"]);
  await app.keyboard.press("mod+shift+t");
  expect(app.windowIds()).toEqual(["main", own]);
});

test("a chat is dragged out of the list: into a pane, and beside it", async () => {
  const app = await start([tabOf(1, 1, "new")], { shell: "chat-list" });
  const l = (s: string) => app.layout(s)!;
  const to = async (from: string, x: number, y: number) => {
    const f = l(from);
    await app.drag(from, { x: x - (f.x + f.width / 2), y: y - (f.y + f.height / 2) });
    await app.wait(600);
  };
  const pane = l("id:header:p1");
  await to("role:tab[Bike tyre]", pane.x + pane.width / 2, 420);
  expect((await kept(app)).sessions[0].tabs[0].pages.p1.key).toBe("7fa1b2c3/4");
  await to("role:tab[Train to Suzhou]", pane.x + 20, 420);
  expect(Object.keys((await kept(app)).sessions[0].tabs[0].pages).length).toBe(3);
});

test("a subagent's card is dragged to a side of a pane, and never takes its place", async () => {
  const app = await start([tabOf(1, 5)]);
  await app.wait(600);
  const f = app.layout("id:subagent:trains")!;
  await app.drag("id:subagent:trains", { x: 100 - (f.x + f.width / 2), y: 500 - (f.y + f.height / 2) });
  expect(panes(app)).toBe(2);
  expect((await at(app, "p1"))![0]).toBe(8 + HALF + 8);
});

test("a pane floats over the others and docks where it was, and one is zoomed over them all", async () => {
  const app = await start([tabOf(1, 1, 4)]);
  const was = [await at(app, "p1"), await at(app, "p11")];
  await app.keyboard.press("alt+mod+enter");
  expect(await at(app, "p11")).toEqual([8, 46, FULL]);
  expect(Math.abs((await at(app, "p1"))![2] - FULL * 0.55) < 1).toBe(true);
  await app.keyboard.press("alt+mod+enter");
  expect([await at(app, "p1"), await at(app, "p11")]).toEqual(was);
  await app.keyboard.press("mod+shift+enter");
  expect(await at(app, "p1")).toEqual([8, 46, FULL]);
  await app.keyboard.press("mod+shift+enter");
  expect([await at(app, "p1"), await at(app, "p11")]).toEqual(was);
});

test("the divider follows the pointer, and stops where a pane would be too narrow", async () => {
  const app = await start([tabOf(1, 1, 4)]);
  await app.drag("id:divider:", { x: 100, y: 0 });
  expect((await at(app, "p1"))![2]).toBe(HALF + 100);
  await app.drag("id:divider:", { x: 900, y: 0 });
  expect((await at(app, "p11"))![2]).toBe(320);
});

test("the keys go through the panes and the tabs", async () => {
  const app = await start([tabOf(1, 1, 4), tabOf(2, 3), tabOf(3, 2)]);
  const focus = async () => (await kept(app)).sessions[0].tabs[0].focus;
  await app.keyboard.press("alt+mod+right");
  expect(await focus()).toBe("p11");
  await app.keyboard.press("mod+[");
  expect(await focus()).toBe("p1");
  await app.keyboard.press("alt+shift+mod+right");
  expect((await at(app, "p1"))![0]).toBe(8 + HALF + 8);
  const shown = async () => (await kept(app)).windows[0].tab;
  await app.keyboard.press("mod+9");
  expect(await shown()).toBe("t3");
  await app.keyboard.press("mod+2");
  expect(await shown()).toBe("t2");
  await app.keyboard.press("ctrl+tab");
  expect(await shown()).toBe("t3");
  await app.keyboard.press("ctrl+shift+pageup");
  expect((await kept(app)).sessions[0].tabs.map((t) => t.id)).toEqual(["t1", "t3", "t2"]);
});

test("held, Command numbers the tabs", async () => {
  const app = await start([{ ...tabOf(1, 1), pages: { p1: { kind: "note", key: "7" } } }, tabOf(2, 4)]);
  // Keys go to what has the keyboard, which the note takes in a moment.
  await app.wait(50);
  await app.keyboard.down("mod");
  await app.wait(300);
  expect(app.texts()).not.toContain("⌘1");
  await app.wait(500);
  expect(app.texts()).toContain("⌘1");
  await app.keyboard.up("mod");
  await app.wait(200);
  expect(app.texts()).not.toContain("⌘1");
});

test("at the side the tabs of every session are listed, and dragged from one to another", async () => {
  const app = await start([tabOf(1, 1), tabOf(2, 4)], {}, [tabOf(8, 3), tabOf(9, 2)]);
  await app.keyboard.press("mod+shift+s");
  expect(await at(app, "p1")).toEqual([240, 8, 1400 - 240 - 8]);
  expect(app.texts()).toContain("home");
  await app.drag("role:tab[Bike tyre]", "role:tab[Dinner for six]");
  expect((await kept(app)).sessions.map((s) => s.tabs.length)).toEqual([1, 3]);
  await app.press("role:tab[Train to Suzhou]");
  expect(has(app, "arrives at 8:27")).toBe(true);
  await app.keyboard.press("mod+/");
  expect((await at(app, "p8"))![0]).toBe(8);
});

test("all is as it was after another start, also while the server is away, and in another layout nothing is lost", async () => {
  const app = await start([tabOf(1, 1, 4), tabOf(2, 3)]);
  await app.keyboard.press("alt+mod+enter");
  const was = await kept(app);
  const again = await open("./App.fixture.tsx", { ...SIZE, platform: "macos", clock: {}, storage: { ...app.storage(), server: '{"origin":"http://home:7878","token":"wrong"}' } });
  // The titles are known without the server.
  expect(tabs(again)).toEqual(tabs(app));
  expect(await at(again, "p1")).toEqual(await at(app, "p1"));
  await run(app, "use one chat");
  expect(panes(app)).toBe(0);
  await run(app, "go to bike");
  await run(app, "use tabs");
  const is = await kept(app);
  expect(is.sessions[0].tabs.map((t) => Object.keys(t.pages).sort())).toEqual(was.sessions[0].tabs.map((t) => Object.keys(t.pages).sort()));
  expect(is.sessions[0].tabs[0].floats).toEqual(was.sessions[0].tabs[0].floats);
});

test("a page whose extension is off keeps its place and says so, and what was kept badly is no trouble", async () => {
  const board = { ...tabOf(1, 1, 4), pages: { p1: { kind: "board", key: "b1", title: "Plan" }, p11: { kind: "chat", key: "7fa1b2c3/4" } } };
  const app = await start([board, { ...tabOf(2, 1), pages: { p2: { kind: "note", key: "7" } } }]);
  expect(tabs(app)).toEqual(["Plan", "Note 7"]);
  expect(has(app, "Plan needs an extension that isn't on.")).toBe(true);
  expect(has(app, "hold the valve")).toBe(true);
  expect((await kept(app)).sessions[0].tabs[0].pages.p1).toMatchObject({ kind: "board", key: "b1" });
  for (const bad of ["{", "7", '{"sessions":[{"id":"s1","tabs":[{"id":"t1","tree":{"kind":"pane","id":"p1"}}]}]}']) {
    const app = await start([], { "workspace.7fa1b2c3": bad });
    expect(tabs(app)).toEqual(["New Tab"]);
  }
});

test("the keyboard goes to a pane that a zoomed one covers, and it is seen again", async () => {
  const app = await start([tabOf(1, 1, 2)]);
  await app.keyboard.press("shift+mod+enter");
  expect(await at(app, "p1")).toEqual([8, 46, FULL]);
  await app.keyboard.press("alt+mod+right");
  expect([await at(app, "p1"), await at(app, "p11")]).toEqual([[8, 46, HALF], [16 + HALF, 46, HALF]]);
});
