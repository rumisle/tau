import { expect, test } from "nsh/test";
import { bare, bestOf, fromMatch, inARow, pieces, rangesIn, shareAt, type Term } from "./search";

const term = (tokens: string[], more: Partial<Term> = {}): Term => ({ tokens, prefix: false, variants: [], ...more });
const found = (text: string, ...terms: Term[]) => pieces(text, rangesIn(text, terms)).filter((p) => p.hit).map((p) => p.text);

test("words match whole, without case or accents; the one being typed by its start; a typo as the server says", () => {
  expect(found("The Café, a cafeteria", term(["cafe"]))).toEqual(["Café"]);
  expect(found("The Café, a cafeteria", term(["cafe"], { prefix: true }))).toEqual(["Café", "cafe"]);
  expect(found("after compaction", term(["compacton"], { variants: ["compaction"] }))).toEqual(["compaction"]);
});

test("a phrase is its words in a row; Han characters match wherever they stand, beside Latin words too", () => {
  expect(found("split pane, pane split", term(["pane", "split"]))).toEqual(["pane split"]);
  expect(found("重做分屏动画和NSH的分屏", term(["分", "屏"]), term(["nsh"]))).toEqual(["分屏", "NSH", "分屏"]);
});

test("a find of words apart stands where they are closest together", () => {
  const text = "Section 1. Paragraph 1.1: of 5. Paragraph 5.1: here. Paragraph 1.5";
  const terms = [term(["paragraph"]), term(["5"]), term(["1"])];
  expect(rangesIn(text, terms)[bestOf(text, terms)][0]).toBe(text.indexOf("Paragraph 5.1"));
  expect(bestOf(text, [terms[0]])).toBe(0);
});

test("a place in a text is as far down it as its lines are, not its letters", () => {
  const text = `${"a\n".repeat(9)}${"b".repeat(100)}`;
  expect(shareAt(text, 0, 10)).toBe(0);
  expect(shareAt(text, 18, 100)).toBeGreaterThan(0.8);
  expect(shareAt(text, 18, 10)).toBeLessThan(0.5);
});

test("the pieces make the text again", () => {
  const text = "a b a";
  expect(pieces(text, rangesIn(text, [term(["a"])])).map((p) => p.text).join("")).toBe(text);
  expect(pieces(text, [])).toEqual([{ text, hit: false }]);
});

test("an excerpt loses its Markdown's marks, and keeps its matches", () => {
  const text = "### 中文说明 the **还没做完** part, `a.ts` | b | |---|---| x";
  const at = text.indexOf("没做");
  const { text: said, ranges } = bare({ text, ranges: [[at, at + 2]] });
  expect(said).toBe("中文说明 the 还没做完 part, a.ts b x");
  expect(said.slice(...ranges[0])).toBe("没做");
});

test("an excerpt from its first match on keeps the marks on their words", () => {
  const text = "a long way to go before the spring";
  const near = fromMatch({ text, ranges: [[28, 34]] });
  expect(near.text.slice(...near.ranges[0])).toBe("spring");
  expect(near.text.startsWith("…")).toBe(true);
  expect(fromMatch({ text, ranges: [[2, 6]] }).text).toBe(text);
});

test("what is typed to find in a chat is its words in a row", () => {
  expect(["step 4", ' "checking  whe', "发布 计划", "-x"].map(inARow)).toEqual(["step-4", "checking-whe", "发布-计划", "x"]);
});
