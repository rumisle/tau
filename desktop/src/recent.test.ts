import { expect, test } from "nsh/test";
import * as R from "./recent";
import * as S from "./state";

const w = "main";

test("Next Tab goes by last use when set so: back and forth at a press, further back while held", () => {
  S.reset();
  S.newSession(w, "work", "a:1");
  while (S.session(w).tabs.length < 4) S.newTab(w, S.know({ id: `r${S.session(w).tabs.length}`, kind: "chat", title: "Chat", detail: "" }));
  const [a, b, c, d] = S.session(w).tabs.map((t) => t.id);
  const go = (id: string) => (S.show(w, S.session(w).id, id), R.usedTab(w, S.tab(w).id));
  const step = (by: 1 | -1, held: boolean) => (R.stepTab(w, by, held), R.usedTab(w, S.tab(w).id), S.tab(w).id);
  for (const t of [b, d, a, c]) go(t);
  R.setOrder("used");
  expect(step(1, false)).toBe(a);
  expect(step(1, false)).toBe(c);
  expect([step(1, true), step(1, true), step(1, true), step(1, true)]).toEqual([a, d, b, c]);
  expect(step(-1, true)).toBe(b);
  R.modifier("Control", false);
  expect(step(1, false)).toBe(c);
  S.closeTab(w, b);
  expect(step(1, false)).toBe(a);
  R.setOrder("bar");
  expect(step(1, false)).toBe(c);
});
