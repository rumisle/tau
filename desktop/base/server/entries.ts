// Turns a chat's entries (docs/protocol.md) into turns: what started the agent, then its steps until it stops. Entries
// never change, so finished turns are cached, and only the last is rebuilt while it streams.

import type { Dialog, Entry, JsonObject } from "../../../client/src/protocol.ts";
import type { OutgoingMessage } from "../../../client/src/outbox.ts";
import type { Compaction, Item, Notice, Queued, Step, Transcript, Turn, Usage, UserMessage, Versions, Post } from "../transcript";
import { mentioned, type Named, withMentions } from "./mentions";
import { clock, endOf, fresh } from "../transcript";
import type { FileRef } from "../files";
import { callOf } from "./calls";
import { errorReason, errorText, imagesOf, sentFiles, lastLine, plainLine, readReport, readSummary, readTimer, readUser, textOf } from "./words";

type Json = Record<string, any>;

/** The chat, as its replica has it. */
export interface Source {
  entries: Map<number, Entry>;
  docs: JsonObject;
  hasOlder: boolean;
  /** Sent from here, but not yet an entry. */
  outgoing?: readonly OutgoingMessage[];
  channel?: boolean;
}
/** What it needs to know of other chats. */
export interface Around {
  view(conversation: number): string;
  dialog(conversation: number): Dialog | undefined;
  key(): string;
}

interface Run {
  id: string;
  opener?: Entry;
  entries: Entry[];
  /** No answer has ended it yet. */
  open: boolean;
  aborted?: boolean;
  /** What it is shown as, for as long as nothing of it can change. */
  made?: Turn;
}
type Piece = Run | Entry;
const isRun = (p: Piece): p is Run => "entries" in p;

const OPENERS = new Set(["pi.user", "tau.command", "tau.subagent-report", "tau.timer", "tau.channel"]);
const WORK = new Set(["pi.assistant", "pi.tool-result", "tau.subagent", "tau.files"]);

const messageOf = (e: Entry): Json => (e.model as Json[] | undefined)?.[0] ?? {};
const has = (e: Entry, code: string) => ((e.data as Json | undefined)?.diagnostics ?? []).some((d: Json) => d.code === code);
const timeOf = (e: Entry): number => messageOf(e).timestamp ?? (e.data as Json | undefined)?.at ?? 0;

/** A message arriving within this time after a step belongs to the same run. Entries do not say when a run was stopped. */
const STEP_GAP = 2000;
const endTimeOf = (e: Entry) => timeOf(e) + (e.kind === "pi.assistant" ? (messageOf(e).durationMs ?? 0) : 0);
const steers = (run: Run, e: Entry) => {
  const last = run.entries[run.entries.length - 1] ?? run.opener;
  return !last || last.kind === "pi.assistant" || timeOf(e) - endTimeOf(last) < STEP_GAP;
};

export const isHidden = (docs: JsonObject, entry: number) =>
  (((docs["tau.versions"] as Json | undefined)?.hidden ?? []) as [number, number][]).some(([from, to]) => entry >= from && entry <= to);

/** Time a run spent waiting: after a failed attempt, or while the server was down. */
function idleOf(run: Run) {
  let idle = 0;
  let until = run.opener ? timeOf(run.opener) : undefined;
  for (const e of run.entries) {
    if (!timeOf(e)) continue;
    const from = timeOf(e) - (e.kind === "pi.tool-result" ? (messageOf(e).durationMs ?? 0) : 0);
    if (until !== undefined && e.kind === "pi.assistant" && from - until > STEP_GAP) idle += from - until;
    until = Math.max(until ?? 0, endTimeOf(e));
  }
  return idle;
}

function tokensOf(text: string): number {
  const step = text.length > 400 ? 16 : 1;
  let wide = 0;
  for (let i = 0; i < text.length; i += step) if (text.charCodeAt(i) >= 0x2e80) wide += step;
  return 0.27 * text.length + 0.53 * Math.min(wide, text.length);
}
/** Estimates how long the model thought: the message records only its total time, so the share spent writing is taken
 * off by tokens. */
