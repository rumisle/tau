// A layout of someone else's, with what the app gives to everyone: columns that the window scrolls along.

import { expect, open, test } from "nsh/test";

type Tree = { kind: "pane"; id: string } | { kind: "split"; axis: "row" | "column"; ratio: number; a: Tree; b: Tree };
const pane = (id: string): Tree => ({ kind: "pane", id });
const row = (all: Tree[]): Tree => (all.length === 1 ? all[0] : { kind: "split", axis: "row", ratio: 1 / all.length, a: all[0], b: row(all.slice(1)) });
const ALL = ["p1", "p2", "p3", "p4"];
const start = (tree: Tree = row(ALL.map(pane)), more: Record<string, string> = {}) =>
  open("./Columns.fixture.tsx", {
    width: 1400,
    height: 800,
    platform: "macos",
    clock: {},
    storage: {
      "setup.v1": '["tabs","notify","keys"]',
      "extensions.off": '["blue-bubbles","broken-bubbles","duplicate-chat"]',
      server: '{"origin":"http://home:7878","token":"right"}',
      "workspace.last": "7fa1b2c3",
      "workspace.7fa1b2c3": JSON.stringify({
        sessions: [{ id: "s1", name: "work", active: "t1", tabs: [{ id: "t1", tree, focus: "p1", zoom: null, pages: Object.fromEntries(ALL.filter((p) => JSON.stringify(tree).includes(`"${p}"`)).map((p) => [p, { kind: "chat", key: `7fa1b2c3/${p[1]}` }])) }] }],
        windows: [{ id: "main", session: "s1", tab: "t1" }],
        next: 100,
      }),
      ...more,
    },
  });
type App = Awaited<ReturnType<typeof start>>;
/** Where each header is, once all has come to rest: from the left, from the top, and how wide. */
const focused = (app: App) => (JSON.parse(app.storage()["workspace.7fa1b2c3"]) as { sessions: { tabs: { focus: string }[] }[] }).sessions[0].tabs[0].focus;
const at = async (app: App, ...panes: string[]) => {
  await app.wait(700);
  return panes.map((p) => {
    const l = app.layout(`id:header:${p}`);
    return l && [Math.round(l.x), Math.round(l.y), Math.round(l.width)].join(" ");
  });
};
const keys = async (app: App, ...all: string[]) => {
  for (const k of all) await app.keyboard.press(k);
};
/** Half of 1400, less the gaps. */
const HALF = 688;

test("a column keeps its width however many there are, and the window goes to the one with the keyboard", async () => {
  const app = await start();
  expect(await at(app, ...ALL)).toEqual([`8 46 ${HALF}`, `704 46 ${HALF}`, `1400 46 ${HALF}`, `2096 46 ${HALF}`]);
  await keys(app, "alt+mod+right");
  // It was whole on the screen already.
  expect((await at(app, "p2"))[0]).toBe(`704 46 ${HALF}`);
  await keys(app, "alt+mod+right", "alt+mod+right");
  expect(await at(app, ...ALL)).toEqual([`-1384 46 ${HALF}`, `-688 46 ${HALF}`, `8 46 ${HALF}`, `704 46 ${HALF}`]);
  await keys(app, "alt+mod+left", "alt+mod+left");
  expect(await at(app, "p2", "p3")).toEqual([`8 46 ${HALF}`, `704 46 ${HALF}`]);
});

test("a column alone fills the window, and makes room for a second", async () => {
  const app = await start(pane("p1"));
  expect(await at(app, "p1")).toEqual(["8 46 1384"]);
  await keys(app, "mod+d");
  expect(await at(app, "p1", "p100")).toEqual([`8 46 ${HALF}`, `704 46 ${HALF}`]);
  await keys(app, "mod+d");
  expect(await at(app, "p1", "p100", "p102")).toEqual([`-688 46 ${HALF}`, `8 46 ${HALF}`, `704 46 ${HALF}`]);
  await keys(app, "mod+w", "mod+w");
  expect(await at(app, "p1")).toEqual(["8 46 1384"]);
});

