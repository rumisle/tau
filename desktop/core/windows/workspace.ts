// What is open and where: windows show sessions, sessions have tabs, tabs have panes, and each pane shows a page. Plain
// functions over plain data; state.ts applies them, and extensions draw it. Actions take the ID of the window they
// happen in, and modify a `Change`.

import type { Page } from "../contract";
import * as T from "./tree";
import type { Dir, Place, Rect, Tree } from "./tree";

export type { Page } from "../contract";
export const same = (a: Page | undefined, b: Page | undefined) => !!a && !!b && a.kind === b.kind && a.key === b.key;
/** The page of a new tab or pane, which gives way to what is picked in it. */
export const NEW = "new";

export interface Tab {
  id: string;
  tree: Tree;
  focus: string;
  zoom: string | null;
  /** Drawn above the others while panes move. At rest they do not overlap. */
  raised?: string | null;
  /** By pane. */
  pages: Record<string, Page>;
  floats?: Float[];
  title?: string;
  titles?: Record<string, string>;
  /** What layouts keep with a pane, each by a name of its own, such as how wide its column is. */
  kept?: Record<string, Record<string, unknown>>;
  /** Its pages tell of nothing new. */
  muted?: true;
  /** The tab it was opened from. Closing it returns there, unless another tab was visited in between. */
  opener?: string;
}

/** `frame` is relative to the window's size. `place` is where it was docked. */
export interface Float {
  pane: string;
  frame: Rect;
  place: Place | null;
}

export interface Session {
  id: string;
  name: string;
  tabs: Tab[];
  /** The tab shown last, for a window that comes to this session. */
  active: string;
}

/** `alone`: a window for one tab, without a tab bar. The other windows show that tab greyed out. */
export interface Win {
  id: string;
  session: string;
  tab: string;
  /** The previous session, to return to when this one closes. */
  before?: string;
  alone?: boolean;
  at?: Point;
}
type Point = { x: number; y: number };

export interface Workspace {
  sessions: Session[];
  windows: Win[];
  /** For the next ID. */
  next: number;
}

export function blank(): Workspace {
  const t: Tab = { id: "t1", tree: T.pane("p1"), focus: "p1", zoom: null, pages: { p1: { kind: NEW, key: "n1" } } };
  return { sessions: [{ id: "s1", name: "tau", tabs: [t], active: "t1" }], windows: [{ id: "main", session: "s1", tab: "t1" }], next: 10 };
}

// --- Questions

export const win = (ws: Workspace, w: string) => ws.windows.find((x) => x.id === w) ?? ws.windows[0];
const sessionBy = (ws: Workspace, id: string) => ws.sessions.find((s) => s.id === id);
export const session = (ws: Workspace, w: string) => sessionBy(ws, win(ws, w).session)!;
export const tab = (ws: Workspace, w: string) => session(ws, w).tabs.find((t) => t.id === win(ws, w).tab) ?? session(ws, w).tabs[0];
export const allPanes = (t: Tab) => [...T.panes(t.tree), ...(t.floats ?? []).map((f) => f.pane)];
export const floatOf = (t: Tab, pane: string) => (t.floats ?? []).find((f) => f.pane === pane);
export const aloneElsewhere = (ws: Workspace, w: string, t: string) => ws.windows.find((x) => x.alone && x.tab === t && x.id !== w);
const paneOf = (t: Tab, page: Page) => Object.keys(t.pages).find((p) => same(t.pages[p], page));
const isNew = (t: Tab, pane = t.focus) => t.pages[pane]?.kind === NEW;
const comesTo = (s: Session) => (s.tabs.find((t) => t.id === s.active) ?? s.tabs[0]).id;
const inTree = (t: Tab) => (T.has(t.tree, t.focus) ? t.focus : T.panes(t.tree)[0]);

/** How the panes of a window stand, as whoever draws them says. With no more than the room, they tile it, as the tree says.
 * All but `shows` go by the tab they are given. */
export interface Layout {
  area: Rect;
  /** Where each docked pane is. */
  rects?: (t: Tab) => ReadonlyMap<string, Rect>;
  /** The pane that a direction leads to from the focused one, if not the nearest there. */
  next?: (t: Tab, dir: Dir) => string | undefined;
  /** The tree with the focused pane moved, if not in the place of the one there. */
  move?: (t: Tab, dir: Dir) => Tree | undefined;
  /** The tab as this layout can draw it: its tree, and what is kept with its panes. Asked after each change. */
  settle?: (t: Tab) => Tab;
  /** Whether a pane of the tab on screen is to be seen, for a layout that has more than fits. */
  shows?: (pane: string) => boolean;
}
/** By window. */
export type Layouts = Record<string, Layout | undefined>;
const areaOf = (c: Change, w: string): Rect => c.layouts[w]?.area ?? { x: 0, y: 0, w: 1600, h: 900 };
const docked = (c: Change, w: string, t: Tab): ReadonlyMap<string, Rect> => c.layouts[w]?.rects?.(t) ?? T.layout(t.tree, areaOf(c, w)).panes;
const samePanes = (a: Tree, b: Tree) => T.panes(a).sort().join() === T.panes(b).sort().join();
/** A tree from a layout, unless that lost a pane or has one twice. */
function sound(tree: Tree | undefined, was: Tree) {
  if (!tree || samePanes(tree, was)) return tree;
  console.error("A layout gave a tree with other panes. It is not used.");
}

