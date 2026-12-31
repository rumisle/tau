import { expect, test } from "nsh/test";
import type { Dialog, Entry, JsonObject } from "../../../client/src/protocol.ts";
import type { Turn } from "../transcript";
import { locate } from "../../../extensions/chat/find";
import { Reader } from "./entries";

let next = 1;
const entry = (kind: string, model: object, data?: object) => ({ id: next++, kind, conversationId: 1, model: [model], data }) as unknown as Entry;
const user = (text: string, at: number) => entry("pi.user", { role: "user", content: text, timestamp: at });
const says = (content: object[], at: number, stopReason = "stop", more: object = {}) =>
  entry("pi.assistant", { role: "assistant", content, timestamp: at, durationMs: 2000, firstTokenMs: 500, stopReason, usage: { input: 1, output: 300, cacheRead: 9000, cacheWrite: 99 }, ...more });
const call = (id: string, name: string, args: object) => ({ type: "toolCall", id, name, arguments: args });
const result = (id: string, name: string, text: string, at: number, more: object = {}, data?: object) =>
  entry("pi.tool-result", { role: "toolResult", toolCallId: id, toolName: name, content: [{ type: "text", text }], isError: false, durationMs: 700, timestamp: at, ...more }, data);
const text = (t: string) => ({ type: "text", text: t });
const thinking = (t: string) => ({ type: "thinking", thinking: t });

const chats = new Map<number, Partial<Dialog>>();
const read = (entries: Entry[], docs: object = {}, reader = new Reader({ view: (c) => `tau:x:${c}`, key: () => "3fbf1390", dialog: (c) => chats.get(c) as Dialog })) =>
  ({ reader, ...reader.transcript({ entries: new Map(entries.map((e) => [e.id, e])), docs: docs as JsonObject, hasOlder: false }, true) });
const kinds = (t: unknown) => (t as Turn).steps.map((s) => (s.kind === "tool" ? s.tool : s.kind));

test("a run is a turn: what set it off, its steps in order, and how it went", () => {
  const { items, usage } = read([
    user("look", 1000),
    says([thinking("hm"), text("Looking."), call("a", "bash", { command: "ls" })], 2000, "toolUse"),
    result("a", "bash", "x\ny", 4700),
    says([text("Two files.")], 5000),
    user("thanks", 90_000),
    says([text("Sure.")], 91_000),
  ]);
  expect(items.length).toBe(2);
  const t = items[0] as Turn;
  expect(t.user?.text).toBe("look");
  expect(kinds(t)).toEqual(["thinking", "text", "bash", "text"]);
  expect(t.steps[2]).toMatchObject({ about: "ls", output: "x\ny", ms: 700, at: 4000 });
  expect(t.ended).toMatchObject({ seconds: 6, firstToken: 0.5, tokensPerSecond: 200 });
  expect(usage.tokens).toBe(9400);
});

test("a message while it runs steers it; one after it was stopped begins another", () => {
  const { items } = read([
    user("go", 1000),
    says([call("b", "bash", { command: "sleep 9" })], 2000, "toolUse"),
    user("and that", 3000),
    result("b", "bash", "aborted", 4000, { isError: true }, { diagnostics: [{ code: "aborted" }] }),
    user("again", 5000),
    says([text("Yes.")], 6000),
  ]);
  expect(items.length).toBe(2);
  expect(kinds(items[0])).toEqual(["bash", "steer"]);
  expect((items[0] as Turn).steps[0]).toMatchObject({ stopped: true });
  expect((items[0] as Turn).ended?.stopped).toBe(true);
});

test("a run stopped between two steps ends there: what is said later is another", () => {
  const { items } = read([
    user("go", 1000),
    says([call("c", "bash", { command: "ls" })], 2000, "toolUse"),
    result("c", "bash", "x", 5000),
    user("steered", 5001),
    says([call("d", "bash", { command: "ls" })], 5002, "toolUse"),
    result("d", "bash", "x", 8000),
    user("later", 300_000),
    says([text("Yes.")], 301_000),
  ]);
  expect(items.map((t) => (t as Turn).ended?.stopped)).toEqual([true, undefined]);
  expect(kinds(items[0])).toEqual(["bash", "steer", "bash"]);
  expect(items.map((t) => (t as Turn).ended?.seconds)).toEqual([7, 3]);
});

test("what a channel says that no run took has nothing to say of one", () => {
  const said = (at: number) => entry("tau.channel", { role: "user", content: '<tau:channel name="#tau" from="2">\nhi\n</tau:channel>', timestamp: at }, { channel: "tau", from: 2, text: "hi" });
  const { items } = read([said(1000), said(1600)]);
  expect(items.map((t) => (t as Turn).ended?.none)).toEqual([true]);
  expect((items[0] as Turn).ended?.stopped).toBe(undefined);
});

