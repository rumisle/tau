// The current workspace. `change` is the only place that modifies it. It also starts the animations and records undo.

import { batch, effect, LayoutAnimation, signal, Storage, untracked } from "nsh";
import { currentWindow } from "nsh/desktop";
import { BAR, SIDEBAR, STRIP } from "./look";
import { LAB } from "./mode";
import { SPRING } from "./motion";
import * as T from "./tree";
import * as W from "./workspace";
import type { Dir, Rect } from "./tree";
import type { Change, Session, Tab, Undo, ViewInfo, Workspace } from "./workspace";

export { allPanes, floatOf, floatRect } from "./workspace";
export type { Float, Session, Tab, ViewInfo, ViewKind, Win, Workspace } from "./workspace";

export const workspace = signal<Workspace>(W.blank());
export const windowSizes = signal<W.Sizes>({});

const KEY = LAB ? "workspace.v2" : "workspace.v3";
export async function load() {
  const kept = await Storage.getItem(KEY);
  if (kept) {
    try {
      workspace.set(JSON.parse(kept));
    } catch {
      // Data that cannot be read is ignored.
    }
  }
  let timer: ReturnType<typeof setTimeout> | undefined;
  effect(() => {
    const json = JSON.stringify(workspace());
    clearTimeout(timer);
    timer = setTimeout(() => Storage.setItem(KEY, json), 300);
  });
}

export const here = () => currentWindow().id;
export const inFront = (w: ReturnType<typeof currentWindow>) => w.state()?.focused !== false;

const ask = <A extends unknown[], R>(f: (ws: Workspace, ...a: A) => R) => (...a: A) => f(workspace(), ...a);
export const win = ask(W.win);
export const session = ask(W.session);
export const tab = ask(W.tab);
/** While there is one session, the app does not speak of sessions. */
export const oneSession = () => workspace().sessions.length < 2;
export const viewOf = ask(W.viewOf);
export const aloneElsewhere = ask(W.aloneElsewhere);
export const style = ask(W.style);
export const sidebarShown = ask(W.sidebarShown);
export const chrome = ask(W.chrome);
export const mayMove = ask(W.mayMove);
export const canClose = ask(W.canClose);
export const canZoom = ask(W.canZoom);
export const freshName = ask(W.freshName);
export const area = (w: string): Rect => W.area(workspace(), windowSizes(), w);