export function floatRect(f: Float, a: Rect): Rect {
  const w = Math.min(a.w, Math.max(T.LEAST.row, f.frame.w * a.w));
  const h = Math.min(a.h, Math.max(T.LEAST.column, f.frame.h * a.h));
  const middle = f.frame.x + f.frame.w / 2;
  return {
    x: a.x + Math.min(a.w - w, Math.max(0, middle * a.w - w / 2)),
    y: a.y + Math.min(a.h - h, f.frame.y * a.h),
    w,
    h,
  };
}

export function mayMove(ws: Workspace, id: string, to: string) {
  const from = ws.sessions.find((s) => s.tabs.some((t) => t.id === id));
  const into = sessionBy(ws, to);
  return !!from && !!into && (from === into || from.tabs.length > 1);
}

const isBlank = (s: Session) => s.tabs.length === 1 && allPanes(s.tabs[0]).length === 1 && isNew(s.tabs[0]);
export const canClose = (ws: Workspace, w: string) => allPanes(tab(ws, w)).length > 1 || session(ws, w).tabs.length > 1 || !isBlank(session(ws, w)) || ws.sessions.length > 1;
export const canZoom = (ws: Workspace, w: string) => !!tab(ws, w).zoom || (T.panes(tab(ws, w).tree).length > 1 && !floatOf(tab(ws, w), tab(ws, w).focus));

const WORDS = [["amber", "quiet", "sunlit", "tidal", "eager", "misty"], ["forest", "dune", "basin", "harbor", "meadow", "ridge"]];
export function freshName(ws: Workspace): string {
  const taken = new Set(ws.sessions.map((s) => s.name));
  const all = WORDS[1].flatMap((b) => WORDS[0].map((a) => `${a}-${b}`));
  for (let n = 0; ; n++) {
    const name = all[(ws.next + n) % all.length] + (n < all.length ? "" : `-${Math.floor(n / all.length) + 1}`);
    if (!taken.has(name)) return name;
  }
}

// --- Changes

export type Undo = (c: Change, w: string) => void;

/** A change in progress, and its side effects, which state.ts carries out. */
export interface Change {
  ws: Workspace;
  layouts: Layouts;
  /** Whether panes and tab bars should animate. */
  panes?: true;
  bars?: true;
  entering?: { pane: string; dir: Dir };
  enteringTab?: string;
  /** A pane that just floated, and where it was. */
  ghost?: { pane: string; rect: Rect };
  /** Windows that changed session, with what they showed. */
  left: { w: string; session: Session; tab: string }[];
  undo: Undo[];
  /** Runs after the change. */
  then: (() => void)[];
  front: (w: string) => void;
}

export const newId = (c: Change, prefix: string) => {
  const { next } = c.ws;
  c.ws = { ...c.ws, next: next + 1 };
  return `${prefix}${next}`;
};

/** Every change to sessions and windows goes through here. It keeps each window on a tab that exists: a neighbour if
 * its own was closed, or `prefer`. A window of its own closes with its tab. */
function put(c: Change, change: Partial<Workspace>, prefer?: { w: string; tab: string }) {
  const before = c.ws;
  const next = { ...before, ...change };
  const windows = next.windows.flatMap((x): Win[] => {
    if (prefer && x.id === prefer.w) return [{ ...x, tab: prefer.tab }];
    const { tabs } = sessionBy(next, x.session)!;
    if (tabs.some((t) => t.id === x.tab)) return [x];
    if (x.alone && next.windows.length > 1) return [];
    const at = sessionBy(before, x.session)?.tabs.findIndex((t) => t.id === x.tab) ?? 0;
    return [{ ...x, alone: undefined, tab: tabs[Math.max(0, Math.min(at, tabs.length - 1))].id }];
  });
  c.ws = { ...next, windows };
}

const editSessionBy = (c: Change, id: string, f: (s: Session) => Session, prefer?: { w: string; tab: string }) => put(c, { sessions: c.ws.sessions.map((s) => (s.id === id ? f(s) : s)) }, prefer);
/** `shows`: the tab to select afterwards. */
function editSession(c: Change, w: string, f: (s: Session) => Session, shows?: string) {
  editSessionBy(c, win(c.ws, w).session, f, shows ? { w, tab: shows } : undefined);
  if (shows) remember(c, w);
}
function editTab(c: Change, w: string, f: (t: Tab) => Tab, moves = true) {
  const was = tab(c.ws, w);
  const is = f(was);
  if (is === was) return;
  if (moves) c.panes = true;
  editSession(c, w, (s) => ({ ...s, tabs: s.tabs.map((t) => (t.id === was.id ? is : t)) }));
}
const editTabById = (c: Change, w: string, id: string, f: (t: Tab) => Tab) => editSession(c, w, (s) => ({ ...s, tabs: s.tabs.map((t) => (t.id === id ? f(t) : t)) }));
const editWindow = (c: Change, w: string, f: (x: Win) => Win) => put(c, { windows: c.ws.windows.map((x) => (x.id === w ? f(x) : x)) });

function remember(c: Change, w: string) {
  const x = win(c.ws, w);
  editSessionBy(c, x.session, (s) => (s.active === x.tab ? s : { ...s, active: x.tab }));
}

function showIn(c: Change, w: string, session: string, tab: string) {
  const was = c.ws.windows.find((x) => x.id === w);
  if (was && was.session !== session) c.left.push({ w, session: sessionBy(c.ws, was.session)!, tab: was.tab });
  editWindow(c, w, (x) => ({ ...x, session, tab, before: x.session === session ? x.before : x.session }));
  remember(c, w);
}

function rects(c: Change, w: string, t: Tab) {
  const r = new Map(docked(c, w, t));
  for (const f of t.floats ?? []) r.set(f.pane, floatRect(f, areaOf(c, w)));
  return r;
}

