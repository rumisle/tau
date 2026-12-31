// The models a server offers, which one new chats start on, and the settings all its clients share (docs/models.md). As
// "tau/models".

import { effect, signal, Storage, untracked } from "nsh";
import { server } from "./server";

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
export const asModel = (m: Offered): Model => ({
  provider: m.provider,
  id: m.id,
  name: m.name,
  levels: LEVELS.filter((l) => m.thinkingLevels?.includes(l)),
  window: m.contextWindow ?? 200_000,
});
export const keyOf = (m: Model) => ({ provider: m.provider, modelId: m.id });
export const unknown = (ref: { provider: string; modelId: string }): Model => asModel({ provider: ref.provider, id: ref.modelId, name: spoken(ref.modelId) });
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
const RECENT = "models.recent";
void Storage.getItem(RECENT).then((kept) => {
  const all: unknown = JSON.parse(kept ?? "[]");
  if (Array.isArray(all)) recent.set(all.filter((r) => typeof r === "string"));
}).catch(() => {});
export const recentOf = (own: string, start?: string) => [...new Set([own, ...recent(), ...(start ? [start] : [])])].slice(0, 5);
export function used(model: Model) {
  recent.set([refOf(model), ...recent().filter((r) => r !== refOf(model))].slice(0, 5));
  void Storage.setItem(RECENT, JSON.stringify(recent()));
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

/** Shared by all clients (docs/protocol.md `settings.configure`). */
export interface Settings {
  defaultModel?: ModelKey;
  defaultThinkingLevel?: string;
  cacheWarming?: "off" | "streaming" | "idle";
  compaction?: { enabled: boolean; ratio: number; maxTokens: number };
  subagentDepth?: number;
  /** Unset if it is the computer's own. */
  timeZone?: string | null;
  systemTimeZone?: string;
  memory?: { enabled: boolean; dreamModel?: ModelKey; dreamScope: "memory" | "all" };
}
export type ModelKey = { provider: string; modelId: string };

export const settings = signal<Settings | undefined>(undefined);
export type Patch = Omit<Settings, "memory"> & { memory?: { enabled?: boolean; dreamModel?: ModelKey | null; dreamScope?: "memory" | "all" } };
export async function configure(patch: Patch) {
  const client = untracked(() => server()?.client());
  if (!client) throw new Error("The server can't be reached");
  settings.set({ ...untracked(settings), ...(await client.request<Settings>("settings.configure", patch)) });
}

/** Includes models no longer offered, so that old chats can still name theirs. */
const known = new Map<string, Model>();
export const offered = signal<Model[]>([]);
/** Without tau's test model, which only echoes. */
export const real = () => offered().filter((m) => m.provider !== "dev");

/** There is none yet, as before the first sign-in. */
export const modelless = () => start()?.model.provider === "dev";

export function modelOf(ref: ModelKey) {
  const key = `${ref.provider}/${ref.modelId}`;
  if (!known.has(key)) known.set(key, unknown(ref));
  return known.get(key)!;
}

/** What a new chat runs on. */
export function start(): { model: Model; level: string } | null {
  const { defaultModel: ref, defaultThinkingLevel: level = "off" } = settings() ?? {};
  if (!ref) return null;
  const all = offered();
  const is = modelOf(ref);
  // If its account is gone, use the most recent model that still works.
  const model = !all.length || all.includes(is) ? is : (recent().map((r) => all.find((m) => refOf(m) === r)).find(Boolean) ?? real()[0] ?? all[0]);
  return { model, level: model === is || model.levels.includes(level as Level) ? level : "off" };
}

let listed = "";
/** Asks again, as after an account came or went. */
export async function lookForModels() {
  const client = untracked(() => server()?.client());
  const models = await client?.request<{ models: Offered[] }>("models.list").then((r) => r.models, () => undefined);
  const now = JSON.stringify(models);
  if (!models || now === listed) return;
  listed = now;
  const all = models.map(asModel);
  // Together: `start` looks for the one among the other.
  for (const m of all) known.set(refOf(m), m);
  offered.set(all);
}
export const followModels = () =>
  effect(() => {
    const client = server()?.client();
    if (!client) return;
    untracked(() => {
      settings.set(client.hello as unknown as Settings);
      void lookForModels();
    });
  });
