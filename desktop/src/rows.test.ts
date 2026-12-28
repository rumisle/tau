import { expect, test } from "nsh/test";
import { rower, rowOfStep } from "./rows";
import type { Item, Step, Turn } from "./transcript";

const text = (id: string, markdown: string, streaming?: true) => ({ id, kind: "text", at: 0, ms: 0, markdown, streaming }) as Step;
const tool = (id: string) => ({ id, kind: "tool", tool: "bash", about: "ls", at: 0, ms: 5 }) as Step;
const turn = (id: string, steps: Step[], over: Partial<Turn> = {}): Turn => ({ id, kind: "turn", started: 0, steps, user: { text: "do it", delivery: "delivered" } as Turn["user"], ended: { at: "", seconds: 1 }, ...over }) as Turn;
const shape = (rows: ReturnType<ReturnType<typeof rower>>) => rows.map((r) => `${r.id} ${r.kind}${r.first ? " first" : ""}${r.kind === "own" && r.foot ? " foot" : ""}`);

test("a turn is a row for what set it off, each stretch of work and each thing said", () => {
  const rows = rower()([turn("a", [tool("1"), tool("2"), text("3", "So."), tool("4"), text("5", "Done.")])]);
  expect(shape(rows)).toEqual(["a opener first", "a/run:0 run", "a/text:1 own", "a/run:2 run", "a/text:3 own foot"]);
  expect([rowOfStep(rows, "a", "2"), rowOfStep(rows, "a", "4"), rowOfStep(rows, "a", "gone")]).toEqual([1, 3, 0]);
  expect(shape(rower()([turn("b", [tool("1")])]))).toEqual(["b opener first", "b/run:0 run", "b/end end"]);
  expect(shape(rower()([turn("c", [tool("1"), text("2", "x")], { user: undefined })]))).toEqual(["c run first", "c/text:1 own foot"]);
});

test("while it works the last stretch goes on, waiting for its first step too", () => {
  const live = { ended: undefined };
  expect(shape(rower()([turn("a", [], live)]))).toEqual(["a opener first", "a/run:0 run"]);
  expect(shape(rower()([turn("a", [text("1", "x")], live)]))).toEqual(["a opener first", "a/text:0 own foot", "a/run:1 run"]);
  expect(shape(rower()([turn("a", [text("1", "x", true)], live)]))).toEqual(["a opener first", "a/text:0 own foot"]);
});

test("a row is the same while nothing of it changes", () => {
  const rows = rower();
  const [said, ran, more] = [text("1", "x"), tool("2"), tool("3")];
  const old = turn("a", [said]);
  const one = rows([old, turn("b", [said, ran], { ended: undefined })]);
  const two = rows([old, turn("b", [said, ran, more], { ended: undefined })] as Item[]);
  expect(two.map((r, i) => r === one[i])).toEqual([true, true, false, true, false]);
});
