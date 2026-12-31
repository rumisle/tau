import { afterEach, expect, test } from "nsh/test";
import * as C from "../../../extension-host/examples/columns/columns";
import * as S from "./state";
import { repair } from "./workspace";
import * as T from "./tree";

// Thousands of random actions, with checks after each.

function dice(seed: number) {
  let n = seed * 7919;
  const roll = (to: number) => (n = (n * 48271) % 2147483647) % to;
  return { roll, one: <V,>(of: readonly V[]) => of[roll(of.length)] };
}

function actions({ roll, one }: ReturnType<typeof dice>): Record<string, (w: string) => void> {
  const DIRS = ["left", "right", "up", "down"] as const;
  const chat = (i = roll(9)): S.Page => ({ kind: "chat", key: `chat${i}`, title: `Chat ${i}` });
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
    bring: (w) => S.bring(w, chat()),
    visit: (w) => S.visit(w, chat()),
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
    newSession: (w) => S.newSession(w, `s${roll(99)}`),
    closeSession: (w) => S.closeSession(w, session().id),
    select: (w) => S.selectSession(w, session().id),
    newWindow: (w) => void (few() && S.newWindow(w)),
    tabToWindow: (w) => void (few() && S.tabToWindow(w, anyTab(w), { stay: roll(2) === 0 })),
    closeWindow: () => S.closeWindow(window()),
    restore: (w) => S.restoreTab(w, anyTab(w)),
    leaveCard: (w) => S.leaveCard(w),
    renameTab: (w) => S.renameTab(w, anyTab(w), one(["work", null])),
    renamePane: (w) => S.renamePane(w, anyPane(w), one(["log", null])),
    retitle: () => ((k, title) => S.retitle((p) => (p.key === k ? title : undefined)))(`chat${roll(9)}`, `Again ${roll(9)}`),
  };
}

/** The rules a workspace must always obey. */
function wrongs(): string[] {
  const { sessions, windows } = S.workspace();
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
    if (Object.keys(t.pages).sort().join() !== [...panes].sort().join()) wrong.push(`tab ${t.id}'s pages are not its panes'`);
    for (const p of panes) if (!t.pages[p]) wrong.push(`pane ${p} shows nothing`);
  }
  for (const x of windows) {
    const s = sessions.find((s) => s.id === x.session);
    if (!s) wrong.push(`window ${x.id} shows no session`);
    else if (!s.tabs.some((t) => t.id === x.tab)) wrong.push(`window ${x.id} shows no tab`);
  }
  return wrong;
}

const first = S.workspace();

