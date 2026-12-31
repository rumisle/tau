import { expect, test } from "nsh/test";
import { linked, fromDoc, markdown, parse, preview, toDoc } from "../../../extensions/chat/quotes";

const two = "看这两处：\n<tau:quote>\n第一处\n有两行\n</tau:quote>\n这里不对，还有\n<tau:quote>\n第二处\n</tau:quote>\n以及 <tau:quote>几个字</tau:quote> 这种说法";

test("a message holds several quotes, its own words between them", () => {
  expect(parse(two).map((b) => b.kind)).toEqual(["text", "quote", "text", "quote", "text"]);
  expect(parse(two)[1]).toEqual({ kind: "quote", lines: ["第一处", "有两行"] });
});

test("the composer's document writes back the message it was read from", () => {
  expect(fromDoc(toDoc(two))).toBe(two);
  expect(fromDoc(toDoc("one\n\nthree"))).toBe("one\n\nthree");
});

test("a tag in quoted words stays words, and a tag never closed is text", () => {
  const doc = { type: "doc", content: [{ type: "quote", content: [{ type: "paragraph", content: [{ type: "text", text: "a </tau:quote> b" }] }] }] };
  expect(parse(fromDoc(doc))).toEqual([{ kind: "quote", lines: ["a </tau:quote> b"] }]);
  expect(parse("<tau:quote>\nopen")[0].kind).toBe("text");
});

test("a preview is the message's own words; a copy is Markdown", () => {
  expect(preview(two)).toBe("看这两处： 这里不对，还有 以及 几个字 这种说法");
  expect(preview("<tau:quote>\nonly this\n</tau:quote>")).toBe("only this");
  expect(markdown("<tau:quote>\nx\n</tau:quote>\ny")).toBe("> x\n\ny");
});

test("links in a message's words stand apart, without what ends the sentence", () => {
  expect(linked("See https://a.b/c?d=1, or (tau://3fbf1390/812/40).")).toEqual([
    { text: "See " },
    { text: "https://a.b/c?d=1", url: "https://a.b/c?d=1" },
    { text: ", or (" },
    { text: "tau://3fbf1390/812/40", url: "tau://3fbf1390/812/40" },
    { text: ")." },
  ]);
  expect(linked("看https://a.b。好")).toEqual([{ text: "看" }, { text: "https://a.b", url: "https://a.b" }, { text: "。好" }]);
  expect(linked("none")).toEqual([{ text: "none" }]);
});
