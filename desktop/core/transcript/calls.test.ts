import { expect, test } from "nsh/test";
import { callOf } from "./calls";

const said = (text: string, details?: unknown) => ({ content: [{ type: "text", text }], details });

test("a change of memory is shown as the change, not as its version", () => {
  const args = { command: "str_replace", path: "/projects/notes.md", version: 3, old_str: "one\ntwo", new_str: "one\nthree\nfour" };
  expect(callOf("memory", args, said("Changed /projects/notes.md (version 4)."))).toEqual({ name: "Edit Memory", about: "projects/notes.md", diff: true, output: "- one\n- two\n+ one\n+ three\n+ four" });
  expect(callOf("memory", args, { ...said("old_str is not in the file"), isError: true }).output).toBe("old_str is not in the file");
});

test("memory is read without line numbers, and its list of files without sizes", () => {
  expect(callOf("memory", { command: "view", path: "/a.md" }, said("/a.md, version 440, with line numbers:\n     1\t---\n     2\t- b")).output).toBe("---\n- b");
  expect(callOf("memory", { command: "view", path: "/" }, said("/: 2 files (size, version, path, description)\n4.9K\t443\t/a.md\tAbout a\n1.8K\t437\t/b.md"))).toEqual({ name: "Read Memory", about: "all files", output: "a.md: About a\nb.md" });
});

test("a timer says when it fires, and its prompt is read as prose", () => {
  const once = { title: "Tell them", schedule: "Once", rule: { kind: "once", at: new Date(2026, 11, 30, 9, 30).getTime() } };
  expect(callOf("timer", { action: "set", title: "Tell them", at: "2026-12-30 09:30", prompt: "Say it." }, said("Set.", { timer: once }))).toEqual({ name: "Set Timer", about: "Tell them", note: "Wed Dec 30 at 09:30, once", prose: "Say it." });
  const weekly = { title: "Shows", schedule: "Every Mon at 20:00", rule: { kind: "recur" } };
  expect(callOf("timer", { action: "update", id: 4, prompt: "Look." }, said("Updated.", { timer: weekly }))).toEqual({ name: "Change Timer", about: "Shows", note: undefined, prose: "Look." });
  expect(callOf("timer", { action: "update", id: 4, time: "20:00" }, said("Updated.", { timer: weekly })).note).toBe("Every Mon at 20:00");
  expect(callOf("timer", { action: "quiet" }, said("Quiet: this answer will not notify the user."))).toEqual({ about: "Nothing to tell", note: "no notification", output: undefined });
});

test("past chats are read as words, not as JSON", () => {
  const found = said(JSON.stringify({ hits: [{ chat: { title: "Plans" }, text: "the «plan» is" }] }));
  expect(callOf("history_search", { query: "plan" }, found)).toEqual({ about: "plan", output: "Plans\nthe plan is" });
  const read = said(JSON.stringify({ chat: { title: "Plans" }, entries: [{ parts: [{ kind: "user", text: "Hi" }, { kind: "assistant", text: "Hello" }] }] }));
  expect(callOf("history_read", { link: "tau://a/1" }, read)).toEqual({ about: "Plans", output: "User: Hi\n\nAgent: Hello" });
  expect(callOf("history_read", { link: "tau://a/1" }, said("not json")).output).toBe("not json");
});