const dock = (tree: Tree, pane: string, place: Place | null) => T.dock(tree, pane, place ?? { beside: [], dir: "right", ratio: 0.5 });

// --- Pages

const newPage = (c: Change): Page => ({ kind: NEW, key: newId(c, "n") });

/** Every page with another title by now. */
export function retitle(c: Change, titleOf: (page: Page) => string | undefined) {
  let any = false;
  const again = (page: Page) => {
    const title = titleOf(page);
    if (title === undefined || title === page.title) return page;
    any = true;
    return { ...page, title };
  };
  const sessions = c.ws.sessions.map((s) => ({ ...s, tabs: s.tabs.map((t) => ({ ...t, pages: Object.fromEntries(Object.entries(t.pages).map(([p, page]) => [p, again(page)])) })) }));
  if (any) c.ws = { ...c.ws, sessions };
}

/** One page instead of another, wherever that is: a new chat instead of the page it was written in. */
export function replacePage(c: Change, old: Page, page: Page) {
  c.ws = { ...c.ws, sessions: c.ws.sessions.map((s) => ({ ...s, tabs: s.tabs.map((t) => (Object.values(t.pages).some((p) => same(p, old)) ? { ...t, pages: Object.fromEntries(Object.entries(t.pages).map(([id, p]) => [id, same(p, old) ? page : p])) } : t)) })) };
}

// --- Panes

/** A pane that a zoomed one covers is seen again when the keyboard goes there. A layout of its own has room for both. */
export function focus(c: Change, w: string, pane: string) {
  const t = tab(c.ws, w);
  const covered = !!t.zoom && t.zoom !== pane && !floatOf(t, pane) && !c.layouts[w]?.rects;
  editTab(c, w, (t) => (t.focus === pane && !covered ? t : { ...t, focus: pane, ...(covered ? { zoom: null, raised: t.zoom! } : {}) }), covered);
}

export function splitFocused(c: Change, w: string, dir: Dir | "auto", page?: Page) {
  const t = tab(c.ws, w);
  if (floatOf(t, t.focus)) return;
  const r = rects(c, w, t).get(t.focus);
  const side: Dir = dir !== "auto" ? dir : r && r.h > r.w ? "down" : "right";
  const pane = newId(c, "p");
  const shown = page ?? newPage(c);
  c.entering = { pane, dir: side };
  editTab(c, w, (t) => ({ ...t, tree: T.split(t.tree, t.focus, pane, side), focus: pane, zoom: null, pages: { ...t.pages, [pane]: shown } }));
}

/** When the last docked pane leaves, the topmost floating one takes its place. */
function without(t: Tab, pane: string): Tab | null {
  const floats = (t.floats ?? []).filter((f) => f.pane !== pane);
  const top = floats.at(-1);
  const docked = floatOf(t, pane) ? t.tree : T.remove(t.tree, pane);
  if (!docked && !top) return null;
  const tree = docked ?? T.pane(top!.pane);
  const { [pane]: _, ...pages } = t.pages;
  return { ...t, tree, floats: docked ? floats : floats.slice(0, -1), focus: t.focus === pane ? T.panes(tree)[0] : t.focus, zoom: null, pages };
}

/** `also`: something more to undo with it. */
export function closeFocused(c: Change, w: string, also?: () => void) {
  const was = tab(c.ws, w);
  const rest = without(was, was.focus);
  if (!rest) return closeTab(c, w, was.id, also);
  c.undo.push(reopenPane(session(c.ws, w).id, was, also));
  const float = !!floatOf(was, was.focus);
  const beside = float ? undefined : T.placeOf(was.tree, was.focus)?.beside[0];
  editTab(c, w, () => ({ ...rest, focus: beside ?? rest.focus, zoom: float ? was.zoom : null }));
}
const reopenPane = (session: string, was: Tab, also?: () => void): Undo => {
  const pane = was.focus;
  const float = floatOf(was, pane);
  const place = T.placeOf(was.tree, pane);
  /** The floating pane that took its place. */
  const risen = was.tree.kind === "pane" && !float ? was.floats?.at(-1) : undefined;
  const back = (t: Tab): Partial<Tab> => {
    const floats = t.floats ?? [];
    if (float) return { floats: [...floats, float], raised: pane };
    if (risen && t.tree.kind === "pane" && t.tree.id === risen.pane) return { tree: was.tree, floats: [...floats, risen] };
    return { tree: dock(t.tree, pane, place) };
  };
  return (c, w) => {
    if (also) c.then.push(also);
    if (!sessionBy(c.ws, session)?.tabs.some((t) => t.id === was.id)) return;
    showIn(c, w, session, was.id);
    if (!float) c.entering = { pane, dir: place?.dir ?? "right" };
    editTab(c, w, (t) => ({ ...t, ...back(t), focus: pane, zoom: null, pages: { ...t.pages, [pane]: was.pages[pane] } }));
  };
};

export function focusDir(c: Change, w: string, dir: Dir) {
  const t = tab(c.ws, w);
  const { next } = c.layouts[w] ?? {};
  const to = next && !floatOf(t, t.focus) ? next(t, dir) : T.neighbor(rects(c, w, t), t.focus, dir);
  if (to && allPanes(t).includes(to)) focus(c, w, to);
}

export function focusStep(c: Change, w: string, step: 1 | -1) {
  const t = tab(c.ws, w);
  const order = allPanes(t);
  focus(c, w, order[(order.indexOf(t.focus) + step + order.length) % order.length]);
}