function thinkingMs(m: Json): number {
  const whole = m.durationMs ?? 0;
  const said = (m.content as Json[]).reduce((n, p) => n + (p.type === "text" ? tokensOf(p.text ?? "") : p.type === "toolCall" ? tokensOf(JSON.stringify(p.arguments ?? "")) : 0), 0);
  const output = m.usage?.output ?? 0;
  if (!output || !said) return whole;
  return Math.round(whole - (whole - (m.firstTokenMs ?? 0)) * Math.min(1, said / output));
}

const LINES = 600;
const SLICE = 4;

export class Reader {
  private readonly around: Around;
  private read = { size: -1, hidden: "", whole: false };
  private records: Json[] = [];
  private context = { size: -1, records: -1, tokens: 0 };
  private pieces: Piece[] = [];
  private results = new Map<string, Entry>();
  private commands = new Map<string, Entry>();
  private reports = new Map<number, Entry[]>();
  private asked = new Map<number, string>();
  private turns = new Map<string, { key: string; turn: Turn }>();
  private users = new Map<number, UserMessage>();
  private compactions = new Map<number, Compaction>();
  private since = new Map<string, number>();
  private thought = new Map<string, number>();
  /** What has been shown already and should not animate in. */
  private shown = new Set<string>();

  constructor(around: Around) {
    this.around = around;
  }

  /** Gives an entry the ID of the message it was sent as, so its row stays. */
  name(entry: number, request: string) {
    this.names.set(entry, nameOf(request));
  }
  private names = new Map<number, string>();
  private idOf(e: Entry) {
    return this.names.get(e.id) ?? `e${e.id}`;
  }

  get children(): Iterable<number> {
    return [...this.asked.keys(), ...this.named];
  }
  private named = new Set<number>();
  private posts = new Map<number, { key: string; post: Post }>();

  private titleOf = (id: number) => this.around.dialog(id)?.title;
  private words = (text: string, named?: Named[]) => withMentions(text, this.around.key(), this.titleOf, named);

  private channel(source: Source, watching: boolean): Transcript {
    const items: Item[] = [];
    for (const e of [...source.entries.values()].sort((a, b) => a.id - b.id)) {
      if (e.kind !== "tau.channel.message") continue;
      const data = e.data as Json;
      const chat = data.from === "user" ? undefined : (data.from.conversationId as number);
      for (const id of [...(chat === undefined ? [] : [chat]), ...mentioned(data.text)]) this.named.add(id);
      const post: Post = {
        id: this.idOf(e),
        kind: "post",
        entry: e.id,
        ...(chat === undefined ? {} : { from: { chat, name: this.titleOf(chat) ?? data.title ?? `Chat ${chat}` } }),
        text: this.words(data.text, data.named),
        at: data.at,
      };
      const key = JSON.stringify(post);
      if (this.posts.get(e.id)?.key !== key) this.posts.set(e.id, { key, post });
      items.push(this.posts.get(e.id)!.post);
    }
    for (const m of source.outgoing ?? []) {
      if (m.state.type === "withdrawing") continue;
      items.push({ id: nameOf(m.requestId), kind: "post", text: this.words(m.text), at: m.date, delivery: m.state.type === "failed" ? { failed: m.state.message } : "sending" });
    }
    this.mark(items, [], watching);
    return { items, queue: [], usage: { tokens: 0, cost: 0, cached: 0 } };
  }

  /** `watching`: new items should animate in. */
  transcript(source: Source, watching: boolean): Transcript {
    if (source.channel) return this.channel(source, watching);
    const live = (source.docs["pi.live"] ?? {}) as Json;
    const records = ((source.docs["tau.compactions"] as Json | undefined)?.items ?? []) as Json[];
    this.records = records;
    this.gather(source);
    const items: Item[] = [];
    const last = this.pieces.length - 1;
    const notes = records.filter((r) => ["stale", "failed", "empty"].includes(r.state) && r.after !== undefined).sort((a, b) => a.after - b.after);
    const startOf = (p: Run | Entry | undefined) => (!p ? Infinity : isRun(p) ? (p.opener ?? p.entries[0]).id : p.id);
    const first = startOf(this.pieces[0]);
    while (notes.length && notes[0].after < first) notes.shift();
    this.pieces.forEach((p, i) => {
      items.push(!isRun(p) ? this.compaction(p, records) : i === last && live.run ? this.running(p, live) : this.turn(p, i === last && p.open && !live.runFailure));
      while (notes.length && notes[0].after < startOf(this.pieces[i + 1])) items.push(this.unused(notes.shift()!));
    });
    this.fail(items, live);
    const outgoing = source.outgoing ?? [];
    for (const m of outgoing) {
      if (m.state.type === "withdrawing" || isQueued(m)) continue;
      items.push(sent(m));
    }
    const compacting = records.find((r) => r.state === "running");
    if (compacting) items.push({ id: `c${compacting.taskId}`, kind: "compaction", since: compacting.startedAt });
    const queue = queueOf(source.docs, outgoing);
    this.mark(items, queue, watching);
    if (this.context.size !== source.entries.size || this.context.records !== records.length) {
      this.context = { size: source.entries.size, records: records.length, tokens: contextOf(source.entries, records) };
    }
    return { items, queue, usage: { tokens: this.context.tokens, ...spentOf(source.docs) } };
  }