test("a stack stays as wide as it was, whoever comes and goes, and a closed pane comes back as it was", async () => {
  const app = await start();
  await keys(app, "alt+mod+r");
  expect(await at(app, "p1", "p2")).toEqual(["8 46 920", `936 46 ${HALF}`]);
  await keys(app, "alt+mod+right", "alt+mod+,");
  expect(await at(app, "p1", "p2", "p3")).toEqual(["8 46 920", "8 423 920", `936 46 ${HALF}`]);
  // The first one leaves: the stack is what it was.
  await keys(app, "alt+mod+up", "alt+shift+mod+left");
  expect(await at(app, "p1", "p2")).toEqual(["8 46 920", "936 46 920"]);
  await keys(app, "mod+w");
  expect(await at(app, "p2")).toEqual(["8 46 920"]);
  await keys(app, "shift+mod+t");
  expect(await at(app, "p1", "p2")).toEqual(["8 46 920", "936 46 920"]);
});

test("a split in a stack is a column of its own beside it, and dropping on a side as well", async () => {
  const app = await start(row([{ kind: "split", axis: "column", ratio: 0.5, a: pane("p1"), b: pane("p2") }, pane("p3")]));
  await keys(app, "mod+d");
  expect(await at(app, "p1", "p2", "p100", "p3")).toEqual([`8 46 ${HALF}`, `8 423 ${HALF}`, `704 46 ${HALF}`, `1400 46 ${HALF}`]);
  await keys(app, "alt+shift+mod+right");
  expect(await at(app, "p100", "p3")).toEqual([`704 46 ${HALF}`, `8 46 ${HALF}`]);
});

test("up and down go through a stack, and back beside to the pane that was used last there", async () => {
  const app = await start(row([{ kind: "split", axis: "column", ratio: 0.5, a: pane("p1"), b: pane("p2") }, pane("p3")]));
  await keys(app, "alt+mod+down", "alt+mod+right", "alt+mod+left");
  await app.wait(700);
  expect(focused(app)).toBe("p2");
  await keys(app, "alt+mod+up", "alt+mod+up");
  await app.wait(700);
  expect(focused(app)).toBe("p1");
});

test("a column is moved whole, zoomed to the width of the window, and centered", async () => {
  const app = await start(row([{ kind: "split", axis: "column", ratio: 0.5, a: pane("p1"), b: pane("p2") }, pane("p3"), pane("p4")]));
  await keys(app, "alt+shift+mod+]");
  expect(await at(app, "p3", "p1", "p2", "p4")).toEqual([`8 46 ${HALF}`, `704 46 ${HALF}`, `704 423 ${HALF}`, `1400 46 ${HALF}`]);
  await keys(app, "mod+shift+enter");
  expect(await at(app, "p3", "p1", "p4")).toEqual([`-688 46 ${HALF}`, "8 46 1384", `1400 46 ${HALF}`]);
  await keys(app, "mod+shift+enter", "alt+mod+c");
  expect(await at(app, "p1")).toEqual([`356 46 ${HALF}`]);
});

test("what floats stays where it is while the strip moves under it, and keeps what it holds", async () => {
  const app = await start();
  await app.type("id:composer:7fa1b2c3/1", "Half a thought");
  await keys(app, "alt+mod+enter");
  const [was] = await at(app, "p1");
  await keys(app, "alt+mod+right", "alt+mod+right", "alt+mod+right");
  expect(await at(app, "p1", "p4")).toEqual([was, `704 46 ${HALF}`]);
  await app.press("id:header:p1");
  await keys(app, "alt+mod+enter");
  expect((await at(app, "p1"))[0]).toBe(`8 46 ${HALF}`);
  expect(app.texts()).toContain("Half a thought");
});

test("a column that peeks in is pressed where it is, and comes in whole once the button is up", async () => {
  const app = await start(undefined, {});
  await keys(app, "alt+mod+r");
  expect((await at(app, "p2"))[0]).toBe(`936 46 ${HALF}`);
  await app.press("id:header:p2");
  expect((await at(app, "p2"))[0]).toBe(`704 46 ${HALF}`);
});