export function moveFocused(c: Change, w: string, dir: Dir) {
  const t = tab(c.ws, w);
  if (floatOf(t, t.focus)) return;
  const { move } = c.layouts[w] ?? {};
  if (move) {
    const tree = sound(move(t, dir), t.tree);
    return tree && editTab(c, w, (t) => ({ ...t, tree, zoom: null, raised: t.focus }));
  }
  const other = T.neighbor(docked(c, w, t), t.focus, dir);
  if (other) editTab(c, w, (t) => ({ ...t, tree: T.swap(t.tree, t.focus, other), zoom: null, raised: t.focus }));
}

export function toggleZoom(c: Change, w: string) {
  const t = tab(c.ws, w);
  if (floatOf(t, t.focus)) return;
  editTab(c, w, (t) => (T.panes(t.tree).length < 2 && !t.zoom ? t : { ...t, zoom: t.zoom === t.focus ? null : t.focus, raised: t.focus }));
}

export function drop(c: Change, w: string, pane: string, target: string, side: Dir | "swap") {
  const here = tab(c.ws, w);
  if (pane === target || floatOf(here, target) || !allPanes(here).includes(pane)) return;
  editTab(c, w, (t) => ({
    ...t,
    ...(floatOf(t, pane) && side !== "swap"
      ? { tree: T.split(t.tree, target, pane, side), floats: t.floats!.filter((f) => f.pane !== pane) }
      : floatOf(t, pane)
        ? { tree: T.swap(t.tree, target, pane), floats: t.floats!.map((f) => (f.pane === pane ? { ...f, pane: target } : f)) }
        : { tree: side === "swap" ? T.swap(t.tree, pane, target) : T.move(t.tree, pane, target, side) }),
    focus: pane,
    zoom: null,
    raised: pane,
  }));
}

/** The window stays on this tab, unless that was its last pane. */
export function moveToTab(c: Change, w: string, pane: string, target: string) {
  const from = tab(c.ws, w);
  const to = session(c.ws, w).tabs.find((t) => t.id === target);
  if (!to || to.id === from.id || !allPanes(from).includes(pane)) return;
  const left = without(from, pane);
  const moved: Tab = { ...to, tree: T.split(to.tree, inTree(to), pane, "right"), focus: pane, zoom: null, pages: { ...to.pages, [pane]: from.pages[pane] }, ...along(from, to, pane) };
  c.panes = true;
  editSession(c, w, (s) => ({ ...s, tabs: s.tabs.flatMap((t) => (t.id === to.id ? moved : t.id === from.id ? (left ?? []) : t)) }), left ? undefined : to.id);
}

export function mergeTab(c: Change, w: string, id: string, side: Dir = "right", target?: string) {
  const to = tab(c.ws, w);
  const from = session(c.ws, w).tabs.find((t) => t.id === id);
  if (!from || from.id === to.id) return;
  const merged: Tab = {
    ...to,
    tree: T.graft(to.tree, target ?? inTree(to), from.tree, side),
    floats: [...(to.floats ?? []), ...(from.floats ?? [])],
    focus: from.focus,
    zoom: null,
    pages: { ...to.pages, ...from.pages },
    titles: { ...to.titles, ...from.titles },
    ...(from.kept ? { kept: { ...to.kept, ...from.kept } } : {}),
  };
  c.bars = true;
  c.panes = true;
  c.entering = { pane: from.focus, dir: side };
  editSession(c, w, (s) => ({ ...s, tabs: s.tabs.filter((t) => t.id !== from.id).map((t) => (t.id === to.id ? merged : t)) }));
}

export function paneToTab(c: Change, w: string) {
  const t = tab(c.ws, w);
  if (allPanes(t).length < 2) return;
  closeFocused(c, w);
  c.undo.pop();
  newTab(c, w, t.pages[t.focus]);
  editTab(c, w, (now) => ({ ...now, ...along(t, now, t.focus, now.focus) }), false);
}

export function balance(c: Change, w: string) {
  const along = (tree: Tree, axis: T.Axis): number => (tree.kind === "split" && tree.axis === axis ? along(tree.a, axis) + along(tree.b, axis) : 1);
  const even = (tree: Tree): Tree => (tree.kind === "pane" ? tree : { ...tree, ratio: along(tree.a, tree.axis) / (along(tree.a, tree.axis) + along(tree.b, tree.axis)), a: even(tree.a), b: even(tree.b) });
  editTab(c, w, (t) => ({ ...t, tree: even(t.tree), zoom: null }));
}

/** The docked panes in another order, or nested otherwise. */
export function arrange(c: Change, w: string, tree: Tree) {
  if (!samePanes(tree, tab(c.ws, w).tree)) throw new Error("Arranging can't add, remove or repeat a pane");
  editTab(c, w, (t) => ({ ...t, tree }));
}
/** After a change: the trees that show, as the layouts that draw them need them. */
export function settle(c: Change) {
  for (const { id } of c.ws.windows) {
    const { settle } = c.layouts[id] ?? {};
    const t = tab(c.ws, id);
    const is = settle?.(t);
    if (is && is !== t && sound(is.tree, t.tree)) editTab(c, id, (t) => ({ ...t, tree: is.tree, kept: is.kept }), is.tree !== t.tree);
  }
}

export const keptWith = (t: Tab, pane: string, name: string): unknown => t.kept?.[pane]?.[name];
/** By pane. It goes where the pane goes, and comes back with it when its closing is undone. */
export const keepWith = (c: Change, w: string, name: string, values: Record<string, unknown>) =>
  editTab(c, w, (t) => ({ ...t, kept: { ...t.kept, ...Object.fromEntries(Object.entries(values).map(([pane, value]) => [pane, { ...t.kept?.[pane], [name]: value }])) } }), false);