  starts(source: Source): number {
    this.gather(source);
    return this.pieces.length;
  }

  // --- Runs

  private gather(source: Source) {
    const versions = (source.docs["tau.versions"] ?? {}) as Json;
    // An edit that has not arrived yet already hides the message it replaces, and what followed.
    const cut = Math.min(...(source.outgoing ?? []).filter((m) => m.editOf !== undefined && m.state.type !== "failed" && m.state.type !== "withdrawing").map((m) => m.editOf!));
    const hidden = `${JSON.stringify(versions.hidden ?? [])}${cut}`;
    const { size } = source.entries;
    if (this.read.size === size && this.read.hidden === hidden && this.read.whole === !source.hasOlder) return;
    this.read = { size, hidden, whole: !source.hasOlder };
    const spans = (versions.hidden ?? []) as [number, number][];
    const entries = [...source.entries.values()].sort((a, b) => a.id - b.id).filter((e) => e.id < cut && !spans.some(([from, to]) => e.id >= from && e.id <= to));
    this.pieces = [];
    this.reports.clear();
    this.versions = new Map(
      Object.values((versions.groups ?? {}) as Record<string, Json>)
        .filter((g) => g.versions.length > 1)
        .map((g) => [g.versions[g.current]?.message as number, { count: g.versions.length as number, shown: g.current as number, messages: g.versions.map((v: Json) => v.message as number) }]),
    );
    let run: Run | undefined;
    const begin = (e: Entry, opener?: Entry) => {
      run = { id: this.idOf(e), opener, entries: [], open: true };
      this.pieces.push(run);
      return run;
    };
    for (const e of entries) {
      const data = e.data as Json;
      if (OPENERS.has(e.kind)) {
        if (run?.open && steers(run, e)) run.entries.push(e);
        else begin(e, e);
        const report = e.kind === "tau.subagent-report" ? this.readOnce(`p${e.id}`, () => readReport(textOf(messageOf(e).content))) : null;
        if (report) this.reports.set(report.conversation, [...(this.reports.get(report.conversation) ?? []), e]);
      } else if (e.kind === "pi.compaction") {
        if (run?.open) run.entries.push(e);
        else this.pieces.push(e);
      } else if (WORK.has(e.kind)) {
        const r = run ?? begin(e);
        r.entries.push(e);
        const m = messageOf(e);
        if (e.kind === "pi.assistant") {
          r.open = m.stopReason === "toolUse";
          r.aborted = m.stopReason === "aborted";
        } else if (e.kind === "pi.tool-result") {
          this.results.set(m.toolCallId, e);
          if (m.toolName === "subagent" && m.details?.conversationId !== undefined) this.asked.set(m.details.conversationId, m.toolCallId);
          if (has(e, "aborted")) {
            r.open = false;
            r.aborted = true;
          }
        } else if (e.kind === "tau.subagent" && data.conversationId !== undefined) {
          this.asked.set(data.conversationId, data.callId);
        }
      }
      if (e.kind === "tau.command-state" || e.kind === "tau.command") this.commands.set(data.callId, e);
    }
    // A run whose start is not loaded is left out: it would become another turn once the start came.
    const first = this.pieces[0];
    if (source.hasOlder && first && isRun(first) && !first.opener) this.pieces.shift();
  }
  private versions = new Map<number, Versions>();

