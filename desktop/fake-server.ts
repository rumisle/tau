// A server for tests, in place of the socket: written chats, spoken in tau's protocol.

import { signal } from "nsh";

type Json = Record<string, any>;
const NOW = Date.now();
const DAY = 86_400_000;
const user = (text: string, at: number) => ({ kind: "pi.user", model: [{ role: "user", content: [{ type: "text", text }], timestamp: at }] });
const withPhoto = (entry: ReturnType<typeof user>, name: string) => {
  entry.model[0].content.unshift({ type: "text", text: `<attachments>\n<image name="/home/you/files/0123456789abcdef0123456789abcdef/${name}" type="image/png" bytes="900" width="100" height="80"/>\n</attachments>` });
  return entry;
};
const said = (text: string, at: number, more: Json = {}) => ({ kind: "pi.assistant", model: [{ role: "assistant", content: [{ type: "text", text }], stopReason: "stop", timestamp: at, durationMs: 12_000, ...more }] });
const ran = (command: string, output: string, at: number) => [
  { kind: "pi.assistant", model: [{ role: "assistant", content: [{ type: "toolCall", id: `call${at}`, name: "bash", arguments: { command } }], stopReason: "toolUse", timestamp: at, durationMs: 900 }] },
  { kind: "pi.tool-result", model: [{ role: "toolResult", toolCallId: `call${at}`, toolName: "bash", content: [{ type: "text", text: output }], timestamp: at + 1000, durationMs: 400 }] },
];

/** A call of the subagent tool, and its result. */
const subagent = (args: Json, child: number | undefined, at: number, output = "Started") => [
  { kind: "pi.assistant", model: [{ role: "assistant", content: [{ type: "toolCall", id: `call${at}`, name: "subagent", arguments: args }], stopReason: "toolUse", timestamp: at, durationMs: 900 }] },
  { kind: "pi.tool-result", model: [{ role: "toolResult", toolCallId: `call${at}`, toolName: "subagent", content: [{ type: "text", text: output }], details: child === undefined ? {} : { name: args.name, conversationId: child, action: args.action }, timestamp: at + 1000, durationMs: 100 }] },
];
const report = (name: string, child: number, text: string, at: number, status = "answered") => ({ kind: "tau.subagent-report", model: [{ role: "user", content: `<subagent name="${name}" conversation="${child}" status="${status}" then="idle until sent a message">\n${text}\n</subagent>`, timestamp: at }] });