/** What a pane takes along to another tab, where it may have another name. */
function along(from: Tab, to: Tab, pane: string, as = pane): Partial<Tab> {
  const [title, kept] = [from.titles?.[pane], from.kept?.[pane]];
  return { ...(title ? { titles: { ...to.titles, [as]: title } } : {}), ...(kept ? { kept: { ...to.kept, [as]: kept } } : {}) };
}

export const resize = (c: Change, w: string, path: string, span: Rect, ratio: number) => editTab(c, w, (t) => ({ ...t, tree: T.setRatio(t.tree, path, T.clampRatio(t.tree, path, span, ratio)) }), false);

const FLOAT_WIDTH = 0.55;
/** The size is relative to the window, at the pane's own height. */
export function toggleFloat(c: Change, w: string) {
  const t = tab(c.ws, w);
  const f = floatOf(t, t.focus);
  if (f) return editTab(c, w, (t) => ({ ...t, tree: dock(t.tree, f.pane, f.place), floats: t.floats!.filter((x) => x !== f), raised: f.pane }));
  const tree = T.remove(t.tree, t.focus);
  if (!tree) return;
  const a = areaOf(c, w);
  const r = rects(c, w, t).get(t.focus)!;
  const frame = { x: (1 - FLOAT_WIDTH) / 2, y: (r.y - a.y) / a.h, w: FLOAT_WIDTH, h: r.h / a.h };
  c.ghost = { pane: t.focus, rect: r };
  editTab(c, w, (t) => ({ ...t, tree, zoom: null, floats: [...(t.floats ?? []), { pane: t.focus, frame, place: T.placeOf(t.tree, t.focus) }], raised: t.focus }));
}

export function renamePane(c: Change, w: string, pane: string, title: string | null) {
  editTab(c, w, (t) => {
    const { [pane]: _, ...rest } = t.titles ?? {};
    return { ...t, titles: title?.trim() ? { ...rest, [pane]: title.trim() } : rest };
  }, false);
}

// --- Tabs

export const renameTab = (c: Change, w: string, id: string, title: string | null) => editTabById(c, w, id, (t) => ({ ...t, title: title?.trim() || undefined }));

export const toggleMute = (c: Change, w: string, id: string) => editTabById(c, w, id, (t) => ({ ...t, muted: t.muted ? undefined : true }));

/** A window of its own cannot have more tabs, so another window of the session takes it. */
function windowForTabs(c: Change, w: string): string {
  const x = win(c.ws, w);
  if (!x.alone) return w;
  const other = c.ws.windows.find((y) => !y.alone && y.session === x.session)?.id;
  if (other) c.then.push(() => c.front(other));
  else editWindow(c, x.id, (x) => ({ ...x, alone: undefined }));
  return other ?? w;
}

export function newTab(c: Change, w: string, page?: Page) {
  w = windowForTabs(c, w);
  const pane = newId(c, "p");
  const after = win(c.ws, w).tab;
  const t: Tab = { id: newId(c, "t"), tree: T.pane(pane), focus: pane, zoom: null, pages: { [pane]: page ?? newPage(c) }, opener: after };
  c.enteringTab = t.id;
  c.bars = true;
  editSession(c, w, (s) => ({ ...s, tabs: s.tabs.toSpliced(s.tabs.findIndex((x) => x.id === after) + 1, 0, t) }), t.id);
}

export function newTabIn(c: Change, w: string, id: string) {
  selectSession(c, w, id);
  newTab(c, w);
}

const reopenTab = (session: string, at: number, was: Tab, also?: () => void): Undo => (c, w) => {
  if (also) c.then.push(also);
  if (!sessionBy(c.ws, session)) return;
  c.enteringTab = was.id;
  c.bars = true;
  editSessionBy(c, session, (s) => ({ ...s, tabs: s.tabs.toSpliced(at, 0, was) }));
  showIn(c, w, session, was.id);
};

/** Selects the tab it was opened from, else the next one. Closing the last tab leaves a new page, and closing that
 * closes the session. */
export function closeTab(c: Change, w: string, id = tab(c.ws, w).id, also?: () => void) {
  const s = session(c.ws, w);
  const at = s.tabs.findIndex((t) => t.id === id);
  if (s.tabs.length < 2) {
    if (isBlank(s)) return closeSession(c, w, s.id);
    newTab(c, w);
  }
  c.undo.push(reopenTab(s.id, at, s.tabs[at], also));
  const tabs = session(c.ws, w).tabs.filter((t) => t.id !== id);
  const back = tabs.find((t) => t.id === s.tabs[at].opener);
  const shown = tab(c.ws, w).id === id && !win(c.ws, w).alone ? (back ?? tabs[Math.min(at, tabs.length - 1)]).id : undefined;
  c.bars = true;
  editSession(c, w, (s) => ({ ...s, tabs }), shown);
}

export function closeTabIn(c: Change, w: string, id: string, t: string) {
  if (win(c.ws, w).session === id) return closeTab(c, w, t);
  const s = sessionBy(c.ws, id);
  if (!s) return;
  if (s.tabs.length < 2) return closeSession(c, w, id);
  const at = s.tabs.findIndex((x) => x.id === t);
  c.undo.push(reopenTab(id, at, s.tabs[at]));
  editSessionBy(c, id, (s) => ({ ...s, tabs: s.tabs.filter((x) => x.id !== t) }));
}