  /** `paused`: the run rests and we do not know why, for example while the server restarts. */
  private turn(run: Run, paused = false): Turn {
    if (run.made && !paused) return run.made;
    const key = [
      paused,
      run.entries.length,
      ...(run.opener ? Object.values(this.versions.get(run.opener.id) ?? {}).flat() : []),
      ...run.entries.flatMap((e) => this.changing(e)),
    ].join();
    const kept = this.turns.get(run.id);
    // Without subagents it changes only with an entry, which makes the runs anew. This runs for every streamed word.
    const keep = (turn: Turn) => (paused || run.entries.some((e) => e.kind === "tau.subagent" || (e.kind === "pi.tool-result" && messageOf(e).toolName === "subagent")) ? turn : (run.made = turn));
    if (kept?.key === key) return keep(kept.turn);
    const { steps, error, answers } = this.steps(run);
    const end = run.entries.reduce((t, e) => Math.max(t, endTimeOf(e)), 0);
    const turn = this.head(run);
    turn.steps = steps.map((s) => (s.kind === "tool" && s.ms === undefined && !this.results.has(s.id) ? { ...s, ms: 0, stopped: true } : s));
    // Channel messages do not start agents they do not mention.
    const none = paused || (run.opener?.kind === "tau.channel" && !run.entries.some((e) => WORK.has(e.kind)));
    const last = run.entries[run.entries.length - 1];
    const unsaid = run.aborted && last?.kind === "pi.assistant" && messageOf(last).durationMs === undefined;
    const took = Math.max(0, end - turn.started - idleOf(run));
    turn.ended = { at: clock(end || turn.started), seconds: unsaid || (run.aborted && took < 100) ? undefined : took / 1000, stopped: (!none && (run.aborted || run.open)) || undefined, ...(none ? { none } : {}), ...speedOf(answers) };
    if (error) turn.failure = { reason: errorReason(error), detail: errorText(error) };
    this.turns.set(run.id, { key, turn });
    return keep(turn);
  }

  /** What can still change about an entry: a background command, or a subagent. */
  private changing(e: Entry): (string | number)[] {
    if (e.kind === "tau.subagent") return [this.stateOf((e.data as Json).conversationId)];
    if (e.kind !== "pi.tool-result") return [];
    const m = messageOf(e);
    const command = this.commands.get(m.toolCallId);
    const child = m.toolName === "subagent" ? m.details?.conversationId : undefined;
    return [...(command ? [command.id] : []), ...(child !== undefined ? [this.stateOf(child)] : [])];
  }
  private stateOf(conversation: number) {
    const d = this.around.dialog(conversation);
    return `${conversation}:${d?.busy}:${d?.busy ? d.last?.id : ""}:${this.reports.get(conversation)?.length}:${this.asked.get(conversation)}`;
  }

  private running(run: Run, live: Json): Turn {
    const { steps, error } = this.steps(run, live);
    // A run cut off by a server restart goes on. Otherwise the server is only finishing up, with a title for example.
    const resumes = run.aborted && run.entries[run.entries.length - 1]?.byTaskId === live.run?.taskId;
    if (!run.open && !error && run.entries.length && !resumes) return this.turn(run);
    const turn = this.head(run);
    turn.steps = steps;
    const { generation } = live;
    const failed = generation?.retry?.error ?? error;
    if (failed && !generation?.message?.content?.length) {
      turn.retry = { reason: errorReason(failed), attempt: (generation?.attempt ?? 1) + (generation?.retry ? 1 : 0) };
    }
    return turn;
  }

  private fail(items: Item[], live: Json) {
    const { runFailure } = live;
    const last = items[items.length - 1];
    if (!runFailure || live.run || last?.kind !== "turn" || last.failure || runFailure.reason === "aborted" || runFailure.reason === "nothing_to_answer") return;
    const detail = errorText(String(runFailure.detail ?? ""));
    items[items.length - 1] = { ...last, failure: { reason: FAILURES[runFailure.reason] ?? (runFailure.detail ? errorReason(runFailure.detail) : "The run ended without an answer"), detail } };
  }

  private head(run: Run): Turn {
    const e = run.opener;
    const last = run.entries[run.entries.length - 1] ?? e;
    const turn: Turn = { id: run.id, kind: "turn", entry: e?.id, until: last?.id, steps: [], started: e ? timeOf(e) : run.entries[0] ? timeOf(run.entries[0]) : 0 };
    if (e?.kind === "pi.user") {
      turn.user = this.users.get(e.id) ?? { ...readUser(messageOf(e).content, { conversation: e.conversationId, entry: e.id }), time: clock(timeOf(e)), delivery: "delivered" };
      this.users.set(e.id, turn.user);
      turn.versions = this.versions.get(e.id);
    } else if (e) {
      turn.notice = this.notice(e);
    }
    return turn;
  }

