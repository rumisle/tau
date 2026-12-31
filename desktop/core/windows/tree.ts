// A tab's panes, as a binary tree of splits. They are drawn as siblings, so changing the tree moves views without
// recreating them.

export type Axis = "row" | "column";
export type Dir = "left" | "right" | "up" | "down";

export type Tree =
  | { kind: "pane"; id: string }
  | { kind: "split"; axis: Axis; ratio: number; a: Tree; b: Tree };

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** `path` names the split, as a and b from the root. */
export interface Divider {
  path: string;
  axis: Axis;
  rect: Rect;
  /** The split's own rectangle. */
  span: Rect;
}

export const GAP = 8;
export const LEAST = { row: 320, column: 300 };

export function pane(id: string): Tree {
  return { kind: "pane", id };
}

export function panes(tree: Tree): string[] {
  return tree.kind === "pane" ? [tree.id] : [...panes(tree.a), ...panes(tree.b)];
}

export function has(tree: Tree, id: string): boolean {
  return tree.kind === "pane" ? tree.id === id : has(tree.a, id) || has(tree.b, id);
}

const axisOf = (dir: Dir): Axis => (dir === "left" || dir === "right" ? "row" : "column");
const first = (dir: Dir) => dir === "left" || dir === "up";

export function split(tree: Tree, target: string, added: string, dir: Dir, share = 0.5): Tree {
  if (tree.kind === "pane") {
    if (tree.id !== target) {
      return tree;
    }
    const fresh = pane(added);
    return first(dir)
      ? { kind: "split", axis: axisOf(dir), ratio: share, a: fresh, b: tree }
      : { kind: "split", axis: axisOf(dir), ratio: 1 - share, a: tree, b: fresh };
  }
  return { ...tree, a: split(tree.a, target, added, dir, share), b: split(tree.b, target, added, dir, share) };
}

export function graft(tree: Tree, target: string, added: Tree, dir: Dir): Tree {
  if (tree.kind === "split") return { ...tree, a: graft(tree.a, target, added, dir), b: graft(tree.b, target, added, dir) };
  if (tree.id !== target) return tree;
  const [a, b] = dir === "right" || dir === "down" ? [tree, added] : [added, tree];
  return { kind: "split", axis: dir === "left" || dir === "right" ? "row" : "column", ratio: 0.5, a, b };
}

export function remove(tree: Tree, id: string): Tree | null {
  if (tree.kind === "pane") {
    return tree.id === id ? null : tree;
  }
  const a = remove(tree.a, id);
  const b = remove(tree.b, id);
  if (!a) {
    return b;
  }
  if (!b) {
    return a;
  }
  return { ...tree, a, b };
}

/** Where a pane was, to put it back. */
export interface Place {
  beside: string[];
  dir: Dir;
  ratio: number;
}

export function placeOf(tree: Tree, id: string): Place | null {
  if (tree.kind === "pane") {
    return null;
  }
  const isA = tree.a.kind === "pane" && tree.a.id === id;
  const isB = tree.b.kind === "pane" && tree.b.id === id;
  if (isA || isB) {
    const other = isA ? tree.b : tree.a;
    const dir: Dir = tree.axis === "row" ? (isA ? "left" : "right") : isA ? "up" : "down";
    return { beside: panes(other), dir, ratio: isA ? tree.ratio : 1 - tree.ratio };
  }
  return placeOf(tree.a, id) ?? placeOf(tree.b, id);
}

export function dock(tree: Tree, id: string, { beside, dir, ratio }: Place): Tree {
  const left = beside.filter((p) => has(tree, p));
  const wrap = (node: Tree): Tree => {
    if (node.kind === "split") {
      if (left.every((p) => has(node.a, p))) return { ...node, a: wrap(node.a) };
      if (left.every((p) => has(node.b, p))) return { ...node, b: wrap(node.b) };
    }
    return first(dir) ? { kind: "split", axis: axisOf(dir), ratio, a: pane(id), b: node } : { kind: "split", axis: axisOf(dir), ratio: 1 - ratio, a: node, b: pane(id) };
  };
  return wrap(tree);
}