const CHATS: { title: string; ago: number; entries: Json[]; more?: Json }[] = [
  { title: "Rain tomorrow", ago: 0, entries: [
    user("Do I need an umbrella tomorrow?", NOW - 60_000),
    ...ran("curl -s wttr.in/Shanghai", "Rain, 11°", NOW - 58_000),
    ...ran("curl -s wttr.in/Shanghai?format=j1", "{}", NOW - 55_000),
    said("Rain from ten, and wind after lunch. Take the umbrella, and the thicker coat if you will be out in the evening.", NOW - 50_000),
    withPhoto(user("And on Friday?", NOW - 20_000), "cat.png"),
    said("Dry, but cold: three degrees in the morning.", NOW - 18_000),
  ] },
  { title: "Dinner for six", ago: 3 * 3600_000, more: { unreadCount: 1 }, entries: [
    user("Six people on Saturday, one of them eats no meat. What can I cook that is mostly done the day before?", NOW - 3 * 3600_000),
    said("A **mushroom and chestnut stew**.\n\n1. Cook it on Friday\n2. Warm it slowly on Saturday\n3. Make only the rice and a salad fresh\n\n| | Friday | Saturday |\n|---|---|---|\n| Stew | 50 min | 20 min |\n| Rice | | 15 min |", NOW - 3 * 3600_000),
  ] },
  { title: "Train to Suzhou", ago: DAY, entries: [user("Which train gets me to Suzhou before nine?", NOW - DAY), said("The 8:02 from Hongqiao arrives at 8:27.", NOW - DAY)] },
  { title: "Bike tyre", ago: 2 * DAY, entries: [user("My back tyre loses air in a day. Valve or hole?", NOW - 2 * DAY), said("Pump it up and hold the valve under water in a cup.", NOW - 2 * DAY)] },
  { title: "Weekend in Suzhou", ago: 3 * DAY, entries: [
    user("Find us a hotel and a train.", NOW - 200_000),
    ...subagent({ action: "spawn", name: "hotels", message: "Find quiet hotels.\nUnder 600." }, 6, NOW - 190_000),
    ...subagent({ action: "spawn", name: "trains", message: "Which trains leave before nine?" }, 7, NOW - 180_000),
    said("Both are being looked up.", NOW - 170_000),
    report("hotels", 6, "The **Pingjiang Lodge** has a garden.", NOW - 100_000),
    ...subagent({ action: "status" }, undefined, NOW - 95_000, "hotels: idle\ntrains: working (running bash for 1m)"),
    said("One hotel so far.", NOW - 90_000),
  ] },
  { title: "hotels: Find quiet hotels.", ago: 100_000, more: { owner: 5 }, entries: [user("Find quiet hotels.\nUnder 600.", NOW - 189_000), said("The **Pingjiang Lodge** has a garden.", NOW - 100_000)] },
  { title: "trains: Which trains leave before nine?", ago: 100_000, more: { owner: 5, busy: true }, entries: [user("Which trains leave before nine?", NOW - 179_000), said("Looking at the timetable", NOW - 100_000)] },
  { title: "What to pack", ago: 4 * DAY, entries: [
    user("Make me a packing list.", NOW - 4 * DAY),
    { kind: "pi.assistant", model: [{ role: "assistant", content: [{ type: "toolCall", id: "w1", name: "widget", arguments: { action: "write", name: "Packing", html: "…" } }], stopReason: "toolUse", timestamp: NOW - 4 * DAY + 1000, durationMs: 900 }] },
    { kind: "pi.tool-result", model: [{ role: "toolResult", toolCallId: "w1", toolName: "widget", content: [{ type: "text", text: "Widget 1, version 1." }], details: { widget: "1", version: 1 }, timestamp: NOW - 4 * DAY + 2000, durationMs: 100 }] },
    said("Tick off what is in the bag.", NOW - 4 * DAY + 3000),
  ] },
];
/** The server half of the widgets, as far as tests need it. */
const PAGE = `<h2>Packing</h2><p id="tried"></p><div id="list"></div><p><button id="go">Send to tau</button> <button id="bad">Break</button></p>
<script>
  const items = { umbrella: "Umbrella", charger: "Charger", book: "Book" };
  tau.state.watch(({ packed = {} }) => { list.innerHTML = Object.entries(items).map(([id, name]) => '<label><input type="checkbox" value="' + id + '"' + (packed[id] ? " checked" : "") + "> " + name + "</label><br>").join(""); });
  list.onchange = (e) => tau.state.change((s) => { s.packed ??= {}; s.packed[e.target.value] = e.target.checked; });
  go.onclick = () => tau.send({ packed: Object.keys(tau.state.value.packed ?? {}) });
  bad.onclick = () => nothing.here();
  const no = (f) => { try { f(); return "yes"; } catch { return "no"; } };
  fetch("https://example.com").then(() => "yes", () => "no").then((fetched) => { tried.textContent = "storage " + no(() => localStorage.length) + ", fetch " + fetched; tau.send("by itself").catch(() => { tried.textContent += ", send by itself no"; }); });
</script>`;
const widget = { all: [{ id: "1", name: "Packing", chat: 8, versions: [NOW] }], pages: [PAGE], state: { value: {} as Json, revision: 0 } };
export const widgetSays = signal("");
const merge = (into: Json, patch: Json) => {
  for (const [k, v] of Object.entries(patch)) v === null ? delete into[k] : typeof v === "object" && !Array.isArray(v) ? merge((into[k] ??= {}), v) : (into[k] = v);
};
const valueOf = (name: string) => ({ "widgets.all": widget.all, "widgets.state/1": widget.state, "list.items": list, "subagents.depth": 2 })[name];
const tellValue = (name: string) => sockets.forEach((s) => s.push({ event: "extensions.value", value: name, now: JSON.parse(JSON.stringify(valueOf(name))) }));
function widgets(method: string, p: Json): unknown {
  if (method === "widgets.source") {
    widgetSays.set(`${widgetSays()} source ${p.version}`);
    return widget.pages[p.version - 1];
  }
  if (method === "widgets.change") {
    merge(widget.state.value, p.patch);
    widget.state.revision++;
    tellValue("widgets.state/1");
    return widget.state.revision;
  }
  widgetSays.set(`${widgetSays()} ${method.split(".")[1]} ${JSON.stringify(p.value ?? p.error)}`);
  return null;
}