  // --- Steps

  private steps(run: Run, live?: Json) {
    const steps: Step[] = [];
    const answers: Json[] = [];
    let error: string | undefined;
    // After a server restart, the same task asks again, and its new answer replaces the one that was cut off.
    const again = new Set<unknown>(live?.generation ? [live.run?.taskId] : []);
    const cut = new Set<Entry>();
    for (const e of [...run.entries].reverse()) {
      if (e.kind !== "pi.assistant" || e.byTaskId === undefined) continue;
      if (messageOf(e).stopReason === "aborted" && again.has(e.byTaskId)) cut.add(e);
      again.add(e.byTaskId);
    }
    for (const e of run.entries) {
      if (cut.has(e)) continue;
      const m = messageOf(e);
      const at = timeOf(e);
      if (e.kind === "pi.assistant") {
        // A failed attempt is not part of the chat.
        if (m.stopReason === "error") {
          error = m.errorMessage ?? "Unknown error";
          continue;
        }
        error = undefined;
        steps.push(...this.kept(e, `${run.id}.${answers.length}`, live));
        answers.push(m);
      } else if (e.kind === "pi.user") {
        steps.push(this.once(e, () => ({ id: this.idOf(e), kind: "steer", at, ms: 0, ...readUser(m.content, { conversation: e.conversationId, entry: e.id }), time: clock(at), entry: e.id })));
      } else if (OPENERS.has(e.kind)) {
        steps.push(this.once(e, () => ({ id: `e${e.id}`, kind: "notice", at, ms: 0, notice: this.notice(e) })));
      } else if (e.kind === "pi.compaction") {
        steps.push({ id: `e${e.id}`, kind: "compaction", at, ms: 0, item: this.compaction(e, this.records) });
      } else if (e.kind === "tau.subagent") {
        const data = e.data as Json;
        steps.push(this.subagent(data.callId, data, data.conversationId, data.at));
      } else if (e.kind === "tau.files") {
        steps.push(this.once(e, () => ({ id: this.idOf(e), kind: "files", at, ms: 0, files: sentFiles((e.data as Json).files) })));
      }
    }
    const message = live?.generation?.message;
    if (message?.content) steps.push(...this.said(message, `${run.id}.${answers.length}`, live));
    return { steps: steps.map((s) => this.same(s)), error, answers };
  }

  private once(e: Entry, make: () => Step): Step {
    return this.made.get(this.idOf(e)) ?? make();
  }

  /** Returns the previous object if nothing changed, so that nothing is redrawn. */
  private same(step: Step): Step {
    const was = this.made.get(step.id);
    const keys = Object.keys(step) as (keyof Step)[];
    if (was && keys.length === Object.keys(was).length && keys.every((k) => was[k] === step[k])) return was;
    this.made.set(step.id, step);
    return step;
  }
  private made = new Map<string, Step>();

  /** Cached, because a turn can have a thousand steps and this runs for every streamed word. */
  private kept(e: Entry, id: string, live: Json | undefined): Step[] {
    const m = messageOf(e);
    let key = id;
    for (const part of m.content as Json[]) {
      if (part.type !== "toolCall") continue;
      const result = this.results.get(part.id);
      if (!result || part.name === "subagent") return this.said(m, id, live, e.id);
      key += `,${result.id}:${this.commands.get(part.id)?.id}`;
    }
    const was = this.answers.get(e.id);
    if (was?.key === key) return was.steps;
    const steps = this.said(m, id, live, e.id);
    this.answers.set(e.id, { key, steps });
    return steps;
  }
  private answers = new Map<number, { key: string; steps: Step[] }>();