test("a run that rests is not said to have worked, nor to be stopped, while nothing says it ended", () => {
  const entries = [
    user("go", 1000),
    says([call("r", "bash", { command: "ls" })], 1000, "toolUse"),
    result("r", "bash", "x", 4000),
    says([thinking("hm"), text("Done.")], 34_000),
  ];
  expect((read(entries).items[0] as Turn).ended?.seconds).toBe(5);
  const open = entries.slice(0, 3);
  expect((read(open).items[0] as Turn).ended).toMatchObject({ none: true });
  expect((read(open, { "pi.live": { runFailure: { reason: "aborted" } } }).items[0] as Turn).ended).toMatchObject({ stopped: true });
});

test("an answer a restart cut off is replaced by the one asked again, and has not stopped meanwhile", () => {
  const asked = user("go", 1000);
  const cut = { ...says([text("Half")], 2000, "aborted"), byTaskId: 7 };
  const whole = { ...says([text("Half and half")], 9000), byTaskId: 7 };
  const words = (t: Turn) => t.steps.map((s) => (s.kind === "text" ? s.markdown : s.kind));
  const only = read([asked, cut]).items[0] as Turn;
  expect([words(only), only.ended?.stopped]).toEqual([["Half"], true]);
  expect((read([asked, cut], { "pi.live": { run: { taskId: 7 } } }).items[0] as Turn).ended).toBe(undefined);
  expect(words(read([asked, cut, whole]).items[0] as Turn)).toEqual(["Half and half"]);
});

test("what streams goes on the end of the last turn, and is the same steps once it is in", () => {
  const asked = user("go", 1000);
  const part = { role: "assistant", timestamp: 2000, content: [thinking("hm"), text("It is")] };
  const { reader, items } = read([asked], { "pi.live": { run: { taskId: 1 }, generation: { attempt: 1, message: part } } });
  const t = items[0] as Turn;
  expect(t.ended).toBe(undefined);
  expect(t.steps[1]).toMatchObject({ kind: "text", markdown: "It is", streaming: true });
  const after = read([asked, says([thinking("hm"), text("It is so.")], 2000)], {}, reader).items[0] as Turn;
  expect(after.steps.map((s) => s.id)).toEqual(t.steps.map((s) => s.id));
  expect(after.steps[1]).toMatchObject({ markdown: "It is so.", streaming: undefined });
  expect(after.ended?.seconds).toBe(3);
});

test("a turn that is over stays the same object while the next one streams", () => {
  const entries = [user("a", 1000), says([text("A.")], 2000), user("b", 5000)];
  const live = (t: string) => ({ "pi.live": { run: {}, generation: { message: { timestamp: 6000, content: [text(t)] } } } });
  const { reader, items } = read(entries, live("B"));
  expect(read(entries, live("Bee"), reader).items[0] === items[0]).toBe(true);
});

test("a failed answer is asked again in silence, and stands only when the run ends on it", () => {
  const entries = [user("a", 1000), says([], 2000, "error", { errorMessage: '429 {"error":{"type":"rate_limit_error","message":"Slow down"}}' })];
  const trying = read(entries, { "pi.live": { run: {}, generation: { attempt: 1, retry: { at: 1, error: "429 rate limit" } } } }).items[0] as Turn;
  expect(trying.retry).toEqual({ reason: "The provider is over its limit", attempt: 2 });
  expect(trying.failure).toBe(undefined);
  expect((read(entries).items[0] as Turn).failure).toEqual({ reason: "The provider is over its limit", detail: "429: Slow down" });
  const good = read([...entries, says([text("A.")], 9000)]).items[0] as Turn;
  expect(good.failure).toBe(undefined);
  expect(kinds(good)).toEqual(["text"]);
});

test("a subagent works until it reports, which wakes the agent in a turn of its own", () => {
  const entries = [
    user("ask", 1000),
    says([call("s", "subagent", { action: "spawn", name: "digger", message: "Dig." })], 2000, "toolUse"),
    result("s", "subagent", "Started", 4100, { details: { conversationId: 7 } }),
    says([text("Asked.")], 5000),
  ];
  chats.set(7, { busy: true, last: { id: 1, kind: "pi.assistant", role: "assistant", text: "**Digging** now" } });
  const { reader, items } = read(entries);
  expect((items[0] as Turn).steps[0]).toMatchObject({ kind: "subagent", view: "tau:x:7", name: "digger", ms: undefined, doing: "Digging now" });
  expect([...reader.children]).toEqual([7]);
  chats.set(7, { busy: false });
  const report = entry("tau.subagent-report", { role: "user", timestamp: 64_000, content: '<subagent name="digger" conversation="7" status="answered">\nFound **it**.\n</subagent>' });
  const after = read([...entries, report, says([text("Found.")], 65_000)], {}, reader).items as Turn[];
  expect(after[0].steps[0]).toMatchObject({ ms: 60_000, result: "Found it." });
  expect(after[1].notice).toMatchObject({ from: "subagent", title: "digger answered", markdown: "Found **it**." });
});