export function swap(tree: Tree, x: string, y: string): Tree {
  if (tree.kind === "pane") {
    return tree.id === x ? pane(y) : tree.id === y ? pane(x) : tree;
  }
  return { ...tree, a: swap(tree.a, x, y), b: swap(tree.b, x, y) };
}

export function move(tree: Tree, id: string, target: string, dir: Dir): Tree {
  if (id === target) {
    return tree;
  }
  const without = remove(tree, id);
  return without ? split(without, target, id, dir) : tree;
}

export function setRatio(tree: Tree, path: string, ratio: number): Tree {
  if (tree.kind === "pane") {
    return tree;
  }
  if (path === "") {
    return { ...tree, ratio };
  }
  return path[0] === "a"
    ? { ...tree, a: setRatio(tree.a, path.slice(1), ratio) }
    : { ...tree, b: setRatio(tree.b, path.slice(1), ratio) };
}

export function at(tree: Tree, path: string): Tree {
  if (path === "" || tree.kind === "pane") {
    return tree;
  }
  return at(path[0] === "a" ? tree.a : tree.b, path.slice(1));
}

export function least(tree: Tree, axis: Axis): number {
  if (tree.kind === "pane") {
    return LEAST[axis];
  }
  const a = least(tree.a, axis);
  const b = least(tree.b, axis);
  return tree.axis === axis ? a + GAP + b : Math.max(a, b);
}

/** Follows the ratio, but gives both sides their minimum. */
function share(split: Extract<Tree, { kind: "split" }>, room: number): number {
  const lo = least(split.a, split.axis);
  const hi = room - least(split.b, split.axis);
  return Math.round(lo > hi ? (room * lo) / (lo + room - hi) : Math.min(hi, Math.max(lo, room * split.ratio)));
}

export function clampRatio(tree: Tree, path: string, span: Rect, ratio: number): number {
  const split = at(tree, path);
  if (split.kind === "pane") {
    return ratio;
  }
  const room = (split.axis === "row" ? span.w : span.h) - GAP;
  const lo = least(split.a, split.axis) / room;
  const hi = 1 - least(split.b, split.axis) / room;
  return lo > hi ? 0.5 : Math.min(hi, Math.max(lo, ratio));
}

export function layout(tree: Tree, rect: Rect): { panes: Map<string, Rect>; dividers: Divider[] } {
  const out = { panes: new Map<string, Rect>(), dividers: [] as Divider[] };
  const walk = (node: Tree, r: Rect, path: string) => {
    if (node.kind === "pane") {
      out.panes.set(node.id, r);
      return;
    }
    if (node.axis === "row") {
      const w = share(node, r.w - GAP);
      walk(node.a, { ...r, w }, path + "a");
      walk(node.b, { ...r, x: r.x + w + GAP, w: r.w - w - GAP }, path + "b");
      out.dividers.push({ path, axis: "row", rect: { ...r, x: r.x + w, w: GAP }, span: r });
    } else {
      const h = share(node, r.h - GAP);
      walk(node.a, { ...r, h }, path + "a");
      walk(node.b, { ...r, y: r.y + h + GAP, h: r.h - h - GAP }, path + "b");
      out.dividers.push({ path, axis: "column", rect: { ...r, y: r.y + h, h: GAP }, span: r });
    }
  };
  walk(tree, rect, "");
  return out;
}

export function neighbor(rects: ReadonlyMap<string, Rect>, from: string, dir: Dir): string | null {
  const r = rects.get(from);
  if (!r) {
    return null;
  }
  let best: { id: string; distance: number; overlap: number } | null = null;
  for (const [id, o] of rects) {
    if (id === from) {
      continue;
    }
    const distance =
      dir === "left" ? r.x - (o.x + o.w) : dir === "right" ? o.x - (r.x + r.w) : dir === "up" ? r.y - (o.y + o.h) : o.y - (r.y + r.h);
    const across = axisOf(dir) === "row" ? [r.y, r.y + r.h, o.y, o.y + o.h] : [r.x, r.x + r.w, o.x, o.x + o.w];
    const overlap = Math.min(across[1], across[3]) - Math.max(across[0], across[2]);
    if (distance < 0 || overlap <= 0) {
      continue;
    }
    if (!best || distance < best.distance || (distance === best.distance && overlap > best.overlap)) {
      best = { id, distance, overlap };
    }
  }
  return best?.id ?? null;
}
