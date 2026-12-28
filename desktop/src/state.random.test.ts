import { Storage } from "nsh";
import { expect, test } from "nsh/test";
import * as S from "./state";
import * as T from "./tree";

// Thousands of random actions, with checks after each.

function dice(seed: number) {
  let n = seed * 7919;
  const roll = (to: number) => (n = (n * 48271) % 2147483647) % to;
  return { roll, one: <V,>(of: readonly V[]) => of[roll(of.length)] };
}

const HOSTS = ["a:1", "b:2"];
function actions({ roll, one }: ReturnType<typeof dice>): Record<string, (w: string) => void> {
  const DIRS = ["left", "right", "up", "down"] as const;
  const chat = (i = roll(9)) => (S.know({ id: `chat${i}`, kind: "chat", title: `Chat ${i}`, detail: "" }), S.workspace().views[`chat${i}`]);
  const window = () => one(S.workspace().windows).id;
  const anyTab = (w: string) => one(S.session(w).tabs).id;
  const anyPane = (w: string) => one(S.allPanes(S.tab(w)));
  const session = () => one(S.workspace().sessions);
  const few = () => S.workspace().windows.length < 4;
  return {
    newTab: (w) => S.newTab(w),
    newTabIn: (w) => S.newTabIn(w, session().id),
    closeTab: (w) => S.closeTab(w, anyTab(w)),
    closeFocused: (w) => S.canClose(w) && S.closeFocused(w),
    closeOthers: (w) => S.closeOtherTabs(w, anyTab(w)),
    closeIn: (w) => ((s) => S.closeTabIn(w, s.id, one(s.tabs).id))(session()),
    undo: (w) => S.undoClose(w),
    undoAgain: (w) => (S.undoClose(w), S.undoClose(w)),
    split: (w) => S.splitFocused(w, one([...DIRS, "auto" as const])),
    bring: (w) => S.bring(w, chat(), one(HOSTS)),
    bringToFront: () => S.bringToFront(chat(), one(HOSTS)),
    beside: (w) => S.openBeside(w, chat()),
    openAt: (w) => S.openAt(w, chat(), anyPane(w), one(DIRS)),
    openIn: (w) => S.openIn(w, chat(), anyPane(w)),
    tabFor: (w) => S.tabFor(w, chat(), session().id, anyTab(w)),
    drop: (w) => S.drop(w, anyPane(w), anyPane(w), one([...DIRS, "swap" as const])),
    moveToTab: (w) => S.moveToTab(w, anyPane(w), anyTab(w)),
    merge: (w) => S.mergeTab(w, anyTab(w), one(DIRS)),
    paneToTab: (w) => S.paneToTab(w),
    zoom: (w) => S.toggleZoom(w),
    float: (w) => S.toggleFloat(w),
    focus: (w) => S.focus(w, anyPane(w)),
    focusDir: (w) => S.focusDir(w, one(DIRS)),
    focusStep: (w) => S.focusStep(w, one([1, -1] as const)),
    moveFocused: (w) => S.moveFocused(w, one(DIRS)),
    balance: (w) => S.balance(w),
    step: (w) => S.stepTab(w, one([1, -1] as const)),
    selectTab: (w) => S.selectTab(w, roll(5)),
    moveTab: (w) => S.moveTab(w, roll(S.session(w).tabs.length), roll(S.session(w).tabs.length)),
    moveTabBy: (w) => S.moveTabBy(w, anyTab(w), one([1, -1] as const)),
    toSession: (w) => ((id, to) => S.mayMove(id, to) && S.moveTabToSession(id, to))(anyTab(w), session().id),
    show: (w) => ((s) => S.show(w, s.id, one(s.tabs).id))(session()),
    newSession: (w) => S.newSession(w, `s${roll(99)}`, one(HOSTS)),
    sessionOn: (w) => S.sessionOn(w, one(HOSTS)),
    closeSession: (w) => S.closeSession(w, session().id),
    select: (w) => S.selectSession(w, session().id),
    newWindow: (w) => void (few() && S.newWindow(w)),
    tabToWindow: (w) => void (few() && S.tabToWindow(w, anyTab(w), { stay: roll(2) === 0 })),
    closeWindow: () => S.closeWindow(window()),
    restore: (w) => S.restoreTab(w, anyTab(w)),
    leaveCard: (w) => S.leaveCard(w),
    renameTab: (w) => S.renameTab(w, anyTab(w), one(["work", null])),
    renamePane: (w) => S.renamePane(w, anyPane(w), one(["log", null])),
    mute: (w) => S.toggleMute(w, anyTab(w)),
    unread: (w) => S.toggleUnread(w, anyTab(w)),
    turnNew: (w) => ((v) => S.shows(v) && S.turnNew(v, "a:1"))(Object.values(S.tab(w).views)[0]),
    replace: (w) => S.replaceView(Object.values(S.tab(w).views)[0], chat()),
    retitle: () => S.retitle({ [`chat${roll(9)}`]: `Again ${roll(9)}` }),
    style: () => S.toggleStyle(),
    sidebar: () => S.toggleSidebar(),
  };
}

