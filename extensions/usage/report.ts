// Model costs (docs/protocol.md `usage.report`), in the same words as tau's other clients.

import { spoken } from "tau/models";

export interface Totals {
  cost: number;
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  replies: number;
}
export interface Report {
  days: { day: string; models: Record<string, Totals> }[];
  models: (Totals & { model: string })[];
  conversations: (Totals & { conversationId: number })[];
  total: Totals & { conversations: number };
  /** The period before, for comparison. */
  previous: Totals;
}
export type Metric = "cost" | "tokens";

export const tokensOf = (t: Totals) => t.input + t.output + t.cacheRead + t.cacheWrite;
export const measure = (t: Totals, metric: Metric) => (metric === "cost" ? t.cost : tokensOf(t));

export const money = (cost: number) => (cost === 0 ? "$0" : cost < 0.01 ? `$${cost.toFixed(4)}` : `$${cost.toFixed(2).replace(/\B(?=(\d{3})+(?!\d))/g, ",")}`);

/** Costs outside of chats. */
const OWN: Record<string, [name: string, one: string, many: string]> = { "tau/cache-warming": ["Cache Warming", "refresh", "refreshes"], "tau/compaction": ["Compaction", "summary", "summaries"] };
export const modelName = (model: string) => OWN[model]?.[0] ?? spoken(model.slice(model.lastIndexOf("/") + 1));
export const repliesOf = (model: string, n: number) => {
  const [, one, many] = OWN[model] ?? ["", "answer", "answers"];
  return `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;
};

export function change(now: number, before: number) {
  if (!(before > 0)) return undefined;
  const by = Math.round((now / before - 1) * 100);
  return by >= 0 ? `+${by}%` : `\u2212${-by}%`;
}

/** Rounds up to 1, 2 or 5 times a power of ten. */
export function ceiling(value: number) {
  if (!(value > 0)) return 0;
  const power = 10 ** Math.floor(Math.log10(value));
  return [1, 2, 5, 10].find((s) => s * power >= value)! * power;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
export const dayName = (day: string) => `${MONTHS[Number(day.slice(5, 7)) - 1]} ${Number(day.slice(8, 10))}`;
export const dayBefore = (day: string) => new Date(Date.parse(`${day}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
