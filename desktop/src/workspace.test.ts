import { expect, test } from "nsh/test";
import * as W from "./workspace";

const on = (ws: W.Workspace): W.Change => ({ ws, sizes: {}, left: [], undo: [], then: [], front: () => {} });
const after = <A extends unknown[]>(ws: W.Workspace, f: (c: W.Change, ...a: A) => unknown, ...a: A) => {
  const c = on(ws);
  f(c, ...a);
  return c;
};
const w = "main";
const desk = () => {
  const c = on(W.blank());
  W.sessionOn(c, w, "a:1");
  W.newTab(c, w);
  W.splitFocused(c, w, "right");
  return c.ws;
};

test("each action says what is to move with it, and nothing else does", () => {
  const ws = desk();
  const [first, second] = W.session(ws, w).tabs.map((t) => t.id);
  const pane = W.tab(ws, w).focus;
  const says = (c: W.Change) => [c.panes && "panes", c.bars && "bars", c.entering && `pane from ${c.entering.dir}`, c.enteringTab && "tab", c.ghost && "ghost", c.left.length && "session"].filter(Boolean).join(", ");
  const moves = {
    focus: says(after(ws, W.focusStep, w, 1)),
    resize: says(after(ws, W.resize, w, "", { x: 0, y: 0, w: 1600, h: 900 }, 0.3)),
    rename: says(after(ws, W.renamePane, w, pane, "Log")),
    split: says(after(ws, W.splitFocused, w, "down")),
    close: says(after(ws, W.closeFocused, w)),
    float: says(after(ws, W.toggleFloat, w)),
    zoom: says(after(ws, W.toggleZoom, w)),
    drop: says(after(ws, W.drop, w, pane, W.allPanes(W.tab(ws, w))[0], "swap")),
    newTab: says(after(ws, W.newTab, w)),
    closeTab: says(after(ws, W.closeTab, w)),
    moveTab: says(after(ws, W.moveTab, w, 0, 1)),
    show: says(after(ws, W.selectTab, w, 0)),
    merge: says(after(ws, W.mergeTab, w, first)),
    toTab: says(after(ws, W.moveToTab, w, pane, first)),
    toWindow: says(after(ws, W.tabToWindow, w, second)),
    newSession: says(after(ws, W.newSession, w, "aside")),
    style: says(after(ws, W.setStyle, "sidebar")),
    sidebar: says(after(after(ws, W.setStyle, "sidebar").ws, W.toggleSidebar)),
  };
  expect(moves).toEqual({
    focus: "",
    resize: "",
    rename: "",
    split: "panes, pane from down",
    close: "panes",
    float: "panes, ghost",
    zoom: "panes",
    drop: "panes",
    newTab: "bars, tab",
    closeTab: "bars",
    moveTab: "bars",
    show: "",
    merge: "panes, bars, pane from right",
    toTab: "panes",
    toWindow: "bars",
    newSession: "session",
    style: "",
    sidebar: "panes",
  });
});

test("an action with nothing to do leaves the workspace the same object", () => {
  const ws = desk();
  const [pane] = W.allPanes(W.tab(after(ws, W.selectTab, w, 0).ws, w));
  for (const c of [after(ws, W.focus, w, W.tab(ws, w).focus), after(ws, W.selectTab, w, 1), after(ws, W.closeWindow, w), after(ws, W.closeSession, w), after(ws, W.moveTab, w, 1, 1), after(ws, W.drop, w, pane, pane, "left"), after(ws, W.restoreTab, w, "t1")])
    expect([c.ws === ws, c.undo.length, !!c.panes, !!c.bars]).toEqual([true, 0, false, false]);
});

test("a session closed comes back in the window that closed it, or, that being gone, in the one that asks", () => {
  const with2 = after(desk(), W.newWindow, w).ws;
  const other = with2.windows[1].id;
  const { ws, undo } = after(after(with2, W.newSession, other, "aside", "a:1").ws, W.closeSession, other);
  const back = after(ws, undo[0], w).ws;
  expect([W.session(back, w).name, W.session(back, other).name]).toEqual(["tau", "aside"]);
  const alone = { ...ws, windows: ws.windows.filter((x) => x.id === w) };
  expect(W.session(after(alone, undo[0], w).ws, w).name).toBe("aside");
});