let next = 1;
/** Numbered as they were written: the chat used last has the highest. */
const entries: Json[][] = CHATS.map(() => []);
for (const c of CHATS.toSorted((a, b) => b.ago - a.ago)) entries[CHATS.indexOf(c)] = c.entries.map((e) => ({ id: next++, conversationId: CHATS.indexOf(c) + 1, ...e }) as Json);
const dialogs = CHATS.map((c, i) => {
  const last = entries[i].at(-1)!;
  const { owner, ...more } = c.more ?? {};
  return { conversation: { id: i + 1, ...(owner ? { owner: { conversationId: owner } } : {}) }, title: c.title, last: { id: last.id, kind: last.kind, role: "assistant", text: last.model[0].content[0].text, timestamp: NOW - c.ago }, agent: {}, busy: false, unreadCount: 0, ...more };
});

const MODEL = { provider: "anthropic", modelId: "claude-opus-5" };
const LEVELS = ["off", "low", "medium", "high"];
const MODELS = [
  { ...MODEL, id: "claude-opus-5", name: "Claude Opus 5", thinkingLevels: LEVELS, contextWindow: 200_000 },
  { provider: "anthropic", id: "claude-haiku-5", name: "Claude Haiku 5", thinkingLevels: ["off"], contextWindow: 200_000 },
  { provider: "openai", id: "gpt-6", name: "GPT-6", thinkingLevels: LEVELS, contextWindow: 400_000 },
];
const settings: Json = { defaultModel: MODEL, defaultThinkingLevel: "high", cacheWarming: "off", compaction: { enabled: true, ratio: 0.9, maxTokens: 700_000 }, timeZone: null, systemTimeZone: "Asia/Shanghai", memory: { enabled: true, dreamScope: "memory" } };
const ACCOUNTS = {
  accounts: [{ id: "a1", provider: "anthropic", providerName: "Anthropic", type: "oauth", email: "me@home.example", plan: "Max", active: true, usage: { at: NOW, windows: [{ id: "5h", label: "Session", usedPercent: 42, resetsAt: NOW + 2 * 3600_000, seconds: 5 * 3600 }, { id: "7d", label: "Week", usedPercent: 91, resetsAt: NOW + 3 * DAY, seconds: 7 * 86_400 }] } }],
  ambient: [], logins: [],
  providers: [{ id: "anthropic", name: "Anthropic", oauth: { name: "Claude", subscription: true }, apiKey: { name: "API key" } }, { id: "openai", name: "OpenAI", apiKey: { name: "API key" } }],
};
const TIMER = { id: 1, conversationId: 1, title: "Umbrella", schedule: "Every day at 07:30", state: "active", nextAt: NOW + 6 * 3600_000, fires: 12, lastAt: NOW - DAY };
let memory: string | undefined = "- Lives in Shanghai\n- Takes the train to work";
const usage = (n: number) => {
  const of = (cost: number, replies: number) => ({ cost, input: 9000 * replies, output: 700 * replies, cacheRead: 60_000 * replies, cacheWrite: 4000 * replies, replies });
  const models = [{ model: "anthropic/claude-opus-5", ...of(41.2, 310) }, { model: "openai/gpt-6", ...of(7.4, 60) }];
  return {
    days: Array.from({ length: n }, (_, i) => ({ day: new Date(NOW - (n - 1 - i) * DAY).toISOString().slice(0, 10), models: { "anthropic/claude-opus-5": of(1 + (i % 5), 10), "openai/gpt-6": of(i % 3, 2) } })),
    models, conversations: [{ conversationId: 5, ...of(12, 40) }, { conversationId: 1, ...of(3, 12) }], total: { ...of(48.6, 370), conversations: 21 }, previous: of(40, 300),
  };
};
/** By chat: what it runs on, and its run. */
const docs: Json[] = CHATS.map(() => ({ "pi.agent": { model: MODEL, thinkingLevel: "high" } }));
const submissions: Json[] = [];
/** Tells of new entries, and of the chat as it is now. */
function commit(chat: number, added: Json[]) {
  entries[chat - 1].push(...added);
  const last = added.at(-1);
  const d = dialogs[chat - 1];
  if (last) d.last = { id: last.id, kind: last.kind, role: last.model[0].role, text: last.model[0].content[0]?.text ?? "", timestamp: Date.now() };
  dialogs[chat - 1] = { ...d };
  for (const s of sockets) {
    if (s.hears.has(chat)) s.push({ event: "conv.commit", conversationId: chat, docs: docs[chat - 1], entries: added });
    s.push({ event: "dialog", dialog: dialogs[chat - 1], version: `${next}` });
  }
}
const queue = (chat: number) => (docs[chat - 1] = { ...docs[chat - 1], "pi.inbox": { items: submissions.filter((s) => s.conversationId === chat && s.status === "queued").map((s) => ({ id: s.id, mode: s.whenBusy, content: s.text })) } });
/** Its agent answers at once, unless it was asked to take its time: then it works until it is told to finish. */
function submit(p: Json) {
  const chat = p.conversationId;
  const d = dialogs[chat - 1];
  const it: Json = { id: 1000 + submissions.length, conversationId: chat, requestId: p.requestId, status: "queued", text: p.content, whenBusy: p.whenBusy };
  submissions.push(it);
  const tell = () => sockets.forEach((s) => s.push({ event: "submission", record: { ...it } }));
  if (d.busy) return void setTimeout(() => (queue(chat), commit(chat, []), tell()), 0), it;
  if (p.edit !== undefined) docs[chat - 1] = { ...docs[chat - 1], "tau.versions": { hidden: [[p.edit, next - 1]], groups: { a: { current: 1, versions: [{ message: p.edit }, { message: next }] } } } };
  const e: Json = { id: next++, conversationId: chat, ...user(p.content, Date.now()) };
  Object.assign(it, { status: "placed", entry: e.id });
  d.busy = true;
  docs[chat - 1] = { ...docs[chat - 1], "pi.live": { run: { taskId: e.id }, generation: { attempt: 1, message: { role: "assistant", content: [{ type: "text", text: "Let me" }], timestamp: Date.now() } } } };
  setTimeout(() => {
    commit(chat, [e]);
    tell();
    if (!/take your time/.test(p.content)) setTimeout(() => finish(chat, false), 50);
  }, 0);
  return it;
}
export function finish(chat: number, stopped: boolean) {
  const d = dialogs[chat - 1];
  if (!d.busy) return;
  d.busy = false;
  const { "pi.live": _, ...rest } = docs[chat - 1];
  docs[chat - 1] = rest;
  const asked = entries[chat - 1].findLast((e) => e.kind === "pi.user")!.model[0].content[0].text;
  commit(chat, [{ id: next++, conversationId: chat, ...said(stopped ? "Let me" : `You said: ${asked}`, Date.now(), stopped ? { stopReason: "aborted" } : {}) }]);
  const waiting = submissions.find((s) => s.conversationId === chat && s.status === "queued");
  if (waiting && !stopped) {
    submissions.splice(submissions.indexOf(waiting), 1);
    queue(chat);
    submit({ conversationId: chat, requestId: waiting.requestId, content: waiting.text });
  }
}

