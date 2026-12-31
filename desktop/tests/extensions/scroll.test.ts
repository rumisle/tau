import { expect, test } from "nsh/test";
import { atEnd, begins, behind, came, CONTEXT, FOLLOW, outgrew, type Scroll, scrolled, settled } from "../../../extensions/chat/scroll";

const at = (offset: number) => ({ offset, height: 600, content: 2000 });
const END = 1400;
const is = (mode: Scroll["mode"], offset = END, over: Partial<Scroll> = {}): Scroll => ({ mode, unseen: false, ...at(offset), ...over });
const says = (s: Scroll) => `${s.mode}${s.unseen ? ", unseen" : ""}`;

test("scrolling up ends following and reaching the end begins it; running down after its end is neither", () => {
  expect(says(scrolled(is("following"), at(1000)))).toBe("reading");
  expect(says(scrolled(is("following"), at(END - FOLLOW)))).toBe("following");
  expect(says(scrolled(is("following", 900), at(1100)))).toBe("following");
  expect(says(scrolled(is("reading", 900, { unseen: true }), at(1100)))).toBe("reading, unseen");
  expect(says(scrolled(is("reading", 900, { unseen: true }), at(END - FOLLOW)))).toBe("following");
});

test("what it passes on its way somewhere says nothing: held where it was put, opening, or going to a match", () => {
  const held = { held: true };
  expect(says(scrolled(is("following"), at(300), held))).toBe("following");
  expect(says(scrolled(is("reading", 300, { unseen: true }), at(END), held))).toBe("reading, unseen");
  expect(says(scrolled(is("opening", 300), at(END)))).toBe("opening");
  expect(says(scrolled(is("going", 300), at(END)))).toBe("going");
  expect(says(settled(is("reading", END, { unseen: true })))).toBe("following");
  expect(says(settled(is("reading", 300, { unseen: true })))).toBe("reading, unseen");
  expect(says(settled(is("opening", END)))).toBe("opening");
  expect(says(settled(begins(false)))).toBe("following");
});

test("behind another window it follows until the last of what was seen is near the top, and no further", () => {
  const foot = 20;
  const back = behind(is("following"), true, foot);
  const seen = END + 600 - foot;
  expect(back.seen).toBe(seen);
  const more = (offset: number) => ({ offset, height: 600, content: offset + 600 });
  expect(says(scrolled(back, more(seen - CONTEXT)))).toBe("following");
  const stopped = scrolled(back, more(seen - CONTEXT + 1));
  expect(says(stopped)).toBe("reading, unseen");
  expect(says(scrolled(stopped, more(stopped.offset), { behind: true }))).toBe("reading");
  expect(says(behind(stopped, false, foot))).toBe("following");
  expect(says(behind({ ...stopped, content: 9000 }, false, foot))).toBe("reading, unseen");
  expect(behind(begins(false), true, foot).seen).toBe(undefined);
  expect(behind(is("reading", 300), true, foot).seen).toBe(undefined);
  expect(scrolled(begins(false), at(END), { behind: true, foot }).seen).toBe(seen);
});

test("what comes is news where it does not follow; more at once than the list follows by itself is gone after", () => {
  expect(["following", "opening", "reading", "going"].map((m) => says(came(is(m as Scroll["mode"]))))).toEqual(["following", "opening", "reading, unseen", "going, unseen"]);
  const grown = (s: Scroll, by: number) => outgrew({ ...s, content: s.content + by });
  expect([grown(is("following"), FOLLOW), grown(is("following"), FOLLOW + 1)]).toEqual([false, true]);
  expect([grown(is("reading"), 500), grown(is("following", END, { seen: 1980 }), 500), outgrew({ ...begins(false), content: 900 })]).toEqual([false, false, false]);
  expect(atEnd(begins(false))).toBe(true);
});
