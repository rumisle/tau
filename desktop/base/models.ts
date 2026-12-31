// The models a server offers, and what each chat runs on (docs/models.md).

import { signal, Storage } from "nsh";

export const LEVELS = ["off", "minimal", "low", "medium", "high", "xhigh", "max"] as const;
export type Level = (typeof LEVELS)[number];
export const LEVEL_NAMES: Record<Level, string> = { off: "Off", minimal: "Minimal", low: "Low", medium: "Medium", high: "High", xhigh: "Extra High", max: "Max" };

export interface Model {
  provider: string;
  id: string;
  name: string;
  levels: Level[];
  window: number;
}

export const refOf = (m: Model) => `${m.provider}/${m.id}`;

export interface Choice {
  model: Model;
  level: Level;
}

/** Never shown or sent to a server. */
const UNKNOWN: Choice = { model: { provider: "", id: "", name: "", levels: ["off"], window: 200_000 }, level: "high" };
export const choiceOf = (view: string): Choice => remote()[view] ?? UNKNOWN;

export interface Offered {
  provider: string;
  id: string;
  name: string;
  thinkingLevels?: string[];
  contextWindow?: number;
}
export const offered = (m: Offered): Model => ({
  provider: m.provider,
  id: m.id,
  name: m.name,
  levels: LEVELS.filter((l) => m.thinkingLevels?.includes(l)),
  window: m.contextWindow ?? 200_000,
});
export const keyOf = (m: Model) => ({ provider: m.provider, modelId: m.id });
export const unknown = (ref: { provider: string; modelId: string }): Model => offered({ provider: ref.provider, id: ref.modelId, name: spoken(ref.modelId) });
export const spoken = (id: string) =>
  !id.startsWith("claude-")
    ? id
    : id
        .replace(/-\d{8}$/, "")
        .replace(/(\d)-(?=\d)/g, "$1.")
        .split("-")
        .map((w) => w[0].toUpperCase() + w.slice(1))
        .join(" ");

const remote = signal<Record<string, Choice>>({});
export const chosen = (view: string) => remote()[view];
export function runsOn(view: string, model: Model, level = "off") {
  const now = remote()[view];
  if (now?.model !== model || now.level !== level) remote.set({ ...remote(), [view]: { model, level: level as Level } });
}

/** Defaults, which follow the server's until the user picks a model. */
const given = new WeakSet<Choice>();
export function startsOn(view: string, model: Model, level: string) {
  const now = remote()[view];
  if (now && !given.has(now)) return;
  const choice: Choice = { model, level: level as Level };
  given.add(choice);
  remote.set({ ...remote(), [view]: choice });
}

export const recent = signal<string[]>([]);
const KEY = "models.recent";
void Storage.getItem(KEY).then((kept) => {
  const all: unknown = JSON.parse(kept ?? "[]");
  if (Array.isArray(all)) recent.set(all.filter((r) => typeof r === "string"));
}).catch(() => {});
export const recentOf = (own: string, start?: string) => [...new Set([own, ...recent(), ...(start ? [start] : [])])].slice(0, 5);
export function used(model: Model) {
  recent.set([refOf(model), ...recent().filter((r) => r !== refOf(model))].slice(0, 5));
  void Storage.setItem(KEY, JSON.stringify(recent()));
}

/** The same level if the model has it, else the next lower one. */
export function fitted(model: Model, level: Level): Level {
  const under = model.levels.filter((l) => LEVELS.indexOf(l) <= LEVELS.indexOf(level));
  return under[under.length - 1] ?? model.levels[0] ?? "off";
}

/** Matches names first, and IDs and providers only if no name matches: "op" finds Opus, not everything from Anthropic. */
export function search(models: Model[], query: string) {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const by = (hay: (m: Model) => string) => models.filter((m) => words.every((w) => hay(m).toLowerCase().includes(w)));
  const named = by((m) => m.name);
  return named.length ? named : by((m) => `${m.name} ${refOf(m)}`);
}
