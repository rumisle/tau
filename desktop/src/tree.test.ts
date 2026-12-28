import { expect, test } from "nsh/test";
import * as T from "./tree";

const area = { x: 0, y: 0, w: 1008, h: 608 };

test("a split puts the new pane on its side, with half the room", () => {
  const tree = T.split(T.pane("a"), "a", "b", "right");
  expect(T.panes(tree)).toEqual(["a", "b"]);
  const r = T.layout(tree, area).panes;
  expect(r.get("a")).toEqual({ x: 0, y: 0, w: 500, h: 608 });
  expect(r.get("b")).toEqual({ x: 508, y: 0, w: 500, h: 608 });
  expect(T.panes(T.split(T.pane("a"), "a", "b", "up"))).toEqual(["b", "a"]);
});

test("closing a pane gives its room to its sibling, and remembers where it was", () => {
  const tree = T.split(T.split(T.pane("a"), "a", "b", "right"), "b", "c", "down");
  expect(T.placeOf(tree, "c")).toEqual({ beside: ["b"], dir: "down", ratio: 0.5 });
  const after = T.remove(tree, "c")!;
  expect(after).toEqual(T.split(T.pane("a"), "a", "b", "right"));
  expect(T.remove(T.pane("a"), "a")).toBe(null);
  const place = T.placeOf(tree, "a")!;
  expect(T.dock(T.remove(tree, "a")!, "a", place)).toEqual(tree);
  expect(T.dock(T.pane("c"), "a", place)).toEqual(T.split(T.pane("a"), "a", "c", "right"));
});

test("neighbors are found by direction, the nearest first", () => {
  const tree = T.split(T.split(T.pane("a"), "a", "b", "right"), "b", "c", "down");
  const r = T.layout(tree, area).panes;
  expect(T.neighbor(r, "a", "right")).toBe("b");
  expect(T.neighbor(r, "b", "down")).toBe("c");
  expect(T.neighbor(r, "c", "left")).toBe("a");
  expect(T.neighbor(r, "a", "left")).toBe(null);
});

test("a divider stops where a pane would go under its least width", () => {
  const tree = T.split(T.pane("a"), "a", "b", "right");
  expect(T.clampRatio(tree, "", area, 0.95)).toBe(1 - T.LEAST.row / (1008 - T.GAP));
  expect(T.clampRatio(tree, "", area, 0.01)).toBe(T.LEAST.row / (1008 - T.GAP));
  expect(T.clampRatio(tree, "", area, 0.4)).toBe(0.4);
});

test("moving a pane next to another, and trading places", () => {
  const tree = T.split(T.split(T.pane("a"), "a", "b", "right"), "b", "c", "down");
  expect(T.panes(T.move(tree, "c", "a", "up"))).toEqual(["c", "a", "b"]);
  expect(T.panes(T.swap(tree, "a", "c"))).toEqual(["c", "b", "a"]);
});

test("a window drawn in takes from the wider pane once the narrower has its least", () => {
  const tree: T.Tree = { kind: "split", axis: "row", ratio: 0.3, a: T.pane("a"), b: T.pane("b") };
  const widths = (w: number) => [...T.layout(tree, { x: 0, y: 0, w, h: 600 }).panes.values()].map((r) => r.w);
  expect(widths(1408)).toEqual([420, 980]);
  expect(widths(808)).toEqual([320, 480]);
  expect(widths(T.least(tree, "row"))).toEqual([320, 320]);
});
