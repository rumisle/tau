import { expect, test } from "nsh/test";
import { match } from "./fuzzy";

test("a label holding the query matches best at its start, then at a word's start, and shows where", () => {
  expect(match("Split Pane Up", "spl")!.hit).toEqual([0, 3]);
  expect(match("Disable Autobalance Splits", "spl")!.hit).toEqual([20, 23]);
  expect(match("Split Pane Up", "spl")!.score).toBeGreaterThan(match("Disable Autobalance Splits", "spl")!.score);
  expect(match("Disable Autobalance Splits", "spl")!.score).toBeGreaterThan(match("Enable Display P3", "spl")!.score);
});

test("letters in order match less well, the initials best, and show nothing", () => {
  const tab = match("New Tab", "nwt")!;
  expect(tab.hit).toBe(null);
  expect(tab.score).toBeGreaterThan(match("Show Back and Forward Buttons", "nwt")!.score);
  expect(match("Focus Pane Left", "spl")!.score).toBeLessThan(match("Split Pane Up", "spl")!.score);
  expect(match("axy x", "xy")).not.toBe(null);
  expect(match("New Tab", "zz")).toBe(null);
});