  private said(m: Json, id: string, live: Json | undefined, entry?: number): Step[] {
    const streaming = entry === undefined;
    const at: number = m.timestamp;
    const parts = m.content as Json[];
    const out: Step[] = [];
    let timed = false;
    parts.forEach((part, i) => {
      const step = `${id}.${i}`;
      const last = streaming && i === parts.length - 1;
      if (part.type === "thinking" && part.thinking?.trim()) {
        if (streaming && !last && !this.thought.has(step)) this.thought.set(step, Date.now() - at);
        const ms = last ? undefined : streaming ? this.thought.get(step) : timed ? 0 : this.readOnce(`t${entry}`, () => thinkingMs(m));
        timed = true;
        out.push({ id: step, kind: "thinking", at, ms, text: part.thinking.trim(), entry });
      } else if (part.type === "text" && part.text?.trim()) {
        out.push({ id: step, kind: "text", at, ms: 0, markdown: part.text, streaming: last || undefined, entry });
      } else if (part.type === "toolCall") {
        const asked = m.durationMs !== undefined ? at + m.durationMs : this.seen(part.id);
        out.push(this.call(part, asked, live));
      }
    });
    return out;
  }
  private seen(id: string) {
    if (!this.since.has(id)) this.since.set(id, Date.now());
    return this.since.get(id)!;
  }

  private call(call: Json, at: number, live: Json | undefined): Step {
    const args = (call.arguments ?? {}) as Json;
    const entry = this.results.get(call.id);
    const result = entry && messageOf(entry);
    if (call.name === "subagent" && args.message && !result?.isError) {
      return this.subagent(call.id, args, result?.details?.conversationId, at);
    }
    const command = this.commands.get(call.id)?.data as Json | undefined;
    const left = !!entry && has(entry, "running");
    const base = { id: call.id as string, kind: "tool" as const, tool: call.name as string, at, ...(result && !left ? this.callIn(entry!, call) : callOf(call.name, args)) };
    if (!result) return { ...base, output: live?.tools?.find((t: Json) => t.callId === call.id)?.output || undefined };
    if (left) {
      if (!command || command.state === "running") return { ...base, left, output: command?.tail || textOf(result.content).replace(/<harness>[\s\S]*?<\/harness>/g, "").trim() || undefined };
      return { ...base, left, ms: command.at - command.startedAt, output: command.tail || undefined, failed: command.state !== "exited" || command.code !== 0 || undefined };
    }
    if (call.name === "send_file" && !result.isError) {
      const made = this.made.get(call.id);
      return made?.kind === "files" ? made : { id: call.id, kind: "files", at, ms: 0, files: sentFiles(result.details?.files) };
    }
    const stopped = has(entry!, "aborted") || undefined;
    return { ...base, ms: result.durationMs ?? 0, stopped, failed: (!stopped && result.isError) || undefined, images: this.imagesIn(entry!) };
  }

  private callIn(e: Entry, call: Json) {
    return this.readOnce(`o${e.id}`, () => callOf(call.name, (call.arguments ?? {}) as Json, messageOf(e)));
  }
  private readOnce<V>(key: string, make: () => V): V {
    if (!this.reads.has(key)) this.reads.set(key, make());
    return this.reads.get(key) as V;
  }
  private reads = new Map<string, unknown>();

  /** Does slow work ahead for entries just loaded, a few milliseconds at a time, so that no frame is dropped. */
  async readAhead(source: Source, from: number): Promise<void> {
    this.gather(source);
    let since = Date.now();
    for (const e of source.entries.values()) {
      if (e.id >= from || e.kind !== "pi.assistant") continue;
      const m = messageOf(e);
      if (m.stopReason === "error") continue;
      for (const part of m.content as Json[]) {
        if (part.type === "thinking") this.readOnce(`t${e.id}`, () => thinkingMs(m));
        const result = part.type === "toolCall" ? this.results.get(part.id) : undefined;
        if (result) this.callIn(result, part);
      }
      if (Date.now() - since < SLICE) continue;
      await new Promise((r) => setTimeout(r, 0));
      since = Date.now();
    }
  }

  private imagesIn(e: Entry) {
    if (!this.images.has(e.id)) {
      const all = imagesOf(messageOf(e).content, { conversation: e.conversationId, entry: e.id });
      this.images.set(e.id, all.length ? all : undefined);
    }
    return this.images.get(e.id);
  }
  private images = new Map<number, FileRef[] | undefined>();

