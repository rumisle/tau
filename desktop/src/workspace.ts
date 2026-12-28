// The workspace: windows show sessions, sessions have tabs, and tabs have panes. These are plain functions; state.ts
// applies them. Actions take the ID of the window they happen in, and modify a `Change`.

import { BAR, SIDEBAR } from "./look";
import * as T from "./tree";
import type { Dir, Place, Rect, Tree } from "./tree";

/** The others are used by the demo. */
export type ViewKind = "channel" | "chat" | "new" | "agent" | "subagent" | "shell" | "notes";

export interface ViewInfo {
  id: string;
  kind: ViewKind;
  title: string;
  detail: string;
  host?: string;
}

export interface Tab {
  id: string;
  tree: Tree;
  focus: string;
  zoom: string | null;
  /** Drawn above the others while panes move. At rest they do not overlap. */
  raised?: string | null;
  views: Record<string, string>;
  floats?: Float[];
  title?: string;
  titles?: Record<string, string>;
  /** Until it is shown. */
  unread?: boolean;
  /** The tab it was opened from. Closing it returns there, unless another tab was visited in between. */
  opener?: string;
  muted?: boolean;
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
  /** Only for older versions of the app. */
  server?: boolean;
  host: string;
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
  views: Record<string, ViewInfo>;
  next: number;
  style?: "tabs" | "sidebar";
  sidebar?: boolean;
}

const WELCOME = "Welcome";
export function blank(): Workspace {
  const t: Tab = { id: "t1", tree: T.pane("p1"), focus: "p1", zoom: null, views: { p1: "v1" } };
  return {
    sessions: [{ id: "s1", name: "tau", host: "", server: true, tabs: [t], active: "t1" }],
    windows: [{ id: "main", session: "s1", tab: "t1" }],
    views: { v1: { id: "v1", kind: "new", title: WELCOME, detail: "", host: "" } },
    next: 10,
  };
}

// --- Questions

export const win = (ws: Workspace, w: string) => ws.windows.find((x) => x.id === w) ?? ws.windows[0];
const sessionBy = (ws: Workspace, id: string) => ws.sessions.find((s) => s.id === id);
export const session = (ws: Workspace, w: string) => sessionBy(ws, win(ws, w).session)!;
export const tab = (ws: Workspace, w: string) => session(ws, w).tabs.find((t) => t.id === win(ws, w).tab) ?? session(ws, w).tabs[0];
export const viewOf = (ws: Workspace, t: Tab, pane: string): ViewInfo | undefined => ws.views[t.views[pane]];
export const allPanes = (t: Tab) => [...T.panes(t.tree), ...(t.floats ?? []).map((f) => f.pane)];
export const floatOf = (t: Tab, pane: string) => (t.floats ?? []).find((f) => f.pane === pane);
export const aloneElsewhere = (ws: Workspace, w: string, t: string) => ws.windows.find((x) => x.alone && x.tab === t && x.id !== w);
const paneOf = (t: Tab, view: string) => Object.keys(t.views).find((p) => t.views[p] === view);
const comesTo = (s: Session) => (s.tabs.find((t) => t.id === s.active) ?? s.tabs[0]).id;
const inTree = (t: Tab) => (T.has(t.tree, t.focus) ? t.focus : T.panes(t.tree)[0]);

export const style = (ws: Workspace) => ws.style ?? "tabs";
export const sidebarShown = (ws: Workspace) => style(ws) === "sidebar" && ws.sidebar !== false;
export const chrome = (ws: Workspace, w: string): "tabs" | "sidebar" | "bare" =>
  win(ws, w).alone ? "bare" : style(ws) === "tabs" ? "tabs" : sidebarShown(ws) ? "sidebar" : "bare";

export type Sizes = Record<string, { w: number; h: number }>;
/** Computed rather than measured, so panes animate along with a change of layout. */
export function area(ws: Workspace, sizes: Sizes, w: string): Rect {
  const { w: width, h } = sizes[w] ?? { w: 1600, h: 900 };
  const left = chrome(ws, w) === "sidebar" ? SIDEBAR : T.GAP;
  const top = chrome(ws, w) === "tabs" ? BAR : T.GAP;
  return { x: left, y: top, w: width - left - T.GAP, h: h - top - T.GAP };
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
  return !!from && !!into && (from === into || (from.tabs.length > 1 && from.host === into.host));
}

