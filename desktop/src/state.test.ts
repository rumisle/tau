import { expect, test } from "nsh/test";
import * as S from "./state";

const w = "main";
const ids = () => S.session(w).tabs.map((t) => t.id);
const here = () => S.tab(w).id;

function begin(n: number) {
  S.reset();
  S.newSession(w, "work", "a:1");
  for (const s of S.workspace().sessions.slice(0, -1)) S.closeSession(w, s.id);
  for (let i = 1; i < n; i++) S.newTab(w, S.know({ id: `chat${i}`, kind: "chat", title: `Chat ${i}`, detail: "" }));
  S.selectTab(w, 0);
}

test("a tab closed goes back to the one it was opened from, and to its neighbour once another was picked", () => {
  begin(4);
  const [first, , , last] = ids();
  S.newTab(w);
  S.closeTab(w);
  expect(here()).toBe(first);
  S.newTab(w);
  const aside = here();
  S.selectTab(w, 3);
  S.show(w, S.session(w).id, aside);
  const after = ids()[ids().indexOf(aside) + 1];
  S.closeTab(w);
  expect(here()).toBe(after);
  S.show(w, S.session(w).id, last);
  S.closeTab(w);
  expect(here()).toBe(ids().at(-1)!);
});

test("a session's last chat gives way to a new tab, which closes the session; undone, all is back", () => {
  begin(1);
  S.newSession(w, "aside", "a:1");
  S.newTab(w, S.know({ id: "chat9", kind: "chat", title: "Chat 9", detail: "" }));
  S.closeOtherTabs(w);
  S.closeFocused(w);
  expect([ids().length, S.viewOf(S.tab(w), S.tab(w).focus)!.kind, S.canClose(w)]).toEqual([1, "new", true]);
  S.closeFocused(w);
  expect([S.session(w).name, S.canClose(w)]).toEqual(["work", false]);
  S.undoClose(w);
  expect(S.session(w).name).toBe("aside");
  S.undoClose(w);
  expect(S.viewOf(S.tab(w), S.tab(w).focus)!.id).toBe("chat9");
});

test("a tab moves into the one shown, beside its panes; a pane moves out to a tab of its own", () => {
  begin(3);
  const [first, second] = ids();
  S.mergeTab(w, second);
  expect([ids().length, here(), S.allPanes(S.tab(w)).length, S.viewOf(S.tab(w), S.tab(w).focus)!.id]).toEqual([2, first, 2, S.viewOf(S.tab(w), S.tab(w).focus)!.id]);
  S.paneToTab(w);
  expect([ids().length, S.allPanes(S.tab(w)).length, here() !== first]).toEqual([3, 1, true]);
  S.selectTab(w, 0);
  expect(S.allPanes(S.tab(w)).length).toBe(1);
});

test("an open chat picked in a pane beside others comes there; picked in a tab of its own, its tab shows", () => {
  begin(3);
  const chat = S.workspace().views.chat1;
  const views = () => S.session(w).tabs.map((t) => S.allPanes(t).map((p) => t.views[p]).join("+"));
  const second = ids().find((_, i) => views()[i] === "chat1")!;
  S.bring(w, chat, "a:1");
  expect([here(), ids().length]).toEqual([second, 3]);
  S.selectTab(w, 0);
  S.splitFocused(w, "right");
  S.bring(w, chat, "a:1");
  expect([ids().length, ids().includes(second), S.viewOf(S.tab(w), S.tab(w).focus)!.id]).toEqual([2, false, "chat1"]);
  S.splitFocused(w, "down");
  S.bring(w, chat, "a:1");
  expect([S.allPanes(S.tab(w)).length, S.viewOf(S.tab(w), S.tab(w).focus)!.id]).toEqual([2, "chat1"]);
});

test("a chat dropped on a pane opens beside it, or in it; on the tabs, as one of them", () => {
  begin(2);
  const chat = (id: string): S.ViewInfo => ({ id, kind: "chat", title: id, detail: "" });
  const pane = S.tab(w).focus;
  S.openAt(w, chat("x"), pane, "left");
  expect([S.allPanes(S.tab(w)).length, S.viewOf(S.tab(w), S.tab(w).focus)!.id, S.tab(w).tree]).toEqual([2, "x", { kind: "split", axis: "row", ratio: 0.5, a: { kind: "pane", id: S.tab(w).focus }, b: { kind: "pane", id: pane } }]);
  S.openIn(w, chat("y"), pane);
  expect([S.allPanes(S.tab(w)).length, S.viewOf(S.tab(w), pane)!.id, S.tab(w).focus]).toEqual([2, "y", pane]);
  S.openIn(w, chat("x"), pane);
  expect([S.viewOf(S.tab(w), pane)!.id, S.viewOf(S.tab(w), S.tab(w).focus)!.id]).toEqual(["y", "x"]);
  const [, second] = ids();
  S.tabFor(w, chat("z"), undefined, second);
  expect([ids().length, ids().indexOf(here()), ids().indexOf(second)]).toEqual([3, 1, 2]);
  S.tabFor(w, chat("z"));
  expect([ids().length, ids().indexOf(here())]).toEqual([3, 2]);
});

test("a session closed goes back to the one the window came from, and a window closed can be opened again", () => {
  begin(1);
  const [one] = S.workspace().sessions;
  S.newSession(w, "two", "a:1");
  S.newSession(w, "three", "a:1");
  S.selectSession(w, one.id);
  S.newSession(w, "four", "a:1");
  S.closeSession(w);
  expect(S.session(w).id).toBe(one.id);
  S.newWindow(w);
  const other = S.workspace().windows[1];
  S.closeWindow(other.id);
  expect(S.workspace().windows.length).toBe(1);
  S.undoClose(w);
  expect(S.workspace().windows[1]).toEqual(other);
});

test("new sessions are never named alike", () => {
  S.reset();
  for (let i = 0; i < 80; i++) S.newSession("main", S.freshName());
  const names = S.workspace().sessions.map((s) => s.name);
  expect(new Set(names).size).toBe(names.length);
  S.reset();
});

test("a window closed is not opened again for a tab that has another of its own by now, nor by a name that is taken", () => {
  begin(2);
  const [, second] = ids();
  const own = () => S.workspace().windows.filter((x) => x.alone).map((x) => x.tab);
  S.tabToWindow(w, second);
  S.restoreTab(w, second);
  S.tabToWindow(w, second);
  S.undoClose(w);
  expect(own()).toEqual([second]);
  begin(2);
  S.newSession(w, "aside", "a:1");
  S.newTab(w);
  S.tabToWindow(w);
  const alone = S.workspace().windows[1].id;
  S.closeWindow(w);
  S.closeSession(alone);
  expect(S.workspace().windows.map((x) => x.id)).toEqual([w]);
  S.undoClose(w);
  S.undoClose(w);
  const names = S.workspace().windows.map((x) => x.id);
  expect([names.length, new Set(names).size]).toEqual([2, 2]);
});

test("a floating pane closed and undone floats again", () => {
  begin(1);
  S.splitFocused(w, "right");
  S.toggleFloat(w);
  const was = S.tab(w);
  S.closeFocused(w);
  expect(S.allPanes(S.tab(w)).length).toBe(1);
  S.undoClose(w);
  expect([S.tab(w).floats, S.tab(w).focus, S.tab(w).tree]).toEqual([was.floats, was.focus, was.tree]);
});