  private subagent(id: string, args: Json, conversation: number | undefined, at: number): Step {
    const d = conversation !== undefined ? this.around.dialog(conversation) : undefined;
    const report = conversation !== undefined ? this.reports.get(conversation)?.find((e) => timeOf(e) >= at) : undefined;
    const now = conversation === undefined || (!!d?.busy && this.asked.get(conversation) === id);
    return {
      id,
      kind: "subagent",
      at,
      ms: report ? timeOf(report) - at : now ? undefined : Math.max(0, (d?.last?.timestamp ?? at) - at),
      view: conversation !== undefined ? this.around.view(conversation) : "",
      name: String(args.name ?? "subagent"),
      task: String(args.message ?? ""),
      doing: d?.last?.role === "assistant" && d.last.text ? plainLine(d.last.text.slice(0, LINES)) : undefined,
      result: report ? this.readOnce(`r${report.id}`, () => plainLine(readReport(textOf(messageOf(report).content))!.markdown.slice(0, LINES))) : lastLine(d?.last) || undefined,
    };
  }

  private notice(e: Entry): Notice {
    const data = (e.data ?? {}) as Json;
    const text = textOf(messageOf(e).content);
    switch (e.kind) {
      case "tau.command": {
        const good = data.state === "running" || (data.state === "exited" && data.code === 0);
        const title = data.state === "running" ? "Command still running" : good ? "Command finished" : data.state === "exited" ? `Command failed with exit ${data.code}` : "Command killed";
        return { from: "command", title, about: data.command, output: data.tail || undefined, failed: !good, took: data.at - data.startedAt };
      }
      case "tau.subagent-report": {
        const r = readReport(text);
        const said: Record<string, string> = { answered: "answered", failed: "failed", aborted: "was stopped" };
        return { from: "subagent", title: r ? `${r.name} ${said[r.status] ?? r.status}` : "A subagent reported", markdown: r?.markdown ?? text, failed: r?.status === "failed" };
      }
      case "tau.timer":
        return { from: "timer", title: data.title ?? "Timer", about: data.schedule, markdown: readTimer(text) };
      default:
        return {
          from: "channel",
          title: data.channel,
          about: `${data.from === "user" ? "You" : (this.around.dialog(data.from)?.title ?? data.title ?? data.from)}: ${plainLine(this.words(data.text, data.named))}`,
          markdown: this.words(data.text, data.named),
          opens: { chat: data.conversationId, entry: data.entry },
        };
    }
  }

  private unused(record: Json): Compaction {
    const kept = this.compactions.get(-record.taskId);
    const said =
      record.state === "empty" ? "Nothing to compact" : record.state === "stale" ? "Compaction not used: the chat moved on" : record.error === "stopped" ? "Compaction stopped" : `Compaction failed: ${lowered(errorReason(String(record.error ?? "")))}`;
    if (kept?.unused === said) return kept;
    const made: Compaction = { id: `c${record.taskId}`, kind: "compaction", since: record.startedAt, unused: said };
    this.compactions.set(-record.taskId, made);
    return made;
  }
  private compaction(e: Entry, records: Json[]): Compaction {
    const record = records.find((r) => r.entryId === e.id);
    const kept = this.compactions.get(e.id);
    if (kept && (!record || kept.done?.after === record.tokensAfter)) return kept;
    const made: Compaction = {
      id: record ? `c${record.taskId}` : `e${e.id}`,
      kind: "compaction",
      since: record?.startedAt ?? timeOf(e),
      done: { time: clock(record?.endedAt ?? timeOf(e)), before: record?.tokensBefore ?? undefined, after: record?.tokensAfter ?? undefined, cost: record?.cost ?? undefined, summary: readSummary(textOf(messageOf(e).content)) },
    };
    this.compactions.set(e.id, made);
    return made;
  }

  private mark(items: Item[], queue: Queued[], watching: boolean) {
    const last = items[items.length - 1];
    const see = (id: string) => {
      if (watching && !this.shown.has(id)) fresh.add(id);
      this.shown.add(id);
    };
    for (const q of queue) see(q.id);
    for (const i of items) {
      if (i.kind === "turn" && (i === last || !this.shown.has(i.id))) {
        for (const s of i.steps) see(s.id);
        if (i.ended) see(endOf(i.id));
      }
      see(i.id);
    }
  }
}