const floating = () => {
  let ws = desk();
  for (const _ of [1, 2]) ws = after(after(ws, W.toggleFloat, w).ws, W.focus, w, W.allPanes(W.tab(ws, w))[0]).ws;
  ws = after(ws, W.splitFocused, w, "right").ws;
  ws = after(ws, W.toggleFloat, w).ws;
  return after(ws, W.focus, w, W.allPanes(W.tab(ws, w))[0]).ws;
};
const shape = (t: W.Tab) => ({ tree: t.tree, floats: (t.floats ?? []).map((f) => f.pane), focus: t.focus, views: Object.keys(t.views).sort() });
const sound = (ws: W.Workspace) => {
  for (const t of ws.sessions.flatMap((s) => s.tabs)) {
    const panes = W.allPanes(t);
    expect([new Set(panes).size, panes.includes(t.focus), Object.keys(t.views).sort()]).toEqual([panes.length, true, [...panes].sort()]);
  }
};

test("a docked pane trades places with docked ones only, not with one that floats nearer or larger", () => {
  const c = on(after(W.blank(), W.sessionOn, w, "a:1").ws);
  const [left] = W.allPanes(W.tab(c.ws, w));
  W.splitFocused(c, w, "down");
  const below = W.tab(c.ws, w).focus;
  W.focus(c, w, left);
  W.splitFocused(c, w, "right");
  W.splitFocused(c, w, "right");
  W.toggleFloat(c, w);
  const float = W.tab(c.ws, w).focus;
  W.focus(c, w, below);
  const { ws } = after(c.ws, W.moveFocused, w, "up");
  sound(ws);
  expect([W.floatOf(W.tab(ws, w), float)?.pane, W.tab(ws, w).focus]).toEqual([float, below]);
  expect(W.tab(ws, w).tree).not.toEqual(W.tab(c.ws, w).tree);
});

test("as the last docked pane leaves, the topmost that floats takes its place; undone, all is as it was", () => {
  const ws = floating();
  const was = shape(W.tab(ws, w));
  const [docked, under, top] = [...W.allPanes(W.tab(ws, w))];
  expect(was.floats).toEqual([under, top]);
  const closed = after(ws, W.closeFocused, w);
  expect(shape(W.tab(closed.ws, w))).toEqual({ tree: { kind: "pane", id: top }, floats: [under], focus: top, views: [top, under].sort() });
  const back = after(closed.ws, closed.undo[0], w).ws;
  expect(shape(W.tab(back, w))).toEqual(was);
  expect(W.tab(back, w).floats).toEqual(W.tab(ws, w).floats);
  const [first] = W.session(ws, w).tabs.map((t) => t.id);
  const moved = after(ws, W.moveToTab, w, docked, first).ws;
  expect(shape(W.tab(moved, w)).tree).toEqual({ kind: "pane", id: top });
  const apart = after(ws, W.paneToTab, w).ws;
  expect(W.session(apart, w).tabs.map((t) => W.allPanes(t).length)).toEqual([1, 2, 1]);
  for (const x of [closed.ws, back, moved, apart]) sound(x);
});

test("a chat picked in a docked page while it floats over it already: the page was not needed", () => {
  const ws = floating();
  const t = W.tab(ws, w);
  const top = t.floats!.at(-1)!.pane;
  const chat: W.ViewInfo = { id: "chat", kind: "chat", title: "Chat", detail: "" };
  const with1 = after(after(ws, W.openIn, w, chat, top).ws, W.focus, w, t.focus).ws;
  const { ws: is } = after(with1, W.bring, w, chat, "a:1");
  sound(is);
  expect([W.session(is, w).tabs.length, W.tab(is, w).focus, W.viewOf(is, W.tab(is, w), top)?.id]).toEqual([2, top, "chat"]);
});

test("a window that showed a tab alone, as another did, is opened again all the same", () => {
  let ws = after(desk(), W.newTab, w).ws;
  const [first, second] = W.session(ws, w).tabs.map((t) => t.id);
  ws = after(ws, W.tabToWindow, w, first).ws;
  ws = after(ws, W.tabToWindow, w, second).ws;
  const [, one, two] = ws.windows.map((x) => x.id);
  ws = after(ws, W.show, two, W.session(ws, two).id, first).ws;
  const closed = after(ws, W.closeWindow, one);
  expect(after(closed.ws, closed.undo[0], w).ws.windows.map((x) => x.id).sort()).toEqual([w, one, two].sort());
});

test("on no server a new tab is not begun, nor its page made", () => {
  const ws = W.blank();
  expect(after(ws, W.newTab, w).ws).toBe(ws);
});
