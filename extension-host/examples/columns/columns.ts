// A tab's panes as columns: what stands side by side at the top of its tree. A column is one pane, or a stack of them.
// All here is plain functions of a tab.

import * as T from "tau/tree";
import { GAP, type Dir, type Rect, type Tree } from "tau/tree";
import { keptWith, type Tab } from "tau/workspace";

export interface Column {
  tree: Tree;
  panes: string[];
  /** Where it is in the tab's tree. */
  path: string;
}

const row = (all: Tree[]): Tree => (all.length === 1 ? all[0] : { kind: "split", axis: "row", ratio: 1 / all.length, a: all[0], b: row(all.slice(1)) });
const sides = (tree: Tree): Tree[] => (tree.kind === "split" && tree.axis === "row" ? [...sides(tree.a), ...sides(tree.b)] : [tree]);

/** What came to stand beside a pane of a stack leaves it for a column of its own, on that side. What came is what has the
 * keyboard. */
function spread(tree: Tree, focus: string): { before: Tree[]; stack: Tree; after: Tree[] } {
  if (tree.kind === "pane") return { before: [], stack: tree, after: [] };
  const [a, b] = [spread(tree.a, focus), spread(tree.b, focus)];
  if (tree.axis === "row")
    return T.has(tree.a, focus)
      ? { before: [...a.before, a.stack, ...a.after, ...b.before], stack: b.stack, after: b.after }
      : { before: a.before, stack: a.stack, after: [...a.after, ...b.before, b.stack, ...b.after] };
  const same = a.stack === tree.a && b.stack === tree.b;
  return { before: [...a.before, ...b.before], stack: same ? tree : { ...tree, a: a.stack, b: b.stack }, after: [...a.after, ...b.after] };
}
const flat = (tree: Tree): boolean => tree.kind === "pane" || (tree.axis === "column" && flat(tree.a) && flat(tree.b));
export const settled = (t: Tab): Tree =>
  sides(t.tree).every(flat)
    ? t.tree
    : row(sides(t.tree).flatMap((c) => {
        const { before, stack, after } = spread(c, t.focus);
        return [...before, stack, ...after];
      }));

export function columnsOf(t: Tab): Column[] {
  const walk = (tree: Tree, path: string): Column[] => (tree.kind === "split" && tree.axis === "row" ? [...walk(tree.a, `${path}a`), ...walk(tree.b, `${path}b`)] : [{ tree, panes: T.panes(tree), path }]);
  return walk(settled(t), "");
}
const indexOf = (all: Column[], pane: string) => all.findIndex((c) => c.panes.includes(pane));

// --- How wide

/** A share of the window, kept with each pane of the column. */
export const WIDTH = "columns.width";
const HALF = 1 / 2;
export const PRESETS = [1 / 3, HALF, 2 / 3];
const widthOf = (t: Tab, pane: string) => {
  const x = keptWith(t, pane, WIDTH);
  return typeof x === "number" && x > 0 && x <= 1 ? x : undefined;
};
export const shareOf = (t: Tab, c: Column) => widthOf(t, c.panes[0]) ?? HALF;
export const least = (c: Column, room: number) => Math.min(1, (T.least(c.tree, "row") + GAP) / (room + GAP));
export const nextPreset = (share: number) => PRESETS.find((x) => x > share + 0.01) ?? PRESETS[0];

/** The tab as columns. One that a pane came into stays as wide as it was. */
export function settle(t: Tab): Tab {
  const tree = settled(t);
  const kept = { ...t.kept };
  for (const { panes } of columnsOf({ ...t, tree })) {
    const its = widthOf(t, panes.find((p) => p !== t.focus) ?? panes[0]);
    for (const p of panes) if (widthOf(t, p) !== its) kept[p] = { ...kept[p], [WIDTH]: its };
  }
  return { ...t, tree, kept };
}

// --- Where

export interface Placed extends Column {
  rect: Rect;
  rects: Map<string, Rect>;
  dividers: T.Divider[];
}
export interface Strip {
  columns: Placed[];
  length: number;
}
/** The columns along a strip that begins at the window's edge. A column alone fills the window, and a few that leave room stand
 * in the middle, or from `start` on. */