export function closeOtherTabs(c: Change, w: string, id = tab(c.ws, w).id) {
  const { id: of, tabs: was } = session(c.ws, w);
  if (was.length < 2) return;
  c.bars = true;
  editSession(c, w, (s) => ({ ...s, tabs: s.tabs.filter((t) => t.id === id) }), id);
  // The tab that stayed may have changed or moved since.
  const back = (now: Tab[]) => [...was.flatMap((t) => now.find((x) => x.id === t.id) ?? (t.id === id ? [] : t)), ...now.filter((t) => !was.some((x) => x.id === t.id))];
  c.undo.push((c) => {
    c.bars = true;
    editSessionBy(c, of, (s) => ({ ...s, tabs: back(s.tabs) }));
  });
}

export function show(c: Change, w: string, session: string, to: string) {
  // Visiting another tab ends the link to its opener.
  if (tab(c.ws, w).opener && tab(c.ws, w).id !== to) editTab(c, w, ({ opener: _, ...t }) => t, false);
  showIn(c, w, session, to);
}

export function selectTab(c: Change, w: string, index: number) {
  const s = session(c.ws, w);
  const t = s.tabs[Math.min(index, s.tabs.length - 1)];
  if (t && t.id !== tab(c.ws, w).id && !win(c.ws, w).alone) show(c, w, s.id, t.id);
}

export function stepTab(c: Change, w: string, step: 1 | -1) {
  const { tabs } = session(c.ws, w);
  selectTab(c, w, (tabs.findIndex((t) => t.id === tab(c.ws, w).id) + step + tabs.length) % tabs.length);
}

export function moveTab(c: Change, w: string, from: number, to: number) {
  if (from === to) return;
  c.bars = true;
  editSession(c, w, (s) => ({ ...s, tabs: s.tabs.toSpliced(from, 1).toSpliced(to, 0, s.tabs[from]) }));
}
export function moveTabBy(c: Change, w: string, id: string, step: 1 | -1) {
  const { tabs } = session(c.ws, w);
  const at = tabs.findIndex((t) => t.id === id);
  if (at >= 0 && at + step >= 0 && at + step < tabs.length) moveTab(c, w, at, at + step);
}

export function moveTabToSession(c: Change, id: string, to: string, before?: string) {
  const t = c.ws.sessions.flatMap((s) => s.tabs).find((x) => x.id === id);
  if (!t || id === before || !mayMove(c.ws, id, to)) return;
  c.bars = true;
  put(c, {
    sessions: c.ws.sessions.map((s) => {
      const tabs = s.tabs.filter((x) => x !== t);
      if (s.id !== to) return tabs.length === s.tabs.length ? s : { ...s, tabs, active: s.active === id ? tabs[0].id : s.active };
      const at = tabs.findIndex((x) => x.id === before);
      return { ...s, tabs: tabs.toSpliced(at < 0 ? tabs.length : at, 0, t) };
    }),
    windows: c.ws.windows.map((x) => (x.tab === id ? { ...x, session: to } : x)),
  });
}

// --- Sessions

export function renameSession(c: Change, w: string, name: string) {
  const n = name.trim();
  if (n) editSession(c, w, (s) => ({ ...s, name: n }));
}

export function selectSession(c: Change, w: string, id: string) {
  const s = sessionBy(c.ws, id);
  if (s && win(c.ws, w).session !== id) showIn(c, w, s.id, comesTo(s));
}

export function newSession(c: Change, w: string, name: string) {
  const pane = newId(c, "p");
  const t: Tab = { id: newId(c, "t"), tree: T.pane(pane), focus: pane, zoom: null, pages: { [pane]: newPage(c) } };
  const s: Session = { id: newId(c, "s"), name, tabs: [t], active: t.id };
  put(c, { sessions: [...c.ws.sessions, s] });
  showIn(c, w, s.id, t.id);
}

/** Windows return to their previous session, else to a neighbour. */
export function closeSession(c: Change, w: string, id = win(c.ws, w).session) {
  const all = c.ws.sessions;
  const at = all.findIndex((s) => s.id === id);
  if (at < 0 || all.length < 2) return;
  const was = all[at];
  c.undo.push((c, asked) => {
    put(c, { sessions: c.ws.sessions.toSpliced(at, 0, was) });
    showIn(c, c.ws.windows.some((x) => x.id === w) ? w : asked, was.id, comesTo(was));
  });
  const nextOf = (x: Win) => all.find((s) => s.id === x.before && s.id !== id) ?? all[at > 0 ? at - 1 : 1];
  const next = nextOf(win(c.ws, w));
  for (const x of c.ws.windows) if (x.session === id) c.left.push({ w: x.id, session: was, tab: x.tab });
  const windows = c.ws.windows.filter((x) => !(x.session === id && x.alone)).map((x) => (x.session === id ? { ...x, session: nextOf(x).id, tab: comesTo(nextOf(x)), before: undefined } : x));
  put(c, { sessions: all.filter((s) => s.id !== id), windows: windows.length ? windows : [{ id: "main", session: next.id, tab: comesTo(next) }] });
}

// --- Windows

const CASCADE = 22;
const cascade = (from?: Point) => (from ? { x: from.x + CASCADE, y: from.y + CASCADE } : undefined);

export function newWindow(c: Change, w: string, from?: Point) {
  const x = win(c.ws, w);
  put(c, { windows: [...c.ws.windows, { id: newId(c, "w"), session: x.session, tab: x.alone ? comesTo(session(c.ws, w)) : x.tab, at: cascade(from) }] });
}