async function play(seed: number, steps: number, each: (name: string, w: string, run: () => void) => string[], more: (random: ReturnType<typeof dice>) => Record<string, (w: string) => void> = () => ({})) {
  // One after another, as a busy machine would take too long for all at once.
  await new Promise((r) => setTimeout(r));
  const random = dice(seed);
  S.reset(JSON.parse(JSON.stringify(first)));
  const acts = { ...actions(random), ...more(random) };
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

test("whatever is opened, moved, closed and undone, in any order, the workspace holds together", async () => {
  const found = [];
  for (let seed = 1; seed <= 80; seed++) found.push(await play(seed, 150, (_, __, run) => (run(), wrongs())));
  expect(found.filter(Boolean)).toEqual([]);
});

/** Windows with a layout that is not the core's. */
const AREA = { x: 8, y: 46, w: 1384, h: 746 };
const laid = new Map<string, () => void>();
afterEach(() => {
  for (const end of laid.values()) end();
  laid.clear();
});
function layColumns() {
  for (const { id } of S.workspace().windows) {
    if (laid.has(id)) continue;
    laid.set(id, S.lay(id, { area: AREA, rects: (t) => new Map(C.strip(t, AREA).columns.flatMap((c) => [...c.rects])), next: (t, dir) => C.next(t, dir, [], AREA), move: C.move, settle: C.settle }));
  }
}
const columnActions = ({ one }: ReturnType<typeof dice>) => {
  const to = (w: string, tree: T.Tree | undefined) => tree && S.arrange(w, tree);
  return {
    moveColumn: (w: string) => to(w, C.moveColumn(S.tab(w), one([1, -1] as const))),
    stack: (w: string) => to(w, C.stack(S.tab(w), one([1, -1] as const))),
    width: (w: string) => S.keepWith(w, C.WIDTH, Object.fromEntries((C.columnsOf(S.tab(w)).find((c) => c.panes.includes(S.tab(w).focus))?.panes ?? []).map((p) => [p, one(C.PRESETS)]))),
  };
};
const isStack = (tree: T.Tree): boolean => tree.kind === "pane" || (tree.axis === "column" && isStack(tree.a) && isStack(tree.b));

test("in columns as well, and each is one pane or a stack, as wide for all in it", async () => {
  const found = [];
  for (let seed = 1; seed <= 80; seed++)
    found.push(
      await play(
        seed,
        150,
        (_, __, run) => {
          layColumns();
          run();
          const wrong = wrongs();
          for (const { id } of S.workspace().windows) {
            if (!laid.has(id)) continue;
            const t = S.tab(id);
            const { columns, length } = C.strip(t, AREA);
            if (columns.flatMap((c) => c.panes).sort().join() !== T.panes(t.tree).sort().join()) wrong.push("a pane is in no column, or in two");
            if (!columns.every((c) => isStack(c.tree))) wrong.push("a column has columns in it");
            for (const c of columns) if (new Set(c.panes.map((p) => S.keptWith(t, p, C.WIDTH))).size > 1) wrong.push("a column has two widths");
            columns.forEach((c, i) => i && Math.abs(c.rect.x - columns[i - 1].rect.x - columns[i - 1].rect.w - T.GAP) > 0.5 && wrong.push("columns lie on each other"));
            const at = C.sees({ columns, length }, t.focus, 0, AREA.w + 2 * T.GAP);
            const c = columns.find((c) => c.panes.includes(t.focus))?.rect;
            if (c && (c.x < at || c.x + c.w > at + AREA.w + 2 * T.GAP)) wrong.push("the one with the keyboard does not show whole");
          }
          return wrong;
        },
        columnActions,
      ),
    );
  expect(found.filter(Boolean)).toEqual([]);
});

/** What undo must restore. Focus, zoom and the selected tab may differ. */
function there(columns = false) {
  const { sessions, windows } = S.workspace();
  const tree = (t: T.Tree): unknown => (t.kind === "pane" ? t.id : [t.axis, Math.round(t.ratio * 1000), tree(t.a), tree(t.b)]);
  const tab = (t: S.Tab) => [t.id, tree(columns ? C.settled(t) : t.tree), Object.entries(t.pages).map(([p, page]) => `${p} ${page.key}`).sort(), (t.floats ?? []).map((f) => f.pane).sort(), t.title, Object.entries(t.titles ?? {}).sort(), S.allPanes(t).map((p) => S.keptWith(t, p, C.WIDTH))];
  return { sessions: sessions.map((s) => ({ id: s.id, name: s.name, tabs: s.tabs.map(tab) })), windows: windows.map((x) => `${x.id}${x.alone ? " alone" : ""}`).sort() };
}
const CLOSES = ["closeTab", "closeFocused", "closeOthers", "closeIn", "closeSession", "closeWindow", "restore"];

for (const columns of [false, true]) test(`what is closed and undone is there again as it was${columns ? ", in columns" : ""}`, async () => {
  const found = [];
  let tried = 0;
  for (let seed = 1; seed <= 80; seed++)
    found.push(
      await play(seed, 150, (name, w, run) => {
        if (columns) layColumns();
        const was = there(columns);
        run();
        if (!CLOSES.includes(name) || JSON.stringify(there(columns)) === JSON.stringify(was)) return [];
        tried++;
        S.undoClose(S.workspace().windows.some((x) => x.id === w) ? w : S.workspace().windows[0].id);
        const is = there(columns);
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

test("whatever was done, the workspace kept is loaded as it was left", async () => {
  for (let seed = 1; seed <= 60; seed++) {
    await play(seed, 80, (_, __, run) => (run(), []));
    const was = S.workspace();
    // Of a session no window shows, the tab shown last may be closed since. Any of its tabs is as good. And
    // the names of panes that were closed are not needed any more.
    const plain = JSON.parse(JSON.stringify({ ...was, sessions: was.sessions.map((s) => ({ ...s, active: s.tabs.some((t) => t.id === s.active) ? s.active : s.tabs[0].id, tabs: s.tabs.map((t) => ({ ...t, titles: Object.fromEntries(Object.entries(t.titles ?? {}).filter(([p]) => t.pages[p])), kept: Object.fromEntries(Object.entries(t.kept ?? {}).filter(([p]) => t.pages[p])) })) })) }));
    const is = repair(plain);
    // What says nothing is not kept: no floats, nothing raised.
    const bare = (x: unknown) => JSON.stringify(x, (key, v) => (key === "raised" || (key === "floats" && !v.length) || ((key === "titles" || key === "kept") && !Object.keys(v).length) || key === "place" || key === "next" ? undefined : v));
    const sorted = (x: unknown): unknown => (Array.isArray(x) ? x.map(sorted) : x && typeof x === "object" ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, v]) => [k, sorted(v)])) : x);
    expect([seed, bare(sorted(is))]).toEqual([seed, bare(sorted(plain))]);
    S.reset(is);
    expect([seed, wrongs()]).toEqual([seed, []]);
  }
});