function speedOf(answers: Json[]) {
  let output = 0;
  let writing = 0;
  for (const m of answers) {
    if (m.durationMs === undefined) continue;
    output += m.usage?.output ?? 0;
    writing += Math.max(0, m.durationMs - (m.firstTokenMs ?? 0));
  }
  const first = answers[0]?.firstTokenMs;
  const by = answers[answers.length - 1];
  return { model: by?.model ? `${by.provider}/${by.model}` : undefined, firstToken: first === undefined ? undefined : first / 1000, tokensPerSecond: writing >= 1000 && output ? Math.round(output / (writing / 1000)) : undefined };
}

const FAILURES: Record<string, string> = {
  no_model: "The model is not there any more",
  interrupted: "The server stopped while the agent worked",
  restart_limit: "The server stopped too often while the agent worked",
  turn_limit: "The agent took too many turns",
};

const filesOf = (m: OutgoingMessage): FileRef[] | undefined =>
  m.uploads?.map((u) => ({ name: u.name, photo: u.kind === "photo", type: u.mimeType, bytes: u.size, width: u.width, height: u.height, ...(u.key.startsWith("kept-") ? { id: u.key.slice(5) } : { path: u.key }) }));

const nameOf = (request: string) => `m${request}`;
/** The outbox's ID of a message, from its row's ID. */
export const requestOf = (id: string) => (id.startsWith("m") ? id.slice(1) : undefined);

const isQueued = (m: OutgoingMessage) => m.showsInQueue && (m.state.type === "pending" || m.state.type === "queued");

const lowered = (s: string) => s[0].toLowerCase() + s.slice(1);

export function sent(m: OutgoingMessage): Turn {
  return {
    id: nameOf(m.requestId),
    kind: "turn",
    user: { text: m.text, files: filesOf(m), time: clock(m.date), delivery: m.state.type === "failed" ? { failed: m.state.message } : m.state.type === "placed" ? "delivered" : "sending" },
    steps: [],
    started: m.date,
  };
}

/** In the server's order, then what is still on its way. */
function queueOf(docs: JsonObject, outgoing: readonly OutgoingMessage[]): Queued[] {
  const items = ((docs["pi.inbox"] as Json | undefined)?.items ?? []) as Json[];
  const own = new Map(outgoing.filter((m) => m.submissionId !== undefined).map((m) => [m.submissionId!, m]));
  const waiting = items.filter((i) => (i.mode === "steer" || i.mode === "followUp") && i.entry === undefined);
  const there = new Set(waiting.map((i) => own.get(i.id)?.requestId));
  const mine = (m: OutgoingMessage): Queued => ({ id: nameOf(m.requestId), text: m.text, files: filesOf(m), mode: m.mode, held: m.state.type === "queued" });
  const all = [
    ...waiting.flatMap((i): Queued[] => {
      const m = own.get(i.id);
      if (m) return isQueued(m) ? [mine(m)] : [];
      return [{ id: `s${i.id}`, ...readUser(i.content), mode: i.mode, held: true, submission: i.id }];
    }),
    ...outgoing.filter((m) => isQueued(m) && !there.has(m.requestId) && (m.state.type === "pending" || m.needsRefresh)).map(mine),
  ];
  return [...all.filter((m) => m.mode === "steer"), ...all.filter((m) => m.mode !== "steer")];
}

/** From the newest answer or compaction. */
function contextOf(entries: Map<number, Entry>, records: Json[]): number {
  let tokens = 0;
  let newest = 0;
  for (const e of entries.values()) {
    if (e.id < newest || (e.kind !== "pi.assistant" && e.kind !== "pi.compaction" && e.kind !== "pi.reset")) continue;
    const u = messageOf(e).usage;
    const sum = u ? u.input + u.output + u.cacheRead + u.cacheWrite : 0;
    if (e.kind === "pi.assistant" && !sum) continue;
    tokens = e.kind === "pi.compaction" ? (records.find((r) => r.entryId === e.id)?.tokensAfter ?? 0) : sum;
    newest = e.id;
  }
  return tokens;
}

function spentOf(docs: JsonObject): Omit<Usage, "tokens"> {
  const all = Object.values(((docs["pi.usage"] as Json | undefined)?.models ?? {}) as Record<string, Json>);
  const total = (f: (u: Json) => number) => all.reduce((n, u) => n + (f(u) || 0), 0);
  const cached = total((u) => u.cacheRead);
  const read = cached + total((u) => u.input) + total((u) => u.cacheWrite);
  return { cost: total((u) => u.cost?.total), cached: read ? cached / read : 0 };
}