const isBlank = (ws: Workspace, s: Session) => s.tabs.length === 1 && allPanes(s.tabs[0]).length === 1 && viewOf(ws, s.tabs[0], s.tabs[0].focus)?.kind === "new";
export const canClose = (ws: Workspace, w: string) => allPanes(tab(ws, w)).length > 1 || session(ws, w).tabs.length > 1 || !isBlank(ws, session(ws, w)) || ws.sessions.length > 1;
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
  sizes: Sizes;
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
  editSessionBy(c, x.session, (s) =>
    s.active !== x.tab || s.tabs.some((t) => t.id === x.tab && t.unread) ? { ...s, active: x.tab, tabs: s.tabs.map((t) => (t.id === x.tab && t.unread ? { ...t, unread: false } : t)) } : s,
  );
}

function showIn(c: Change, w: string, session: string, tab: string) {
  const was = c.ws.windows.find((x) => x.id === w);
  if (was && was.session !== session) c.left.push({ w, session: sessionBy(c.ws, was.session)!, tab: was.tab });
  editWindow(c, w, (x) => ({ ...x, session, tab, before: x.session === session ? x.before : x.session }));
  remember(c, w);
}

function rects(c: Change, w: string, t: Tab) {
  const a = area(c.ws, c.sizes, w);
  const r = T.layout(t.tree, a).panes;
  for (const f of t.floats ?? []) r.set(f.pane, floatRect(f, a));
  return r;
}

/** Older versions saved a single pane in `beside`. */
const dock = (tree: Tree, pane: string, place: Place | null) => T.dock(tree, pane, place ? { ...place, beside: [place.beside].flat() } : { beside: [], dir: "right", ratio: 0.5 });

// --- Views

export function know(c: Change, ...views: ViewInfo[]) {
  c.ws = { ...c.ws, views: { ...c.ws.views, ...Object.fromEntries(views.map((v) => [v.id, v])) } };
}
export const meet = (c: Change, view: ViewInfo) => c.ws.views[view.id] || know(c, view);

export const newPage = (c: Change, host: string): ViewInfo => ({ id: newId(c, "v"), kind: "new", title: host ? "New Tab" : WELCOME, detail: "", host });

/** What a new pane or tab shows. The demo replaces it. */
let fresh = (c: Change, host: string, _beside?: string): ViewInfo => newPage(c, host);
export const onFresh = (f: typeof fresh) => {
  fresh = f;
};
function newView(c: Change, host: string, beside?: string) {
  const view = fresh(c, host, beside);
  know(c, view);
  return view.id;
}

export function retitle(c: Change, titles: Record<string, string>) {
  const changed = Object.values(c.ws.views).filter((v) => titles[v.id] !== undefined && titles[v.id] !== v.title);
  if (changed.length) know(c, ...changed.map((v) => ({ ...v, title: titles[v.id] })));
}

export function swapView(c: Change, old: string, now: string) {
  const swap = (t: Tab): Tab => ({ ...t, views: Object.fromEntries(Object.entries(t.views).map(([p, v]) => [p, v === old ? now : v])) });
  put(c, { sessions: c.ws.sessions.map((s) => ({ ...s, tabs: s.tabs.map((t) => (Object.values(t.views).includes(old) ? swap(t) : t)) })) });
}

// --- Panes

export const focus = (c: Change, w: string, pane: string) => editTab(c, w, (t) => (t.focus === pane ? t : { ...t, focus: pane }), false);

export function splitFocused(c: Change, w: string, dir: Dir | "auto", view?: string) {
  const t = tab(c.ws, w);
  if (floatOf(t, t.focus)) return;
  const r = rects(c, w, t).get(t.focus);
  const side: Dir = dir !== "auto" ? dir : r && r.h > r.w ? "down" : "right";
  const pane = newId(c, "p");
  const shown = view || newView(c, session(c.ws, w).host);
  c.entering = { pane, dir: side };
  editTab(c, w, (t) => ({ ...t, tree: T.split(t.tree, t.focus, pane, side), focus: pane, zoom: null, views: { ...t.views, [pane]: shown } }));
}

/** When the last docked pane leaves, the topmost floating one takes its place. */
function without(t: Tab, pane: string): Tab | null {
  const floats = (t.floats ?? []).filter((f) => f.pane !== pane);
  const top = floats.at(-1);
  const docked = floatOf(t, pane) ? t.tree : T.remove(t.tree, pane);
  if (!docked && !top) return null;
  const tree = docked ?? T.pane(top!.pane);
  const { [pane]: _, ...views } = t.views;
  return { ...t, tree, floats: docked ? floats : floats.slice(0, -1), focus: t.focus === pane ? T.panes(tree)[0] : t.focus, zoom: null, views };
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
    editTab(c, w, (t) => ({ ...t, ...back(t), focus: pane, zoom: null, views: { ...t.views, [pane]: was.views[pane] } }));
  };
};