export function strip(t: Tab, area: Rect, start?: number): Strip {
  const all = columnsOf(t);
  const widths = all.map((c) => {
    const full = all.length < 2 || (!!t.zoom && c.panes.includes(t.zoom));
    return Math.round((full ? 1 : Math.max(least(c, area.w), shareOf(t, c))) * (area.w + GAP)) - GAP;
  });
  const length = widths.reduce((sum, w) => sum + w + GAP, GAP);
  const view = area.w + 2 * GAP;
  let x = start ?? GAP + Math.max(0, Math.floor((view - length) / 2));
  const columns = all.map((c, i) => {
    const rect = { x, y: area.y, w: widths[i], h: area.h };
    x += widths[i] + GAP;
    const { panes, dividers } = T.layout(c.tree, rect);
    if (t.zoom && panes.has(t.zoom)) panes.set(t.zoom, rect);
    return { ...c, rect, rects: panes, dividers };
  });
  return { columns, length: Math.max(view, x) };
}

/** The nearest place of the window at which the column of a pane shows whole. For one that floats, where it is. */
export function sees({ columns, length }: Strip, pane: string, from: number, view: number): number {
  const c = columns.find((c) => c.panes.includes(pane))?.rect;
  const [left, right] = c ? [c.x - GAP, c.x + c.w + GAP - view] : [from, from];
  return Math.max(0, Math.min(length - view, right > left || from > left ? left : Math.max(from, right)));
}
/** Where the window rests after it was scrolled by hand: with a column at one of its edges. */
export const stops = ({ columns, length }: Strip, view: number) =>
  [...new Set([0, length - view, ...columns.flatMap(({ rect: c }) => [c.x - GAP, c.x + c.w + GAP - view])].map((x) => Math.round(Math.max(0, Math.min(length - view, x)))))].sort((a, b) => a - b);

// --- Moving

/** To the column there, at the pane of it that had the keyboard last. `recent`: panes, the latest last. */
export function next(t: Tab, dir: Dir, recent: string[], area: Rect): string | undefined {
  const { columns } = strip({ ...t, zoom: null }, area);
  const at = indexOf(columns, t.focus);
  if (at < 0) return undefined;
  if (dir === "up" || dir === "down") return columns[at].panes[columns[at].panes.indexOf(t.focus) + (dir === "up" ? -1 : 1)];
  const to = columns[at + (dir === "left" ? -1 : 1)];
  return to && (recent.findLast((p) => to.panes.includes(p)) ?? to.panes[0]);
}

/** Within its stack, out of it to a side, or, alone in its column, past the next one. */
export function move(t: Tab, dir: Dir): Tree | undefined {
  const all = columnsOf(t);
  const at = indexOf(all, t.focus);
  const { panes, tree } = all[at] ?? {};
  if (!panes) return undefined;
  if (dir === "up" || dir === "down") {
    const other = panes[panes.indexOf(t.focus) + (dir === "up" ? -1 : 1)];
    return other ? T.swap(settled(t), t.focus, other) : undefined;
  }
  if (panes.length < 2) return moveColumn(t, dir === "left" ? -1 : 1);
  const own = [T.remove(tree, t.focus)!, T.pane(t.focus)];
  return row(all.flatMap((c, i) => (i === at ? (dir === "left" ? own.reverse() : own) : c.tree)));
}
export function moveColumn(t: Tab, by: 1 | -1): Tree | undefined {
  const all = columnsOf(t);
  const at = indexOf(all, t.focus);
  if (at < 0 || !all[at + by]) return undefined;
  return row(all.toSpliced(at, 1).toSpliced(at + by, 0, all[at]).map((c) => c.tree));
}
/** Onto the column beside it, at the bottom. */
export function stack(t: Tab, by: 1 | -1): Tree | undefined {
  const all = columnsOf(t);
  const at = indexOf(all, t.focus);
  const to = all[at + by];
  if (at < 0 || !to) return undefined;
  const without = T.remove(all[at].tree, t.focus);
  const n = to.panes.length;
  const onto: Tree = { kind: "split", axis: "column", ratio: n / (n + 1), a: to.tree, b: T.pane(t.focus) };
  return row(all.flatMap((c, i) => (i === at ? (without ? [without] : []) : i === at + by ? [onto] : [c.tree])));
}