test("it is wider by its edge, which stays under the pointer", async () => {
  const app = await start();
  await app.drag("id:edge:a", { x: 200, y: 0 });
  expect(await at(app, "p1", "p2")).toEqual(["8 46 888", `904 46 ${HALF}`]);
});

test("a few narrow columns stand in the middle, and the first stays where it is while one is made wider", async () => {
  const app = await start(row([pane("p1"), pane("p2")]));
  await keys(app, "alt+mod+-", "alt+mod+right", "alt+mod+-");
  expect(await at(app, "p1", "p2")).toEqual(["147 46 549", "704 46 549"]);
  await app.dragAndHold("id:edge:a", { x: 80, y: 0 });
  expect(await at(app, "p1", "p2")).toEqual(["147 46 629", "784 46 549"]);
  await app.drop();
  expect(await at(app, "p1", "p2")).toEqual(["107 46 629", "744 46 549"]);
});

test("scrolled by hand, the keyboard goes along to a column that is there", async () => {
  const app = await start();
  await app.scroll("id:strip:t1", 1392);
  const [p1, , p3] = await at(app, "p1", "p2", "p3");
  expect([p1, p3]).toEqual([`-1384 46 ${HALF}`, `8 46 ${HALF}`]);
  expect(["p3", "p4"]).toContain(focused(app));
  await app.scroll("id:strip:t1", -1392);
  await at(app, "p1");
  expect(["p1", "p2"]).toContain(focused(app));
});

test("a pane dragged to the edge scrolls there, and is dropped where it is let go", async () => {
  const app = await start();
  await app.dragAndHold("id:header:p1", { x: 1010, y: 300 });
  await app.wait(1500);
  expect(app.layout("id:header:p4")!.x).toBeLessThan(1400);
  await app.drop();
  const all = await at(app, "p1", "p2", "p3", "p4");
  expect(focused(app)).toBe("p1");
  // Whole on the screen, wherever it came to stand.
  expect(Number(all[0]!.split(" ")[0])).toBeGreaterThanOrEqual(8);
});

test("the last column floats: the window goes back to what is left", async () => {
  const app = await start(row(["p1", "p2", "p3"].map(pane)));
  await keys(app, "alt+mod+right", "alt+mod+right", "alt+mod+enter");
  expect(await at(app, "p1", "p2")).toEqual([`8 46 ${HALF}`, `704 46 ${HALF}`]);
});

test("an edge pressed twice goes to the next width, and a stack is divided by its divider", async () => {
  const app = await start(row([{ kind: "split", axis: "column", ratio: 0.5, a: pane("p1"), b: pane("p2") }, pane("p3")]));
  await app.drag("id:edge:a", { x: 0, y: 0 });
  await app.drag("id:edge:a", { x: 0, y: 0 });
  expect(await at(app, "p1", "p3")).toEqual(["8 46 920", `936 46 ${HALF}`]);
  await app.drag("id:divider:a", { x: 0, y: -60 });
  expect(await at(app, "p1", "p2")).toEqual(["8 46 920", "8 363 920"]);
});

test("an answer in a column that is out of sight is new until the window goes there", async () => {
  const app = await start();
  const news = async () => {
    await keys(app, "mod+.");
    await app.wait(300);
    const all = app.texts("role:menuitem").join(" ");
    await keys(app, "escape");
    await app.wait(300);
    return all;
  };
  await keys(app, "shift+mod+p");
  await app.type("text:Search commands and tabs", "answer in the last");
  await app.submit("text:answer in the last");
  await app.wait(500);
  expect(await news()).toContain("Bike tyre");
  await keys(app, "alt+mod+right", "alt+mod+right", "alt+mod+right");
  await app.wait(700);
  expect(await news()).not.toContain("Bike tyre");
});

test("the strip does not reach over the tabs, whose clicks it would take on a Mac", async () => {
  const app = await start();
  await at(app, "p1");
  const bar = app.layout("id:title-bar")!;
  expect(app.layout("id:strip:t1")!.y).toBe(bar.y + bar.height);
});