export function focusDir(c: Change, w: string, dir: Dir) {
  const t = tab(c.ws, w);
  const next = T.neighbor(rects(c, w, t), t.focus, dir);
  if (next) focus(c, w, next);
}

export function focusStep(c: Change, w: string, step: 1 | -1) {
  const t = tab(c.ws, w);
  const order = allPanes(t);
  focus(c, w, order[(order.indexOf(t.focus) + step + order.length) % order.length]);
}

export function moveFocused(c: Change, w: string, dir: Dir) {
  const t = tab(c.ws, w);
  const other = !floatOf(t, t.focus) && T.neighbor(T.layout(t.tree, area(c.ws, c.sizes, w)).panes, t.focus, dir);
  if (other) editTab(c, w, (t) => ({ ...t, tree: T.swap(t.tree, t.focus, other), zoom: null, raised: t.focus }));
}

export function toggleZoom(c: Change, w: string) {
  const t = tab(c.ws, w);
  if (floatOf(t, t.focus)) return;
  editTab(c, w, (t) => (T.panes(t.tree).length < 2 && !t.zoom ? t : { ...t, zoom: t.zoom ? null : t.focus, raised: t.zoom ?? t.focus }));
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
  const moved: Tab = { ...to, tree: T.split(to.tree, inTree(to), pane, "right"), focus: pane, zoom: null, views: { ...to.views, [pane]: from.views[pane] } };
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
    views: { ...to.views, ...from.views },
    titles: { ...to.titles, ...from.titles },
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
  newTab(c, w, t.views[t.focus]);
}

