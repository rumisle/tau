// The demo's chats and the stand-in server they run on. `host` implements what src/chat.ts needs of a real one.

import { batch, effect, signal, untracked } from "nsh";
import type { Dialog } from "../../client/src/protocol.ts";
import { type Act, chats, MAIN_SCRIPT, MODELS, REPLY_SCRIPT, sessions, SUMMARY, type Written } from "./demo-chats";
import { onRestart } from "./lab";
import * as M from "./models";
import { caught } from "./server/chat";
import { type Host, onChat, type Status } from "./server/link";
import * as S from "./state";
import { newId, onFresh } from "./workspace";
import { clock, endOf, fresh, isRunning, type Item, live, type Queued, runningTurn, type Step, type Transcript, transcriptOf, type Turn, type Versions } from "./transcript";
import { giveBack } from "./ui/chat/Field";

let next = 1000;
const uid = () => `e${next++}`;
const born = (id: string) => (fresh.add(id), id);
let generation = 0;

function edit(view: string, f: (t: Transcript) => Transcript) {
  live.set(view, f(untracked(() => transcriptOf(view))));
}

function editTurn(view: string, id: string, f: (t: Turn) => Turn) {
  edit(view, (x) => ({ ...x, items: x.items.map((i) => (i.id === id && i.kind === "turn" ? f(i) : i)) }));
}

function editStep(view: string, turn: string, step: string, f: (s: Step) => Step) {
  editTurn(view, turn, (t) => ({ ...t, steps: t.steps.map((s) => (s.id === step ? f(s) : s)) }));
}

const spend = (view: string, tokens: number, cost: number) =>
  edit(view, (x) => ({ ...x, usage: { tokens: x.usage.tokens + tokens, cost: x.usage.cost + cost, cached: x.usage.cached || 0.9 } }));

const after = (ms: number, f: () => void) => {
  const g = generation;
  setTimeout(() => g === generation && f(), ms);
};

function send(view: string, text: string, mode: Queued["mode"] = "steer") {
  if (!runningTurn(view)) return start(view, text);
  const id = born(`m${uid()}`);
  edit(view, (x) => ({ ...x, queue: [...x.queue, { id, text, mode, held: false }] }));
  after(450, () => edit(view, (x) => ({ ...x, queue: x.queue.map((q) => (q.id === id ? { ...q, held: true } : q)) })));
}

function start(view: string, text: string, place = (items: Item[], turn: Turn) => [...items, turn]) {
  const entry = next++;
  const turn: Turn = { id: born(`e${entry}`), kind: "turn", entry, until: entry, user: { text, time: clock(), delivery: "sending" }, steps: [], started: Date.now() };
  edit(view, (x) => ({ ...x, items: place(x.items, turn) }));
  after(380, () => editTurn(view, turn.id, (t) => ({ ...t, user: t.user && { ...t.user, delivery: "delivered" } })));
  play(view, turn.id, REPLY_SCRIPT);
}

type Kept = Required<Versions> & { tails: Item[][] };

function editMessage(view: string, entry: number, text: string) {
  batch(() => {
    stop(view);
    start(view, text, (items, turn) => {
      const at = items.findIndex((i) => i.kind === "turn" && i.entry === entry);
      const was = ((items[at] as Turn).versions as Kept | undefined) ?? { shown: 0, messages: [entry], tails: [[]] };
      const tails = [...was.tails.map((x, i) => (i === was.shown ? items.slice(at) : x)), []];
      const versions: Kept = { count: tails.length, shown: tails.length - 1, messages: [...was.messages, turn.entry!], tails };
      return [...items.slice(0, at), { ...turn, versions }];
    });
  });
}

function showVersion(view: string, message: number) {
  stop(view);
  edit(view, (x) => {
    const at = x.items.findIndex((i) => i.kind === "turn" && i.versions?.messages?.includes(message));
    const v = (x.items[at] as Turn).versions as Kept;
    const shown = v.messages.indexOf(message);
    if (shown === v.shown) return x;
    const tails = v.tails.map((t, i) => (i === v.shown ? x.items.slice(at) : i === shown ? [] : t));
    const [head, ...rest] = v.tails[shown];
    return { ...x, items: [...x.items.slice(0, at), { ...(head as Turn), versions: { ...v, tails, shown } as Kept }, ...rest] };
  });
}

function retry(view: string) {
  const turn = transcriptOf(view).items.findLast((i) => i.kind === "turn")!.id;
  editTurn(view, turn, (t) => ({ ...t, failure: undefined, ended: undefined, started: Date.now(), steps: [] }));
  play(view, turn, REPLY_SCRIPT);
}