/** What it says of extensions, and what the server half of one keeps. */
let offer: Json = { extensions: [{ id: "list", hash: "1", about: { title: "List", about: "Only on the server." } }], undone: {}, failed: {} };
let list = ["Milk"];
const sockets = new Set<FakeSocket>();
/** The chats whose changes it is asked to tell of. */
export const heard = signal("");
const tell = () => heard.set([...sockets].flatMap((s) => [...s.hears]).join());
function answer(socket: FakeSocket, method: string, p: Json): Json {
  const i = p.conversationId - 1;
  switch (method) {
    case "hello":
      return { protocol: 1, serverId: "7fa1b2c3d4", hostname: "home.local", extensions: true, ...settings };
    case "models.list":
      return { models: MODELS };
    case "extensions.subscribe":
      return offer;
    case "extensions.watch":
      setTimeout(() => socket.push({ event: "extensions.value", value: p.value, now: valueOf(p.value) }), 0);
      return {};
    case "extensions.call":
      if (p.method.startsWith("widgets.")) return { result: widgets(p.method, p.args) };
      if (p.method !== "list.add") throw { code: "bad_request", message: `Nobody answers ${p.method}` };
      list = [...list, p.args.text];
      sockets.forEach((s) => s.push({ event: "extensions.value", value: "list.items", now: list }));
      return { result: list.length };
    case "extensions.turn":
      offer = { ...offer, off: [...(offer.off ?? []).filter((x: string) => x !== p.id), ...(p.on ? [] : [p.id])] };
      sockets.forEach((s) => s.push({ event: "extensions", ...offer }));
      return {};
    case "dialogs.subscribe":
      return { dialogs, version: "1", full: true };
    case "conversation.subscribe":
      if (!entries[i]) throw { code: "not_found", message: "No such chat" };
      socket.hears.add(p.conversationId);
      tell();
      return { conversation: { id: p.conversationId }, docs: docs[i] ?? {}, entries: entries[i].filter((e) => e.id > (p.after ?? 0)), hasOlder: false, submissions: [] };
    case "conversation.create":
    case "conversation.fork": {
      const id = dialogs.length + 1;
      const from = method === "conversation.fork" ? entries[i].filter((e) => e.id <= p.at).map((e) => ({ ...e, conversationId: id })) : [];
      entries.push(from);
      dialogs.push({ ...dialogs[1], conversation: { id }, title: p.title, last: undefined, unreadCount: 0 } as unknown as (typeof dialogs)[number]);
      docs[id - 1] = { "pi.agent": { model: MODEL, thinkingLevel: "high", ...p.agent } };
      sockets.forEach((s) => s.push({ event: "dialog", dialog: dialogs[id - 1], version: `${next}` }));
      return { dialog: dialogs[id - 1] };
    }
    case "conversation.configure":
      docs[i] = { ...docs[i], "pi.agent": { ...(docs[i]?.["pi.agent"] ?? {}), ...p.agent } };
      commit(p.conversationId, []);
      return {};
    case "conversation.rename":
    case "conversation.mark": {
      const { title, unread, archived, pinned } = p;
      Object.assign(dialogs[i], title === undefined ? {} : { title }, unread === undefined ? {} : { markedUnread: unread || undefined, ...(unread ? {} : { unreadCount: 0 }) }, archived === undefined ? {} : { archived: archived || undefined }, pinned === undefined ? {} : { pinned: pinned || undefined });
      commit(p.conversationId, []);
      return {};
    }
    case "conversation.read":
      dialogs[i].unreadCount = 0;
      commit(p.conversationId, []);
      return {};
    case "conversation.submit":
      return { submission: submit(p) };
    case "submission.withdraw": {
      const it = submissions.find((s) => s.requestId === p.requestId)!;
      if (it.status !== "queued") return { result: "already_placed", submission: it };
      it.status = "withdrawn";
      queue(p.conversationId);
      commit(p.conversationId, []);
      return { result: "withdrawn", submission: it };
    }
    case "conversation.abort":
      finish(p.conversationId, true);
      return {};
    case "search": {
      const words = p.query.toLowerCase().split(/[\s-]+/).filter(Boolean);
      const texts = (chat: number) => entries[chat].map((e) => ({ e, text: (e.model?.[0].content[0]?.text ?? "") as string })).filter((x) => words.every((w: string) => x.text.toLowerCase().includes(w)));
      const kind = (e: Json) => (e.kind === "pi.user" ? "user" : "assistant");
      if (i >= 0) return { hits: texts(i).toReversed().map(({ e }) => ({ entryId: e.id, kind: kind(e), time: NOW })), terms: words.map((w: string) => ({ tokens: [w], prefix: true, variants: [] })) };
      const results = entries.flatMap((_, chat) => texts(chat).slice(-1).map(({ e, text }) => ({ conversationId: chat + 1, score: 1, hits: [{ entryId: e.id, kind: kind(e), time: NOW, text, before: false, after: false, ranges: [] }] })));
      return { results, total: results.length };
    }
    case "settings.configure":
      Object.assign(settings, p);
      return settings;
    case "accounts.subscribe":
      return ACCOUNTS;
    case "accounts.login":
      return { login: "l1" };
    case "usage.report":
      return usage(p.days);
    case "timers.list":
      return { timers: [TIMER] };
    case "timer.get":
      return { timer: { ...TIMER, prompt: "Look at the forecast and say if I need the umbrella.", recent: [{ at: NOW - DAY, status: "answered" }] } };
    case "timer.pause":
      TIMER.state = "paused";
      return {};
    case "memory.files":
      return { files: [{ path: "/profile.md", description: "Who the user is", bytes: 40, seq: 3, time: NOW - DAY }], dream: { conversationId: 4, started: NOW - DAY, ended: NOW - DAY + 60_000, ok: true } };
    case "memory.file":
      if (memory === undefined) throw { code: "not_found", message: `No memory file ${p.path}` };
      return { path: p.path, content: memory, seq: 3, versions: [{ seq: 3, path: p.path, time: NOW - DAY, dream: true }, { seq: 2, path: p.path, time: NOW - 2 * DAY }] };
    case "memory.write":
      if (memory === undefined && p.seq !== undefined) throw { code: "busy", message: `No memory file ${p.path}` };
      memory = p.content;
      return {};
    case "client.presence":
      return {};
    case "conversation.unsubscribe":
      socket.hears.delete(p.conversationId);
      tell();
      return {};
    default:
      throw { code: "bad_request", message: method };
  }
}

