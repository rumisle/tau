// What a chat shows: turns, compactions, and messages waiting for the agent.

import { type Signal, signal } from "nsh";
import type { FileRef } from "./files";

/** docs/sending.md */
export type Delivery = "sending" | "delivered" | { failed: string };

/** Something other than the user that started or reached the agent. */
export interface Notice {
  from: "command" | "subagent" | "timer" | "channel" | "reset";
  title: string;
  /** The command, the schedule, or who wrote. */
  about?: string;
  output?: string;
  markdown?: string;
  failed?: boolean;
  took?: number;
  opens?: { chat: number; entry: number };
}

export type Step = { id: string; at: number; ms?: number } & (
  /** `entry`: the server's ID of it, for search. */
  | { kind: "thinking"; text: string; entry?: number }
  /** `about`: the whole command or path. `left`: it still runs in the background. The rest: server/calls.ts. */
  | { kind: "tool"; tool: string; name?: string; about: string; note?: string; output?: string; prose?: string; diff?: true; stopped?: boolean; failed?: boolean; left?: boolean; images?: FileRef[] }
  | { kind: "subagent"; view: string; name: string; task: string; doing?: string; result?: string }
  /** Between other steps, or as the answer at the end. */
  | { kind: "text"; markdown: string; streaming?: boolean; entry?: number }
  /** A message the agent read while working. */
  | { kind: "steer"; text: string; files?: FileRef[]; time: string; entry?: number }
  | { kind: "files"; files: FileRef[] }
  | { kind: "notice"; notice: Notice }
  | { kind: "compaction"; item: Compaction }
);
export type StepOf<K extends Step["kind"]> = Extract<Step, { kind: K }>;
/** Steps that count as work, and are grouped. */
export type Work = StepOf<"thinking" | "tool" | "subagent" | "notice">;
export const isWork = (s: Step): s is Work => s.kind === "thinking" || s.kind === "tool" || s.kind === "notice";
export const isRunning = (s: Step) => (s.kind === "thinking" || s.kind === "tool" || s.kind === "subagent") && s.ms === undefined;

export interface UserMessage {
  text: string;
  files?: FileRef[];
  time: string;
  delivery: Delivery;
}

/** docs/edits-and-forks.md */
export interface Versions {
  count: number;
  shown: number;
  /** The entry of each version. */
  messages?: number[];
}

export interface Turn {
  id: string;
  kind: "turn";
  /** The first and last entry. */
  entry?: number;
  until?: number;
  /** What started it. Neither is set if the start of the chat is not loaded. */
  user?: UserMessage;
  notice?: Notice;
  versions?: Versions;
  steps: Step[];
  started: number;
  retry?: { reason: string; attempt: number };
  /** `none`: nothing ran, as for a channel message that mentioned nobody. */
  ended?: { at: string; /** Unset if the server does not say. */ seconds?: number; firstToken?: number; tokensPerSecond?: number; model?: string; stopped?: boolean; none?: boolean };
  failure?: { reason: string; detail: string };
}

export const answerOf = (t: Turn) => {
  const last = t.steps[t.steps.length - 1];
  return last?.kind === "text" ? last : undefined;
};

/** docs/compaction.md */
export interface Compaction {
  id: string;
  kind: "compaction";
  since: number;
  /** Why it was not used. */
  unused?: string;
  done?: { time: string; before?: number; after?: number; cost?: number; summary: string };
}

/** A message in a channel (docs/channels.md). */
export interface Post {
  id: string;
  kind: "post";
  entry?: number;
  /** Unset for the user. */
  from?: { chat: number; name: string };
  text: string;
  at: number;
  delivery?: UserMessage["delivery"];
}

export type Item = Turn | Compaction | Post;

/** A message waiting for the agent: `steer` for its next step, `followUp` for the end of its run. `held`: the server
 * has it. */
export interface Queued {
  id: string;
  text: string;
  mode: "steer" | "followUp";
  held: boolean;
  /** Set if it was sent from another device. */
  submission?: number;
  files?: FileRef[];
}

export interface Usage {
  tokens: number;
  cost: number;
  /** The share read from the cache. */
  cached: number;
}

export interface Transcript {
  items: Item[];
  queue: Queued[];
  usage: Usage;
}

/** `steps`: each run is one line that opens. `every`: all steps are open. */
export type Detail = "steps" | "every";
const details = signal<Record<string, Detail>>({});
export const detailOf = (pane: string): Detail => details()[pane] ?? "steps";
export const toggleDetail = (pane: string) => details.set({ ...details(), [pane]: detailOf(pane) === "steps" ? "every" : "steps" });

/** Items that should animate in. */
export const fresh = new Set<string>();
export const endOf = (turn: string) => `end:${turn}`;

const EMPTY: Transcript = { items: [], queue: [], usage: { tokens: 0, cost: 0, cached: 0 } };
/** A signal per view, so that a change to one chat does not redraw the others. */
export function byView<T>() {
  const all = new Map<string, Signal<T | undefined>>();
  const at = (view: string) => {
    let of = all.get(view);
    if (!of) all.set(view, (of = signal<T | undefined>(undefined)));
    return of;
  };
  return { of: (view: string) => at(view)(), set: (view: string, to: T | undefined) => at(view).set(to) };
}
export const live = byView<Transcript>();

export const isServer = (view: string) => view.startsWith("tau:");

export const transcriptOf = (view: string): Transcript => live.of(view) ?? EMPTY;

export const isWorking = (t: Turn) => !t.ended && (!t.user || t.user.delivery === "delivered");

export const runningTurn = (view: string): Turn | undefined => {
  const last = [...transcriptOf(view).items].reverse().find((i): i is Turn => i.kind === "turn");
  return last && isWorking(last) ? last : undefined;
};

export function clock(t = Date.now()) {
  const d = new Date(t);
  const time = `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
  const midnight = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const now = new Date();
  const days = Math.round((midnight(now) - midnight(d)) / 86_400_000);
  // The other clock may be slightly ahead of this one.
  if (days === 0 || Math.abs(t - now.getTime()) < 60_000) return time;
  if (Math.abs(days) === 1) return `${days > 0 ? "Yesterday" : "Tomorrow"} ${time}`;
  const day = `${MONTHS[d.getMonth()]} ${d.getDate()}`;
  return d.getFullYear() === now.getFullYear() ? `${day}, ${time}` : `${day} ${d.getFullYear()}, ${time}`;
}
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