function stop(view: string) {
  const turn = runningTurn(view);
  if (!turn) return;
  const now = Date.now();
  born(endOf(turn.id));
  editTurn(view, turn.id, (t) => ({
    ...t,
    steps: settled(t.steps).map((s) => (!isRunning(s) ? s : s.kind === "tool" ? { ...s, ms: now - s.at, stopped: true } : { ...s, ms: now - s.at })),
    ended: { at: clock(), seconds: Math.round((now - t.started) / 1000), stopped: true },
  }));
}

const written = () => Object.keys(untracked(S.workspace).views);

function withdraw(request: string, restore = false) {
  for (const view of written()) {
    const q = untracked(() => transcriptOf(view)).queue.find((q) => q.id === `m${request}`);
    if (!q) continue;
    edit(view, (x) => ({ ...x, queue: x.queue.filter((x) => x !== q) }));
    if (restore) giveBack(view, q.text);
    return q;
  }
}

function compact(view: string) {
  const { items, usage } = transcriptOf(view);
  if (!items.length || runningTurn(view) || items[items.length - 1].kind === "compaction") return;
  const id = born(uid());
  edit(view, (x) => ({ ...x, items: [...x.items, { id, kind: "compaction", since: Date.now() }] }));
  after(3200, () => settle(view, id, { before: usage.tokens, after: Math.round(usage.tokens * 0.22), cost: 0.12, summary: SUMMARY }));
}

function settle(view: string, id: string, done: { before: number; after: number; cost: number; summary: string }) {
  edit(view, (x) => ({
    ...x,
    usage: { ...x.usage, tokens: done.after, cost: x.usage.cost + done.cost },
    items: x.items.map((i) => (i.id === id && i.kind === "compaction" ? { ...i, done: { ...done, time: clock() } } : i)),
  }));
}

const view = (id: number) => `v${id}`;
const marks = signal<Record<number, Partial<Dialog>>>({});
const dialog = (id: number) => ({ conversation: { id }, unreadCount: 0, busy: !!runningTurn(view(id)), ...marks()[id] }) as Dialog;

const host: Host = {
  name: "This Mac",
  status: signal<Status>("online"),
  arrived: Promise.resolve(),
  key: () => "",
  view,
  dialog,
  watched: dialog,
  runs: { offered: signal(MODELS), start: () => ({ model: MODELS[0], level: "high" }) },
  loadOlder: async () => {},
  reach: async () => false,
  searchIn: async () => ({ hits: [], terms: [] }),
  beforeSummary: () => undefined,
  file: () => Promise.reject(new Error("no such file")),
  restored: (id, text) => giveBack(view(id), text),
  async configure(id, model, level) {
    M.runsOn(view(id), model, level);
  },
  async mark(id, { unread, ...more }) {
    marks.set({ ...marks(), [id]: { ...marks()[id], ...more, ...(unread === undefined ? {} : { markedUnread: unread }) } as Partial<Dialog> });
  },
  async ask<T>(id: number, method: string, params: Record<string, unknown> = {}) {
    if (method === "conversation.continue") retry(view(id));
    else if (method === "conversation.version") showVersion(view(id), params.message as number);
    else if (method === "conversation.compact") compact(view(id));
    return {} as T;
  },
  async fork(asked: { conversationId: number; at: number; title: string }) {
    const id = next++;
    const { items, usage } = transcriptOf(view(asked.conversationId));
    edit(view(id), () => ({ items: items.slice(0, items.findIndex((i) => i.kind === "turn" && i.until === asked.at) + 1), queue: [], usage: { ...usage, cost: 0 } }));
    return { ...dialog(id), title: asked.title };
  },
  outbox: {
    enqueue({ text, conversationId, mode, editOf }) {
      if (editOf === undefined) send(view(conversationId!), text, mode);
      else editMessage(view(conversationId!), editOf, text);
    },
    withdraw: (request, { restore } = {}) => !!withdraw(request, restore),
    move(request, mode) {
      for (const v of written()) edit(v, (x) => ({ ...x, queue: x.queue.map((q) => (q.id === `m${request}` ? { ...q, mode } : q)) }));
    },
    async interrupt(id, { restoring = [], sendNow } = {}) {
      batch(() => {
        stop(view(id));
        for (const r of restoring) if (r !== sendNow) withdraw(r, true);
        const now = sendNow && withdraw(sendNow);
        if (now) start(view(id), now.text);
      });
    },
    item: () => undefined,
    discard: () => false,
  },
};

onFresh((c, _, beside) => (beside ? c.ws.views[beside] : { id: newId(c, "v"), kind: "agent", title: `chat ${Object.keys(c.ws.views).length + 1}`, detail: "A new chat." }));

const CHATS = new Set(["agent", "subagent", "chat"]);
const idOf = (v: string) => (CHATS.has(S.workspace().views[v]?.kind) ? Number(/^v(\d+)$/.exec(v)?.[1]) || undefined : undefined);
onChat((v) => {
  const id = idOf(v);
  return id === undefined ? undefined : { link: host, id };
});