export const paneTitle = (t: Tab, pane: string) => {
  const v = viewOf(t, pane);
  return t.titles?.[pane] ?? (v?.kind === "channel" ? v.title.replace(/^#/, "") : (v?.title ?? ""));
};
export const kindOf = (v: ViewInfo | undefined) => (!v || ["chat", "new", "channel"].includes(v.kind) ? "" : v.kind);
/** The focused pane, unless that is a new page beside other panes. */
const facePane = (t: Tab) => (viewOf(t, t.focus)?.kind === "new" ? (W.allPanes(t).find((p) => viewOf(t, p)?.kind !== "new") ?? t.focus) : t.focus);
export const faceOf = (t: Tab) => viewOf(t, facePane(t));
export const tabTitle = (t: Tab) => ({ title: t.title ?? paneTitle(t, facePane(t)), kind: t.title ? "" : kindOf(faceOf(t)) });

export const shownViews = (windows?: string[]) => workspace().windows.filter((x) => !windows || windows.includes(x.id)).flatMap((x) => Object.values(tab(x.id).views));
const allTabs = () => workspace().sessions.flatMap((s) => s.tabs);
export const allViews = () => allTabs().flatMap((t) => Object.values(t.views));
export const shows = (view: string) => allTabs().some((t) => Object.values(t.views).includes(view));
export function isMuted(view: string) {
  const all = allTabs().filter((t) => Object.values(t.views).includes(view));
  return all.length > 0 && all.every((t) => t.muted);
}

export function leastSize(w: string): { width: number; height: number } {
  const most = (axis: "row" | "column") => T.least(tab(w).tree, axis);
  const bars = chrome(w) === "tabs" ? BAR + T.GAP : (STRIP || T.GAP) + T.GAP;
  const sides = chrome(w) === "sidebar" ? SIDEBAR + T.GAP : 2 * T.GAP;
  return { width: Math.max(chrome(w) === "tabs" ? TITLE_LEAST : 0, sides + most("row")), height: bars + most("column") };
}
const TITLE_LEAST = 460;

/** What just appeared, so that it can animate in. */
export const entering = signal<{ pane: string; dir: Dir } | null>(null);
export const enteringTab = signal<string | null>(null);
export const ghost = signal<{ pane: string; rect: Rect } | null>(null);
const GHOST = 300;

/** Called just before the tab bars change, so they can animate. */
const tabBars = new Set<() => void>();
export function onTabBarChange(f: () => void) {
  tabBars.add(f);
  return () => {
    tabBars.delete(f);
  };
}
/** Called just before a window changes session. */
const sessionHooks = new Map<string, (left: Session, shown: string) => void>();
export function onSessionChange(w: string, f: (left: Session, shown: string) => void) {
  sessionHooks.set(w, f);
  return () => {
    sessionHooks.delete(w);
  };
}
/** Set by App.tsx, which has the windows. */
let front: (w: string) => void = () => {};
export function onWindowFront(f: (w: string) => void) {
  front = f;
}
export const toFront = (w: string) => front(w);

const closed: Undo[] = [];
export const forgetClosed = () => void (closed.length = 0);
/** For actions outside the workspace, such as archiving. */
export const undoable = (undo: () => void) => void closed.push((c) => void c.then.push(undo));

function change<R>(make: (c: Change) => R): R {
  const was = untracked(workspace);
  const c: Change = { ws: was, sizes: untracked(windowSizes), left: [], undo: [], then: [], front: toFront };
  const made = make(c);
  closed.push(...c.undo);
  batch(() => {
    for (const x of c.left) sessionHooks.get(x.w)?.(x.session, x.tab);
    if (c.bars) tabBars.forEach((f) => f());
    if (c.panes) LayoutAnimation.configureNext({ duration: 300, update: SPRING, delete: { type: "easeIn", property: "opacity", duration: 120 } });
    if (c.entering) entering.set(c.entering);
    if (c.enteringTab) enteringTab.set(c.enteringTab);
    if (c.ghost) ghost.set(c.ghost);
    if (c.ws !== was) workspace.set(c.ws);
  });
  if (c.ghost) setTimeout(() => ghost() === c.ghost && ghost.set(null), GHOST);
  for (const f of c.then) f();
  return made;
}

const act = <A extends unknown[]>(f: (c: Change, ...a: A) => unknown) => (...a: A) => void change((c) => f(c, ...a));
export const focus = act(W.focus);
export const focusDir = act(W.focusDir);
export const focusStep = act(W.focusStep);
export const splitFocused = act(W.splitFocused);
export const closeFocused = act(W.closeFocused);
export const moveFocused = act(W.moveFocused);
export const toggleZoom = act(W.toggleZoom);
export const toggleFloat = act(W.toggleFloat);
export const drop = act(W.drop);
export const moveToTab = act(W.moveToTab);
export const mergeTab = act(W.mergeTab);
export const paneToTab = act(W.paneToTab);
export const balance = act(W.balance);
export const resize = act(W.resize);
export const renamePane = act(W.renamePane);

export const newTab = act(W.newTab);
export const newTabIn = act(W.newTabIn);
export const closeTab = act(W.closeTab);
export const closeTabIn = act(W.closeTabIn);
export const closeOtherTabs = act(W.closeOtherTabs);
export const show = act(W.show);
export const selectTab = act(W.selectTab);
export const stepTab = act(W.stepTab);
export const moveTab = act(W.moveTab);
export const moveTabBy = act(W.moveTabBy);
export const moveTabToSession = act(W.moveTabToSession);
export const renameTab = act(W.renameTab);
export const toggleUnread = act(W.toggleUnread);
export const toggleMute = act(W.toggleMute);

export const newSession = act(W.newSession);
export const sessionOn = act(W.sessionOn);
export const selectSession = act(W.selectSession);
export const closeSession = act(W.closeSession);
export const renameSession = act(W.renameSession);

export const newWindow = act(W.newWindow);
export const tabToWindow = act(W.tabToWindow);
export const restoreTab = act(W.restoreTab);
export const leaveCard = act(W.leaveCard);
export const closeWindow = act(W.closeWindow);
export const setStyle = act(W.setStyle);
export const toggleStyle = () => setStyle(style() === "tabs" ? "sidebar" : "tabs");
export const toggleSidebar = act(W.toggleSidebar);

export const openAt = act(W.openAt);
export const openIn = act(W.openIn);
export const openBeside = act(W.openBeside);
export const tabFor = act(W.tabFor);
export const bring = act(W.bring);
export const retitle = act(W.retitle);

export const undoClose = (w: string) => {
  const undo = closed.pop();
  if (undo) change((c) => undo(c, w));
};

export function reset(to = W.blank()) {
  forgetClosed();
  workspace.set(to);
}

export function goToWindow(w: string, t: string) {
  const other = aloneElsewhere(w, t);
  if (other) toFront(other.id);
}

export function bringToFront(view: ViewInfo, host: string) {
  const w = workspace().windows[0].id;
  bring(w, view, host);
  toFront(w);
}

export function know(...views: ViewInfo[]) {
  change((c) => W.know(c, ...views));
  return views[0]?.id;
}

/** Moves a draft along when a view is replaced by another. */
export let carry: (old: string, now: string) => void = () => {};
export const onCarry = (f: typeof carry) => {
  carry = f;
};
export function replaceView(old: string, view: ViewInfo) {
  change((c) => W.meet(c, view));
  carry(old, view.id);
  change((c) => W.swapView(c, old, view.id));
}
export function turnNew(old: string, host: string) {
  const page = change((c) => W.newPage(c, host));
  replaceView(old, page);
  return page.id;
}
export function newPage(host: string) {
  const w = workspace().windows[0].id;
  const s = workspace().sessions.find((x) => x.host === host);
  if (s) newTabIn(w, s.id);
  return tab(w).views[tab(w).focus];
}

/** Command is being held, so the window's tabs show their numbers. `on` is false while they fade out. */
export const commandHeld = signal<{ w: string; on: boolean } | null>(null);

/** A tab being dragged out of the tab bar. */
export interface Tear {
  w: string;
  tab: string;
  x: number;
  y: number;
  from: { x: number; y: number };
  grab: { x: number; y: number };
  /** It has left the bar. */
  off: boolean;
}
export const tearing = signal<Tear | null>(null);
let tearCard = () => {};
export function onTearCardChange(f: () => void) {
  tearCard = f;
}
export const tearCardWillChange = () => tearCard();