/** The rules a workspace must always obey. */
function wrongs(): string[] {
  const { sessions, windows, views } = S.workspace();
  const wrong: string[] = [];
  const twice = (what: string, ids: string[]) => new Set(ids).size !== ids.length && wrong.push(`a ${what} twice`);
  const tabs = sessions.flatMap((s) => s.tabs);
  twice("session", sessions.map((s) => s.id));
  twice("tab", tabs.map((t) => t.id));
  twice("window", windows.map((x) => x.id));
  twice("pane", tabs.flatMap(S.allPanes));
  if (!sessions.length) wrong.push("no session");
  if (!windows.length) wrong.push("no window");
  for (const s of sessions) if (!s.tabs.length) wrong.push(`session ${s.id} has no tab`);
  for (const t of tabs) {
    const panes = S.allPanes(t);
    if (!T.panes(t.tree).length) wrong.push(`tab ${t.id} has no pane in its tree`);
    if (!panes.includes(t.focus)) wrong.push(`tab ${t.id} has its focus nowhere`);
    if (t.zoom && !T.has(t.tree, t.zoom)) wrong.push(`tab ${t.id} zooms nothing`);
    if (Object.keys(t.views).sort().join() !== [...panes].sort().join()) wrong.push(`tab ${t.id}'s views are not its panes'`);
    for (const p of panes) if (!views[t.views[p]]) wrong.push(`pane ${p} shows nothing`);
  }
  for (const x of windows) {
    const s = sessions.find((s) => s.id === x.session);
    if (!s) wrong.push(`window ${x.id} shows no session`);
    else if (!s.tabs.some((t) => t.id === x.tab)) wrong.push(`window ${x.id} shows no tab`);
  }
  return wrong;
}

const first = S.workspace();

function play(seed: number, steps: number, each: (name: string, w: string, run: () => void) => string[], from?: S.Workspace) {
  const random = dice(seed);
  S.reset(JSON.parse(JSON.stringify(from ?? first)));
  if (!from && seed % 4) S.sessionOn("main", "a:1");
  const acts = actions(random);
  const done: string[] = [];
  for (let i = 0; i < steps; i++) {
    const name = random.one(Object.keys(acts));
    const w = random.one(S.workspace().windows).id;
    done.push(`${name}(${w})`);
    let wrong: string[];
    try {
      wrong = each(name, w, () => acts[name](w));
    } catch (e) {
      wrong = [String(e)];
    }
    if (wrong.length) return `${wrong.join("; ")} after ${done.slice(-5).join(" ")} (${seed}, ${i})`;
  }
}

test("whatever is opened, moved, closed and undone, in any order, the workspace holds together", () => {
  const found = [];
  for (let seed = 1; seed <= 80; seed++) found.push(play(seed, 150, (_, __, run) => (run(), wrongs())));
  expect(found.filter(Boolean)).toEqual([]);
});

/** What undo must restore. Focus, zoom and the selected tab may differ. */
function there() {
  const { sessions, windows } = S.workspace();
  const tree = (t: T.Tree): unknown => (t.kind === "pane" ? t.id : [t.axis, Math.round(t.ratio * 1000), tree(t.a), tree(t.b)]);
  const tab = (t: S.Tab) => [t.id, tree(t.tree), Object.entries(t.views).sort(), (t.floats ?? []).map((f) => f.pane).sort(), t.title, Object.entries(t.titles ?? {}).sort(), !!t.muted];
  return { sessions: sessions.map((s) => ({ id: s.id, name: s.name, tabs: s.tabs.map(tab) })), windows: windows.map((x) => `${x.id}${x.alone ? " alone" : ""}`).sort() };
}
const CLOSES = ["closeTab", "closeFocused", "closeOthers", "closeIn", "closeSession", "closeWindow", "restore"];