function play(view: string, turn: string, script: Act[]) {
  const g = generation;
  const alive = () => g === generation && runningTurn(view)?.id === turn;
  const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
  const add = (s: Written) => editTurn(view, turn, (t) => ({ ...t, steps: [...t.steps, { ...s, at: Date.now() } as Step] }));
  const change = (id: string, f: (s: Step) => object) => editStep(view, turn, id, (s) => ({ ...s, ...f(s) }) as Step);
  const done = (id: string, more: object = {}) =>
    batch(() => {
      change(id, (s) => ({ ms: Date.now() - s.at, ...more }));
      spend(view, 2_600, 0.02);
    });
  const steer = () => {
    const steers = transcriptOf(view).queue.filter((q) => q.mode === "steer" && q.held);
    if (!steers.length) {
      return;
    }
    batch(() => {
      edit(view, (x) => ({ ...x, queue: x.queue.filter((q) => !steers.includes(q)) }));
      for (const q of steers) {
        add({ id: q.id, kind: "steer", text: q.text, time: clock() });
      }
    });
  };
  (async () => {
    await wait(400);
    for (const act of script) {
      if (!alive()) return;
      if ("finish" in act) {
        await wait(act.ms);
        if (!alive()) return;
        done(act.finish, { ms: act.ms + 3000, output: act.output });
      } else if ("think" in act) {
        const id = born(uid());
        add({ id, kind: "thinking", text: "" });
        const n = act.think.length;
        for (let i = 1; i <= 12; i++) {
          await wait(act.ms / 12);
          if (!alive()) return;
          change(id, () => ({ text: act.think.slice(0, Math.round((n * i) / 12)) }));
        }
        done(id);
      } else if ("tool" in act) {
        const id = born(uid());
        add({ id, kind: "tool", tool: act.tool, about: act.about });
        await wait(act.ms);
        if (!alive()) return;
        done(id, { output: act.output });
      } else if ("subagent" in act) {
        const id = born(uid());
        add({ id, kind: "subagent", view: act.view, name: act.subagent, task: act.task, doing: act.doing[0] });
        for (let i = 0; i < act.doing.length; i++) {
          await wait(act.ms / act.doing.length);
          if (!alive()) return;
          change(id, () => ({ doing: act.doing[i + 1] ?? act.doing[i] }));
        }
        done(id, { result: act.result });
      } else {
        steer();
        await stream(view, turn, act.answer, alive);
        if (!alive()) return;
        break;
      }
      steer();
      await wait(250);
    }
    if (!alive()) return;
    born(endOf(turn));
    editTurn(view, turn, (t) => ({
      ...t,
      steps: settled(t.steps),
      ended: { at: clock(), seconds: Math.round((Date.now() - t.started) / 1000), firstToken: 1.2, tokensPerSecond: 68 },
    }));
    const queued = transcriptOf(view).queue;
    if (queued.length) {
      edit(view, (x) => ({ ...x, queue: [] }));
      send(view, queued.map((q) => q.text).join("\n\n"));
    }
  })();
}

const settled = (steps: Step[]) => steps.map((s) => (s.kind === "text" && s.streaming ? { ...s, streaming: false } : s));

async function stream(view: string, turn: string, full: string, alive: () => boolean) {
  const id = uid();
  editTurn(view, turn, (t) => ({ ...t, steps: [...t.steps, { id, kind: "text", at: Date.now(), markdown: "", streaming: true }] }));
  let shown = 0;
  while (shown < full.length) {
    await new Promise((r) => setTimeout(r, Math.random() < 0.08 ? 260 : 40 + Math.random() * 50));
    if (!alive()) return;
    shown = Math.min(full.length, shown + 3 + Math.floor(Math.random() * 6));
    editStep(view, turn, id, (s) => ({ ...s, markdown: full.slice(0, shown) }) as Step);
  }
}

function restart() {
  generation++;
  S.reset(sessions());
  for (const [v, t] of Object.entries(chats())) edit(v, () => ({ ...t, items: t.items.map((i) => (i.kind === "turn" ? { ...i, entry: next, until: next++ } : i)) }));
  play("v1", "t2", MAIN_SCRIPT);
  after(9000, () =>
    settle("v6", "r3", { before: 96_000, after: 11_000, cost: 0.12, summary: "**Goal**: release notes for tau 0.9.\n\n**Done**: a first draft from the commits since 0.8." }),
  );
}
restart();
onRestart(restart);
M.recent.set([MODELS[0], MODELS[2]].map(M.refOf));

effect(() => {
  for (const v of Object.keys(S.workspace().views)) {
    if (idOf(v) === undefined) continue;
    untracked(() => {
      if (!live.of(v)) edit(v, (x) => x);
      if (!M.chosen(v)) M.runsOn(v, MODELS[0], "high");
      caught.set(v, true);
    });
  }
});
