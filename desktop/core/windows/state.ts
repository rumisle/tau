// The current workspace, as "tau/workspace". `change` is the only place that modifies it. It also starts the animations
// and records undo.

import { batch, cleanup, LayoutAnimation, signal, untracked } from "nsh";
import { currentWindow } from "nsh/desktop";
import { SPRING } from "../ui/motion";
import type { Dir, Rect } from "./tree";
import * as W from "./workspace";
import type { Change, Page, Session, Tab, Undo, Workspace } from "./workspace";

export { allPanes, floatOf, floatRect, keptWith, NEW, same } from "./workspace";
export type { Float, Layout, Page, Session, Tab, Win, Workspace } from "./workspace";

export const workspace = signal<Workspace>(W.blank());
export const windowSizes = signal<Record<string, { w: number; h: number }>>({});
const laid = signal<{ w: string; layout: W.Layout }[]>([]);
/** For whoever draws the panes of a window: how they stand there, for as long as it does. The last one to say so counts. */
export function lay(w: string, layout: W.Layout) {
  const it = { w, layout };
  untracked(() => laid.set([...laid(), it]));
  const end = () => laid.set(untracked(laid).filter((x) => x !== it));
  cleanup(end);
  return end;
}
const layoutOf = (w: string) => laid().findLast((x) => x.w === w)?.layout;
/** Where the panes are in a window. */
export const areaOf = (w: string) => layoutOf(w)?.area;

export const here = () => currentWindow().id;
export const inFront = (w: ReturnType<typeof currentWindow>) => w.state()?.focused !== false;

const ask = <A extends unknown[], R>(f: (ws: Workspace, ...a: A) => R) => (...a: A) => f(workspace(), ...a);
export const win = ask(W.win);
export const session = ask(W.session);
export const tab = ask(W.tab);
/** While there is one session, the app does not speak of sessions. */
export const oneSession = () => workspace().sessions.length < 2;
export const aloneElsewhere = ask(W.aloneElsewhere);
export const mayMove = ask(W.mayMove);
export const canClose = ask(W.canClose);
export const canZoom = ask(W.canZoom);
export const freshName = ask(W.freshName);

const titleOf = (page: Page | undefined) => page?.title ?? (page?.kind === W.NEW ? "New Tab" : "");
export const paneTitle = (t: Tab, pane: string) => t.titles?.[pane] ?? titleOf(t.pages[pane]);
/** The focused pane, unless that is a new page beside other panes. */
const facePane = (t: Tab) => (t.pages[t.focus]?.kind === W.NEW ? (W.allPanes(t).find((p) => t.pages[p]?.kind !== W.NEW) ?? t.focus) : t.focus);
/** The page a tab is known by. */
export const faceOf = (t: Tab): Page | undefined => t.pages[facePane(t)];
export const tabTitle = (t: Tab) => t.title ?? paneTitle(t, facePane(t));

const allTabs = () => workspace().sessions.flatMap((s) => s.tabs);
/** The pages on screen, in all windows or in some. */
export const shownPages = (windows?: string[]) =>
  workspace()
    .windows.filter((x) => !windows || windows.includes(x.id))
    .flatMap((x) => Object.entries(tab(x.id).pages).flatMap(([pane, page]) => (layoutOf(x.id)?.shows?.(pane) === false ? [] : [page])));
/** Whether it is open somewhere, and only in tabs that are muted. */
export function isMuted(page: Page) {
  const all = allTabs().filter((t) => Object.values(t.pages).some((p) => W.same(p, page)));
  return all.length > 0 && all.every((t) => t.muted);
}

/** What just appeared, so that it can animate in. */
export const entering = signal<{ pane: string; dir: Dir } | null>(null);
export const enteringTab = signal<string | null>(null);
export const ghost = signal<{ pane: string; rect: Rect } | null>(null);
const GHOST = 300;
/** Longer than any animation of what appears. After that it is as the others, or it would come in again each time its tab
 * is shown. */
const ENTERED = 400;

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
    if (sessionHooks.get(w) === f) sessionHooks.delete(w);
  };
}
/** Set by window.tsx, which has the windows. */
let front: (w: string) => void = () => {};
export function onWindowFront(f: (w: string) => void) {
  front = f;
}
export const toFront = (w: string) => front(w);

const closed: Undo[] = [];
export const forgetClosed = () => void (closed.length = 0);
/** For what is done outside the workspace, such as archiving. */
export const undoable = (undo: () => void) => void closed.push((c) => void c.then.push(undo));

const panesMove = () => LayoutAnimation.configureNext({ duration: 300, update: SPRING, delete: { type: "easeIn", property: "opacity", duration: 120 } });
/** For what moves the panes from outside, such as a sidebar that hides. */
export const moving = (f: () => void) => batch(() => (panesMove(), f()));

function change<R>(make: (c: Change) => R): R {
  const was = untracked(workspace);
  const c: Change = { ws: was, layouts: Object.fromEntries(untracked(laid).map((x) => [x.w, x.layout])), left: [], undo: [], then: [], front: toFront };
  const made = untracked(() => make(c));
  if (c.ws !== was) untracked(() => W.settle(c));
  closed.push(...c.undo);
  batch(() => {
    for (const x of c.left) sessionHooks.get(x.w)?.(x.session, x.tab);
    if (c.bars) tabBars.forEach((f) => f());
    if (c.panes) panesMove();
    if (c.entering) entering.set(c.entering);
    if (c.enteringTab) enteringTab.set(c.enteringTab);
    if (c.ghost) ghost.set(c.ghost);
    if (c.ws !== was) workspace.set(c.ws);
  });
  if (c.entering) setTimeout(() => entering() === c.entering && entering.set(null), ENTERED);
  if (c.enteringTab) setTimeout(() => enteringTab() === c.enteringTab && enteringTab.set(null), ENTERED);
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
export const arrange = act(W.arrange);
export const keepWith = act(W.keepWith);
export const resize = act(W.resize);
export const renamePane = act(W.renamePane);
export const replacePage = act(W.replacePage);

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
export const toggleMute = act(W.toggleMute);

export const newSession = act(W.newSession);
export const selectSession = act(W.selectSession);
export const closeSession = act(W.closeSession);
export const renameSession = act(W.renameSession);

export const newWindow = act(W.newWindow);
export const tabToWindow = act(W.tabToWindow);
export const restoreTab = act(W.restoreTab);
export const leaveCard = act(W.leaveCard);
export const closeWindow = act(W.closeWindow);

export const openAt = act(W.openAt);
export const openIn = act(W.openIn);
export const openBeside = act(W.openBeside);
export const tabFor = act(W.tabFor);
export const bring = act(W.bring);
export const visit = act(W.visit);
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

/** Where each window stands on the screen. */
export const windowOrigin: Record<string, { x: number; y: number }> = {};

/** What is dragged: a pane, a tab, or a page from anywhere, such as a chat in a list. */
export interface Dragged {
  pane?: string;
  tab?: string;
  page?: Page;
  /** The page may only go beside a pane, and not take the place of what is in one. */
  beside?: true;
}
export const dragged = (v: unknown) => (typeof v === "object" && v !== null ? v : {}) as Dragged;