export function balance(c: Change, w: string) {
  const along = (tree: Tree, axis: T.Axis): number => (tree.kind === "split" && tree.axis === axis ? along(tree.a, axis) + along(tree.b, axis) : 1);
  const even = (tree: Tree): Tree => (tree.kind === "pane" ? tree : { ...tree, ratio: along(tree.a, tree.axis) / (along(tree.a, tree.axis) + along(tree.b, tree.axis)), a: even(tree.a), b: even(tree.b) });
  editTab(c, w, (t) => ({ ...t, tree: even(t.tree), zoom: null }));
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
  const a = area(c.ws, c.sizes, w);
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
export const toggleUnread = (c: Change, w: string, id: string) => editTabById(c, w, id, (t) => ({ ...t, unread: !t.unread }));
export const toggleMute = (c: Change, w: string, id: string) => editTabById(c, w, id, (t) => ({ ...t, muted: !t.muted }));

/** A window of its own cannot have more tabs, so another window of the session takes it. */
function windowForTabs(c: Change, w: string): string {
  const x = win(c.ws, w);
  if (!x.alone) return w;
  const other = c.ws.windows.find((y) => !y.alone && y.session === x.session)?.id;
  if (other) c.then.push(() => c.front(other));
  else editWindow(c, x.id, (x) => ({ ...x, alone: undefined }));
  return other ?? w;
}

export function newTab(c: Change, w: string, view?: string) {
  const s = session(c.ws, w);
  if (!s.host) return;
  const shown = view ?? newView(c, s.host, tab(c.ws, w).views[tab(c.ws, w).focus]);
  w = windowForTabs(c, w);
  const pane = newId(c, "p");
  const after = win(c.ws, w).tab;
  const t: Tab = { id: newId(c, "t"), tree: T.pane(pane), focus: pane, zoom: null, views: { [pane]: shown }, opener: after };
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
    if (isBlank(c.ws, s) || !s.host) return closeSession(c, w, s.id);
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

export function newSession(c: Change, w: string, name: string, host = session(c.ws, w).host) {
  if (!host && c.ws.sessions.some((s) => s.host === "")) return;
  const pane = newId(c, "p");
  const view = newView(c, host);
  const t: Tab = { id: newId(c, "t"), tree: T.pane(pane), focus: pane, zoom: null, views: { [pane]: view } };
  const s: Session = { id: newId(c, "s"), name, host, server: true, tabs: [t], active: t.id };
  put(c, { sessions: [...c.ws.sessions, s] });
  showIn(c, w, s.id, t.id);
}

export function sessionOn(c: Change, w: string, host: string) {
  const none = c.ws.sessions.find((s) => s.host === "");
  const there = c.ws.sessions.find((s) => s.host === host);
  if (!none) return there ? selectSession(c, w, there.id) : newSession(c, w, freshName(c.ws), host);
  know(c, ...Object.values(c.ws.views).flatMap((v) => (v.host === "" ? { ...v, host, title: "New Tab" } : [])));
  editSessionBy(c, none.id, (s) => ({ ...s, host }));
  selectSession(c, w, none.id);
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

export function setStyle(c: Change, to: "tabs" | "sidebar") {
  if (to !== style(c.ws)) c.ws = { ...c.ws, style: to, sidebar: true };
}
export function toggleSidebar(c: Change) {
  if (style(c.ws) !== "sidebar") return;
  c.panes = true;
  c.ws = { ...c.ws, sidebar: !sidebarShown(c.ws) };
}

// --- Opening a chat

function fill(c: Change, w: string, view: ViewInfo) {
  meet(c, view);
  editTab(c, w, (t) => ({ ...t, views: { ...t.views, [t.focus]: view.id } }), false);
}

export function openAt(c: Change, w: string, view: ViewInfo, target: string, side: Dir) {
  const t = tab(c.ws, w);
  const pane = paneOf(t, view.id);
  if (pane) return drop(c, w, pane, target, side);
  if (floatOf(t, target)) return;
  meet(c, view);
  focus(c, w, target);
  splitFocused(c, w, side, view.id);
}

export function openIn(c: Change, w: string, view: ViewInfo, pane: string) {
  const there = paneOf(tab(c.ws, w), view.id);
  focus(c, w, there ?? pane);
  if (!there) fill(c, w, view);
}

export function tabFor(c: Change, w: string, view: ViewInfo, id = session(c.ws, w).id, before?: string) {
  const s = sessionBy(c.ws, id);
  if (!s) return;
  let t = s.tabs.find((t) => paneOf(t, view.id));
  selectSession(c, w, id);
  if (t) showIn(c, w, id, t.id);
  else {
    meet(c, view);
    newTab(c, w, view.id);
    t = tab(c.ws, w);
  }
  c.bars = true;
  editSession(c, w, (s) => {
    if (before === t.id) return s;
    const rest = s.tabs.filter((x) => x.id !== t.id);
    const at = before === undefined ? rest.length : rest.findIndex((x) => x.id === before);
    return { ...s, tabs: [...rest.slice(0, at), s.tabs.find((x) => x.id === t.id)!, ...rest.slice(at)] };
  });
}

export function openBeside(c: Change, w: string, view: ViewInfo) {
  const pane = paneOf(tab(c.ws, w), view.id);
  if (pane) return focus(c, w, pane);
  meet(c, view);
  splitFocused(c, w, "right", view.id);
}

/** If the chat is already open in this session, go to it. Otherwise it opens in the current new page, or in a new tab,
 * in a session of its server. */
export function bring(c: Change, w: string, view: ViewInfo, host: string) {
  const holding = () => [tab(c.ws, w), ...session(c.ws, w).tabs].find((t) => paneOf(t, view.id));
  const onPage = () => viewOf(c.ws, tab(c.ws, w), tab(c.ws, w).focus)?.kind === "new";
  if (session(c.ws, w).host !== host || (holding()?.id !== tab(c.ws, w).id && !onPage())) w = windowForTabs(c, w);
  if (session(c.ws, w).host !== host) {
    const there = c.ws.sessions.find((s) => s.host === host);
    if (there) showIn(c, w, there.id, comesTo(there));
    else newSession(c, w, freshName(c.ws), host);
  }
  const here = tab(c.ws, w);
  const t = holding();
  if (t && onPage() && allPanes(here).length > 1) {
    // A new pane beside others was opened for this chat: move the chat there, or drop the pane if the chat is in this
    // tab.
    if (t.id === here.id) {
      closeFocused(c, w);
      c.undo.pop();
      focus(c, w, paneOf(t, view.id)!);
    } else {
      c.bars = true;
      editSession(c, w, (s) => ({ ...s, tabs: s.tabs.flatMap((x) => (x.id === t.id ? (without(x, paneOf(x, view.id)!) ?? []) : x)) }));
      fill(c, w, view);
    }
  } else if (t) {
    showIn(c, w, session(c.ws, w).id, t.id);
    focus(c, w, paneOf(t, view.id)!);
  } else if (onPage()) {
    fill(c, w, view);
  } else {
    meet(c, view);
    newTab(c, w, view.id);
  }
}