/** `stay`: keep showing the card that says where the tab went. */
export function tabToWindow(c: Change, w: string, tabId = tab(c.ws, w).id, place: { at?: Point; from?: Point; stay?: boolean } = {}) {
  const s = session(c.ws, w);
  if (s.tabs.length < 2 || win(c.ws, w).alone || aloneElsewhere(c.ws, w, tabId)) return;
  const at = s.tabs.findIndex((t) => t.id === tabId);
  const rest = [...s.tabs.slice(at + 1), ...s.tabs.slice(0, at).reverse()].find((t) => !aloneElsewhere(c.ws, w, t.id));
  const own: Win = { id: newId(c, "w"), session: s.id, tab: tabId, alone: true, at: place.at ?? cascade(place.from) };
  c.bars = true;
  put(c, { windows: [...c.ws.windows.map((x) => (x.id === w && x.tab === tabId && rest && !place.stay ? { ...x, tab: rest.id } : x)), own] });
}

export function restoreTab(c: Change, w: string, t: string) {
  const other = aloneElsewhere(c.ws, w, t);
  if (other) closeWindow(c, other.id);
}

export function leaveCard(c: Change, w: string) {
  const s = session(c.ws, w);
  const at = s.tabs.findIndex((t) => t.id === tab(c.ws, w).id);
  const next = [...s.tabs.slice(0, at).reverse(), ...s.tabs.slice(at + 1)].find((t) => !aloneElsewhere(c.ws, w, t.id));
  if (next) showIn(c, w, s.id, next.id);
}

export function closeWindow(c: Change, w: string) {
  if (c.ws.windows.length < 2) return;
  c.bars = true;
  const was = win(c.ws, w);
  const twin = aloneElsewhere(c.ws, was.id, was.tab)?.id;
  c.undo.push((c) => {
    const s = sessionBy(c.ws, was.session);
    const own = was.alone ? aloneElsewhere(c.ws, was.id, was.tab)?.id : undefined;
    if (!s || (own && own !== twin)) return;
    // With its old ID it reopens in the same place.
    const name = c.ws.windows.some((x) => x.id === was.id) ? newId(c, "w") : was.id;
    put(c, { windows: [...c.ws.windows, { ...was, id: name, tab: s.tabs.some((t) => t.id === was.tab) ? was.tab : comesTo(s) }] });
  });
  put(c, { windows: c.ws.windows.filter((x) => x.id !== w) });
}

// --- Opening a page

const fill = (c: Change, w: string, page: Page) => editTab(c, w, (t) => ({ ...t, pages: { ...t.pages, [t.focus]: page } }), false);

/** On a side of a pane. */
export function openAt(c: Change, w: string, page: Page, target: string, side: Dir) {
  const t = tab(c.ws, w);
  const pane = paneOf(t, page);
  if (pane) return drop(c, w, pane, target, side);
  if (floatOf(t, target) || !allPanes(t).includes(target)) return;
  focus(c, w, target);
  splitFocused(c, w, side, page);
}

/** In a pane, in place of what is there. */
export function openIn(c: Change, w: string, page: Page, pane: string) {
  const t = tab(c.ws, w);
  const there = paneOf(t, page);
  if (!there && !allPanes(t).includes(pane)) return;
  focus(c, w, there ?? pane);
  if (!there) fill(c, w, page);
}

/** As a tab of a session, before the tab `before`, or the last. */
export function tabFor(c: Change, w: string, page: Page, id = session(c.ws, w).id, before?: string) {
  const s = sessionBy(c.ws, id);
  if (!s) return;
  const there = s.tabs.find((t) => paneOf(t, page));
  selectSession(c, w, id);
  if (there) showIn(c, w, id, there.id);
  else newTab(c, w, page);
  const t = tab(c.ws, w).id;
  c.bars = true;
  editSession(c, w, (s) => {
    if (before === t) return s;
    const rest = s.tabs.filter((x) => x.id !== t);
    const at = rest.findIndex((x) => x.id === before);
    return { ...s, tabs: rest.toSpliced(at < 0 ? rest.length : at, 0, s.tabs.find((x) => x.id === t)!) };
  });
}

export function openBeside(c: Change, w: string, page: Page) {
  const t = tab(c.ws, w);
  const pane = paneOf(t, page);
  if (pane) return focus(c, w, pane);
  // One that floats has nothing beside it.
  if (floatOf(t, t.focus)) focus(c, w, inTree(t));
  splitFocused(c, w, "right", page);
}

/** Where it is open in this session. Else in the new page that is there, or in a tab of its own. */
export function bring(c: Change, w: string, page: Page) {
  const holding = () => [tab(c.ws, w), ...session(c.ws, w).tabs].find((t) => paneOf(t, page));
  if (holding()?.id !== tab(c.ws, w).id && !isNew(tab(c.ws, w))) w = windowForTabs(c, w);
  const here = tab(c.ws, w);
  const t = holding();
  if (t && isNew(here) && allPanes(here).length > 1) {
    // A new pane beside others was opened for this page: it moves there, or the pane goes if it is in this tab.
    if (t.id === here.id) {
      closeFocused(c, w);
      c.undo.pop();
      focus(c, w, paneOf(t, page)!);
    } else {
      c.bars = true;
      editSession(c, w, (s) => ({ ...s, tabs: s.tabs.flatMap((x) => (x.id === t.id ? (without(x, paneOf(x, page)!) ?? []) : x)) }));
      fill(c, w, page);
    }
  } else if (t) {
    showIn(c, w, session(c.ws, w).id, t.id);
    focus(c, w, paneOf(t, page)!);
  } else if (isNew(here)) fill(c, w, page);
  else newTab(c, w, page);
}

/** For where no tabs are seen: a page takes the place of the one before it, unless that has others beside it. */
export function visit(c: Change, w: string, page: Page) {
  const here = tab(c.ws, w);
  if (allPanes(here).length > 1 || session(c.ws, w).tabs.some((t) => paneOf(t, page))) return bring(c, w, page);
  fill(c, w, page);
}