test("what is closed and undone is there again as it was", () => {
  const found = [];
  let tried = 0;
  for (let seed = 1; seed <= 80; seed++)
    found.push(
      play(seed, 150, (name, w, run) => {
        const was = there();
        run();
        if (!CLOSES.includes(name) || JSON.stringify(there()) === JSON.stringify(was)) return [];
        tried++;
        S.undoClose(S.workspace().windows.some((x) => x.id === w) ? w : S.workspace().windows[0].id);
        const is = there();
        // Two known differences: closing a session's last tab leaves a new page behind, and a window that showed only
        // the closed tab does not reopen.
        const pages = (s: (typeof is.sessions)[number], i: number) => ({ ...s, tabs: was.sessions[i]?.tabs.length === 1 ? s.tabs.slice(0, 1) : s.tabs });
        const ofWindows = name === "closeWindow" || name === "restore";
        const [a, b] = [is, was].map((x) => JSON.stringify([x.sessions.map(pages), ofWindows ? x.windows : 0]));
        return a === b ? wrongs() : [`it is ${a}, and was ${b},`];
      }),
    );
  expect(found.filter(Boolean)).toEqual([]);
  expect(tried).toBeGreaterThan(500);
});

/** Workspaces saved by older versions. */
const KEPT: Record<string, object> = {
  "the first shape, with none of the fields that came later": {
    sessions: [{ id: "s1", name: "tau", host: "a:1", server: true, active: "t2", tabs: [{ id: "t1", tree: { kind: "pane", id: "p1" }, focus: "p1", zoom: null, views: { p1: "v1" } }, { id: "t2", tree: { kind: "split", axis: "row", ratio: 0.4, a: { kind: "pane", id: "p2" }, b: { kind: "pane", id: "p3" } }, focus: "p3", zoom: "p3", views: { p2: "tau:a:1:7", p3: "v1" } }] }],
    windows: [{ id: "main", session: "s1", tab: "t2" }],
    views: { v1: { id: "v1", kind: "new", title: "New Tab", detail: "" }, "tau:a:1:7": { id: "tau:a:1:7", kind: "chat", title: "Plan", detail: "" } },
    next: 10,
  },
  "a pane floating, kept when a place named the one pane beside it": {
    sessions: [{ id: "s1", name: "tau", host: "a:1", server: true, active: "t1", tabs: [{ id: "t1", tree: { kind: "pane", id: "p1" }, focus: "p2", zoom: null, raised: "p2", views: { p1: "v1", p2: "v2" }, floats: [{ pane: "p2", frame: { x: 0.2, y: 0, w: 0.55, h: 1 }, place: { beside: "p1", dir: "left", ratio: 0.3 } }] }] }],
    windows: [{ id: "main", session: "s1", tab: "t1" }],
    views: { v1: { id: "v1", kind: "new", title: "New Tab", detail: "", host: "a:1" }, v2: { id: "v2", kind: "channel", title: "#ideas", detail: "", host: "a:1" } },
    next: 12,
  },
  "all there is now: names, an opener, marks, a tab in a window of its own, two servers, the sidebar": {
    sessions: [
      { id: "s1", name: "tau", host: "a:1", server: true, active: "t1", tabs: [{ id: "t1", tree: { kind: "pane", id: "p1" }, focus: "p1", zoom: null, views: { p1: "v1" }, title: "Mine", titles: { p1: "Log" }, unread: true, muted: true }, { id: "t2", tree: { kind: "pane", id: "p2" }, focus: "p2", zoom: null, raised: null, views: { p2: "v2" }, opener: "t1", floats: [] }] },
      { id: "s2", name: "quiet-dune", host: "b:2", server: true, active: "gone", tabs: [{ id: "t3", tree: { kind: "pane", id: "p3" }, focus: "p3", zoom: null, views: { p3: "v3" } }] },
    ],
    windows: [{ id: "main", session: "s1", tab: "t1", before: "s2" }, { id: "w9", session: "s1", tab: "t2", alone: true, at: { x: 40, y: 60 } }],
    views: { v1: { id: "v1", kind: "chat", title: "One", detail: "" }, v2: { id: "v2", kind: "subagent", title: "Two", detail: "" }, v3: { id: "v3", kind: "new", title: "New Tab", detail: "", host: "b:2" } },
    next: 40,
    style: "sidebar",
    sidebar: false,
  },
  "the app's first page, with no server yet": first,
};

test("a workspace any version kept is loaded as it was left, and holds together whatever is done then", async () => {
  for (const [name, was] of Object.entries(KEPT)) {
    await Storage.setItem("workspace.v3", JSON.stringify(was));
    await S.load();
    expect([name, S.workspace()]).toEqual([name, was as S.Workspace]);
    expect([name, wrongs()]).toEqual([name, []]);
    for (let seed = 1; seed <= 12; seed++) expect(play(seed, 60, (_, __, run) => (run(), wrongs()), was as S.Workspace)).toBe(undefined);
  }
});