test("a command its call left running runs on, and says how it ended", () => {
  const entries = [
    user("build", 1000),
    says([call("c", "bash", { command: "make" })], 2000, "toolUse"),
    result("c", "bash", "<harness>\nrunning\n</harness>", 4000, {}, { diagnostics: [{ code: "running" }] }),
    says([text("Building.")], 5000),
  ];
  const { reader, items } = read(entries);
  expect((items[0] as Turn).steps[0].ms).toBe(undefined);
  expect((items[0] as Turn).steps[0]).toMatchObject({ kind: "tool", output: undefined });
  const done = entry("tau.command", { role: "user", content: "…", timestamp: 70_000 }, { callId: "c", command: "make", state: "exited", code: 2, startedAt: 4000, at: 64_000, tail: "oh no" });
  const after = read([...entries, done, says([text("It failed.")], 71_000)], {}, reader).items as Turn[];
  expect(after[0].steps[0]).toMatchObject({ ms: 60_000, failed: true, output: "oh no" });
  expect(after[1].notice).toMatchObject({ title: "Command failed with exit 2", about: "make", took: 60_000 });
});

test("versions of an edited message not shown are left out", () => {
  const a = user("old", 1000);
  const b = says([text("Old.")], 2000);
  const c = user("new", 3000);
  const { items } = read([a, b, c, says([text("New.")], 4000)], {
    "tau.versions": { hidden: [[a.id, b.id]], groups: { g: { current: 1, versions: [{ message: a.id }, { message: c.id }] } } },
  });
  expect(items.length).toBe(1);
  expect(items[0]).toMatchObject({ user: { text: "new" }, versions: { count: 2, shown: 1 } });
});

test("a run whose start is not loaded waits for it", () => {
  const entries = new Map([says([text("…")], 1000), user("b", 5000), says([text("B.")], 6000)].map((e) => [e.id, e]));
  const reader = new Reader({ view: String, key: () => "", dialog: () => undefined });
  expect(reader.starts({ entries, docs: {}, hasOlder: true })).toBe(1);
  expect(reader.starts({ entries, docs: {}, hasOlder: false })).toBe(2);
});

test("a match is found where it is: in a message, in an answer, in a thought under its folds", () => {
  const asked = user("why springs", 1000);
  const worked = says([thinking("springs feel right"), call("k", "bash", { command: "ls" })], 2000, "toolUse");
  const said = says([text("Because springs.")], 5000);
  const { items } = read([asked, worked, result("k", "bash", "", 4000), said]);
  const terms = [{ tokens: ["springs"], prefix: false, variants: [] }];
  const at = (entryId: number, kind: "user" | "assistant" | "reasoning") => locate(items, { entryId, kind, time: 0 }, terms);
  const steps = (items[0] as Turn).steps;
  expect(at(asked.id, "user")).toEqual({ index: 0, key: items[0].id, folds: [] });
  expect(at(said.id, "assistant")).toEqual({ index: 0, key: steps[2].id, folds: [] });
  expect(at(worked.id, "reasoning")).toEqual({ index: 0, key: steps[0].id, folds: [`run:${steps[0].id}`, steps[0].id] });
});

test("a channel is its messages, by the chats' names; one that woke nobody is no run in the chat it reached", () => {
  chats.set(7, { title: "Fix the build" });
  const post = (from: unknown, words: string) => ({ ...entry("tau.channel.message", {}), data: { text: words, from, title: "As it was", at: 5000 }, model: undefined }) as unknown as Entry;
  const all = [post({ conversationId: 7, callId: "c" }, "red, @7"), post("user", "ok")];
  const reader = new Reader({ view: String, key: () => "3fbf1390", dialog: (c) => chats.get(c) as Dialog });
  const { items } = reader.transcript({ entries: new Map(all.map((e) => [e.id, e])), docs: {}, hasOlder: false, channel: true }, true);
  expect(items).toMatchObject([
    { kind: "post", from: { chat: 7, name: "Fix the build" }, text: "red, [@Fix the build](tau://3fbf1390/7?mention=1)" },
    { kind: "post", text: "ok" },
  ]);
  const reached = { ...entry("tau.channel", {}), data: { channel: "tau", conversationId: 3, entry: 4, from: "user", text: "hi" } } as unknown as Entry;
  expect((read([reached]).items[0] as Turn).ended).toMatchObject({ none: true });
});
