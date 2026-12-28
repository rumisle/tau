import { afterEach, expect, test } from "nsh/test";
import { untracked } from "nsh";
import { RequestError, type TauClient } from "../../../client/src/connection.ts";
import type { OutgoingMessage } from "../../../client/src/outbox.ts";
import type { Entry, Push } from "../../../client/src/protocol.ts";
import { live } from "../transcript";
import { caught, Chat, type Home, lost } from "./chat";

/** A server with one chat, 7, of `n` questions, which answers when told to. */
function server(n: number) {
  const entries = Array.from({ length: n }, (_, i) => user(i + 1));
  const listeners = new Set<(p: Push) => void>();
  const waiting: (() => void)[] = [];
  const asked: string[] = [];
  let heard = false;
  let missing = false;
  const answers: Record<string, (p: any) => unknown> = {
    "conversation.subscribe": ({ after = 0, limit }) => {
      heard = true;
      const fresh = entries.filter((e) => e.id > after);
      return { docs: {}, head: 1, entries: after ? fresh : fresh.slice(-limit), hasOlder: !after && fresh.length > limit, submissions: [] };
    },
    "conversation.unsubscribe": () => void (heard = false),
    "conversation.history": ({ before, limit }) => {
      const older = entries.filter((e) => e.id < before);
      return { entries: older.slice(-limit), hasOlder: older.length > limit };
    },
  };
  const client = {
    on: (f: (p: Push) => void) => (listeners.add(f), () => listeners.delete(f)),
    request: (method: string, params: object) =>
      new Promise((resolve, reject) => {
        asked.push(method.replace("conversation.", ""));
        waiting.push(() => (missing ? reject(new RequestError("not_found", "no such chat")) : resolve(answers[method]?.(params))));
      }),
  } as unknown as TauClient;
  return {
    client,
    asked,
    async answer(times = 20) {
      for (let i = 0; i < times; i++) {
        waiting.splice(0).forEach((f) => f());
        await new Promise((r) => setTimeout(r, 0));
      }
    },
    say(text: string) {
      const e = user(entries.length + 1, text);
      entries.push(e);
      if (heard) for (const f of [...listeners]) f({ event: "conv.commit", conversationId: 7, entries: [e] } as unknown as Push);
    },
    lose: () => (missing = true),
  };
}
const user = (id: number, text = `question ${id}`) => ({ id, kind: "pi.user", at: 0, model: [{ role: "user", content: text }] }) as unknown as Entry;

let last: Chat | undefined;
afterEach(() => last?.end());
function chatOn(s: ReturnType<typeof server>) {
  const came: number[] = [];
  const outgoing: OutgoingMessage[] = [];
  let client: TauClient | undefined = s.client;
  const home: Home = {
    name: "test",
    outbox: { itemsOf: () => outgoing, apply: () => {}, refreshSettled: () => {}, matchPlacements: () => {}, settle: () => {} } as unknown as Home["outbox"],
    loaded: Promise.resolve(),
    serverId: () => undefined,
    key: () => "",
    client: () => client,
    view: (id) => `chat-test:${id}`,
    dialog: () => undefined,
    model: () => undefined as never,
    came: (c) => void came.push(c.replica.entries.size),
  };
  live.set(home.view(7), undefined);
  caught.set(home.view(7), undefined);
  lost.set(home.view(7), undefined);
  const chat = (last = new Chat(home, 7));
  const says = (text: string) => JSON.stringify(untracked(() => live.of(home.view(7))) ?? "").includes(text);
  return { chat, says, outgoing, came, caught: () => !!untracked(() => caught.of(home.view(7))), lost: () => !!untracked(() => lost.of(home.view(7))), connect: (c?: TauClient) => (client = c) };
}

test("shown, it is read, and says what comes from then on; off the screen it is quiet", async () => {
  const s = server(3);
  const c = chatOn(s);
  c.chat.show(true);
  await s.answer();
  expect([c.says("question 3"), c.chat.state, c.caught()]).toEqual([true, "current", true]);
  s.say("while it is there");
  expect(c.says("while it is there")).toBe(true);
  c.chat.show(false);
  await s.answer();
  s.say("while it is not");
  expect([c.says("while it is not"), c.chat.state, c.caught(), s.asked.at(-1)]).toEqual([false, "behind", false, "unsubscribe"]);
  c.chat.show(true);
  await s.answer();
  expect([c.says("while it is not"), c.chat.state]).toEqual([true, "current"]);
});

test("left while it is read, and come back to before that ends: it hears what comes", async () => {
  const s = server(3);
  const c = chatOn(s);
  c.chat.show(true);
  await s.answer(0);
  await new Promise((r) => setTimeout(r, 20));
  expect(s.asked).toEqual(["subscribe"]);
  c.chat.show(false);
  c.chat.show(true);
  await s.answer();
  s.say("after all that");
  expect([c.says("after all that"), c.chat.state]).toEqual([true, "current"]);
});

test("left while more of it is read, and come back to: it hears what comes", async () => {
  const s = server(500);
  const c = chatOn(s);
  c.chat.show(true);
  await s.answer();
  void c.chat.loadOlder();
  await new Promise((r) => setTimeout(r, 0));
  expect(s.asked.at(-1)).toBe("history");
  c.chat.show(false);
  c.chat.show(true);
  await s.answer();
  s.say("after all that");
  expect([c.says("after all that"), c.chat.state]).toEqual([true, "current"]);
});

test("left while it is read, and not come back to: the server need not tell of it", async () => {
  const s = server(3);
  const c = chatOn(s);
  c.chat.show(true);
  await new Promise((r) => setTimeout(r, 20));
  c.chat.show(false);
  await s.answer();
  expect([c.chat.state, c.caught(), s.asked.at(-1)]).toEqual(["behind", false, "unsubscribe"]);
});

test("one that its server does not have is said to be lost", async () => {
  const s = server(0);
  s.lose();
  const c = chatOn(s);
  c.chat.show(true);
  await s.answer();
  expect([c.lost(), c.chat.state]).toEqual([true, "behind"]);
});

test("two old entries asked for at once: each is there when it is said to be", async () => {
  const s = server(1500);
  const c = chatOn(s);
  c.chat.show(true);
  await s.answer();
  const first = Promise.all([c.chat.reach(900), c.chat.reach(20)]);
  await s.answer(40);
  expect([await first, c.chat.replica.entries.has(20), c.chat.state]).toEqual([[true, true], true, "current"]);
});

test("what is sent in a chat that was never read here shows in it, the server away", async () => {
  const c = chatOn(server(3));
  c.connect(undefined);
  c.chat.show(true);
  c.chat.sent();
  expect(untracked(() => live.of("chat-test:7"))).toBe(undefined);
  c.outgoing.push({ requestId: "r1", text: "into the dark", state: { type: "pending" }, conversationId: 7, createdAt: 0 } as unknown as OutgoingMessage);
  c.chat.sent();
  expect(c.says("into the dark")).toBe(true);
});