// --- Read from storage

const isRecord = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);
const isId = (x: unknown): x is string => typeof x === "string" && x !== "";
const listOf = (x: unknown) => (Array.isArray(x) ? x.filter(isRecord) : []);
const isNumber = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x);

/** Whatever was kept, as a workspace that holds together: what can be used of it stays, and what can't is left out. */
export function repair(kept: unknown): Workspace {
  if (!isRecord(kept)) return blank();
  const taken = new Set<string>();
  /** Each ID once. */
  const fresh = (x: unknown): x is string => isId(x) && !taken.has(x) && (taken.add(x), true);
  const pageOf = (x: unknown): Page | undefined => (isRecord(x) && isId(x.kind) && isId(x.key) ? { kind: x.kind, key: x.key, ...(typeof x.title === "string" ? { title: x.title } : {}) } : undefined);
  const treeOf = (x: unknown, pages: Record<string, unknown>): Tree | null => {
    if (!isRecord(x)) return null;
    if (x.kind === "pane") return isId(x.id) && pageOf(pages[x.id]) && fresh(x.id) ? T.pane(x.id) : null;
    const [a, b] = [treeOf(x.a, pages), treeOf(x.b, pages)];
    if (!a || !b) return a ?? b;
    return { kind: "split", axis: x.axis === "column" ? "column" : "row", ratio: isNumber(x.ratio) ? Math.min(0.95, Math.max(0.05, x.ratio)) : 0.5, a, b };
  };
  const floatFrom = (x: Record<string, unknown>, pages: Record<string, unknown>): Float[] => {
    const f = x.frame;
    if (!isId(x.pane) || !pageOf(pages[x.pane]) || !isRecord(f) || ![f.x, f.y, f.w, f.h].every(isNumber) || !fresh(x.pane)) return [];
    const p = x.place;
    const place = isRecord(p) && Array.isArray(p.beside) && p.beside.every(isId) && isNumber(p.ratio) && ["left", "right", "up", "down"].includes(p.dir as string) ? (p as unknown as Place) : null;
    return [{ pane: x.pane, frame: f as unknown as Rect, place }];
  };
  const tabOf = (x: Record<string, unknown>): Tab[] => {
    if (!isId(x.id) || taken.has(x.id)) return [];
    const kept = isRecord(x.pages) ? x.pages : {};
    let tree = treeOf(x.tree, kept);
    let floats = listOf(x.floats).flatMap((f) => floatFrom(f, kept));
    if (!tree && floats.length) [tree, floats] = [T.pane(floats.at(-1)!.pane), floats.slice(0, -1)];
    if (!tree || !fresh(x.id)) return [];
    const panes = [...T.panes(tree), ...floats.map((f) => f.pane)];
    const titles = isRecord(x.titles) ? Object.fromEntries(Object.entries(x.titles).filter(([p, title]) => panes.includes(p) && isId(title))) : {};
    const own = isRecord(x.kept) ? Object.fromEntries(Object.entries(x.kept).filter((e): e is [string, Record<string, unknown>] => panes.includes(e[0]) && isRecord(e[1]))) : {};
    return [{
      id: x.id,
      tree,
      focus: isId(x.focus) && panes.includes(x.focus) ? x.focus : panes[0],
      zoom: isId(x.zoom) && T.has(tree, x.zoom) ? x.zoom : null,
      pages: Object.fromEntries(panes.map((p) => [p, pageOf(kept[p])!])),
      ...(floats.length ? { floats } : {}),
      ...(isId(x.title) ? { title: x.title } : {}),
      ...(Object.keys(titles).length ? { titles: titles as Record<string, string> } : {}),
      ...(Object.keys(own).length ? { kept: own } : {}),
      ...(isId(x.opener) ? { opener: x.opener } : {}),
      ...(x.muted === true ? { muted: true } : {}),
    }];
  };
  const sessions = listOf(kept.sessions).flatMap((x): Session[] => {
    if (!isId(x.id) || taken.has(x.id)) return [];
    const tabs = listOf(x.tabs).flatMap(tabOf);
    if (!tabs.length || !fresh(x.id)) return [];
    return [{ id: x.id, name: isId(x.name) ? x.name : "tau", tabs, active: tabs.some((t) => t.id === x.active) ? (x.active as string) : tabs[0].id }];
  });
  if (!sessions.length) return blank();
  const windows = listOf(kept.windows).flatMap((x): Win[] => {
    const s = sessions.find((s) => s.id === x.session);
    const has = s?.tabs.some((t) => t.id === x.tab);
    if (!s || (x.alone && !has) || !fresh(x.id)) return [];
    const at = isRecord(x.at) && isNumber(x.at.x) && isNumber(x.at.y) ? { x: x.at.x, y: x.at.y } : undefined;
    return [{ id: x.id, session: s.id, tab: has ? (x.tab as string) : comesTo(s), ...(isId(x.before) ? { before: x.before } : {}), ...(x.alone ? { alone: true } : {}), ...(at ? { at } : {}) }];
  });
  const highest = Math.max(9, ...[...taken, ...sessions.flatMap((s) => s.tabs.flatMap((t) => Object.values(t.pages).map((p) => p.key)))].map((id) => Number(/^[a-z](\d+)$/.exec(id)?.[1] ?? 0)));
  return {
    sessions,
    windows: windows.length ? windows : [{ id: "main", session: sessions[0].id, tab: comesTo(sessions[0]) }],
    next: Math.max(highest + 1, isNumber(kept.next) ? Math.floor(kept.next) : 0),
  };
}