let away = false;
class FakeSocket {
  hears = new Set<number>();
  private readonly on: Record<string, ((e: any) => void)[]> = {};
  constructor(_: string, protocols: string[]) {
    const token = atob(protocols[1]?.slice("tau.token.".length) ?? "");
    const right = token === "right" && !away;
    if (right) sockets.add(this);
    setTimeout(() => this.tell(right ? "open" : "error", { message: away ? "refused" : "401" }), 0);
  }
  addEventListener(type: string, f: (e: any) => void) {
    (this.on[type] ??= []).push(f);
  }
  tell(type: string, e: Json) {
    for (const f of this.on[type] ?? []) f(e);
  }
  push(message: Json) {
    this.tell("message", { data: JSON.stringify(message) });
  }
  send(data: string) {
    const { id, method, params } = JSON.parse(data);
    setTimeout(() => {
      try {
        this.push({ id, result: answer(this, method, params) });
      } catch (error) {
        this.push({ id, error });
      }
    }, 0);
  }
  close() {
    sockets.delete(this);
    tell();
    this.tell("close", {});
  }
}
Object.assign(globalThis, {
  WebSocket: FakeSocket,
  fetch: async (_: string, init: Json) => (init?.headers?.authorization === "Bearer right" ? { status: 204 } : { status: 401, json: async () => ({ error: { code: "unauthorized" } }) }),
});

/** What tests make happen on the server. */
export const server = {
  say(chat: number, text: string) {
    const e = { id: next++, conversationId: chat, ...said(text, Date.now()) } as Json;
    entries[chat - 1].push(e);
    dialogs[chat - 1].last = { ...dialogs[chat - 1].last, id: e.id, text, timestamp: Date.now() };
    dialogs[chat - 1].unreadCount = (dialogs[chat - 1].unreadCount ?? 0) + 1;
    for (const s of sockets) {
      if (s.hears.has(chat)) s.push({ event: "conv.commit", conversationId: chat, entries: [e] });
      s.push({ event: "dialog", dialog: { ...dialogs[chat - 1] }, version: `${e.id}` });
    }
  },
  offer(more: Json) {
    offer = { ...offer, ...more };
    sockets.forEach((s) => s.push({ event: "extensions", ...offer }));
  },
  /** The subagent that works is done, and tells its leader. */
  done() {
    dialogs[6].busy = false;
    const e = { id: next++, conversationId: 5, ...report("trains", 7, "The 8:02 from Hongqiao.", Date.now()) } as Json;
    entries[4].push(e);
    for (const s of sockets) {
      s.push({ event: "dialog", dialog: { ...dialogs[6] }, version: `${e.id}` });
      if (s.hears.has(5)) s.push({ event: "conv.commit", conversationId: 5, entries: [e] });
    }
  },
  /** As another device, and as the agent. */
  tick: (id: string) => widgets("widgets.change", { patch: { packed: { [id]: true } } }),
  rewrite() {
    widget.pages.push(PAGE.replace("<h2>Packing", "<h2>Packing for Suzhou"));
    widget.all = [{ ...widget.all[0], versions: [...widget.all[0].versions, Date.now()] }];
    tellValue("widgets.all");
  },
  cut: () => [...sockets].forEach((s) => s.close()),
  away(is: boolean) {
    away = is;
    if (is) server.cut();
  },
  forget: () => void (memory = undefined),
};
