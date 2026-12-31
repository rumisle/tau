// The models of the server, which ones chats run on, and the settings that all its clients share. As "tau/models".

import { effect, signal, untracked } from "nsh";
import type { TauClient } from "../../client/src/connection.ts";
import * as M from "../base/models";
import type { ModelKey, Settings } from "../base/server/runs";
import { server } from "./server";

export * from "../base/models";
export type { ModelKey, Settings } from "../base/server/runs";

export const settings = signal<Settings | undefined>(undefined);
export type Patch = Omit<Settings, "memory"> & { memory?: { enabled?: boolean; dreamModel?: ModelKey | null; dreamScope?: "memory" | "all" } };
export async function configure(patch: Patch) {
  const client = untracked(() => server()?.client());
  if (!client) throw new Error("The server can't be reached");
  settings.set({ ...untracked(settings), ...(await client.request<Settings>("settings.configure", patch)) });
}

/** Includes models no longer offered, so that old chats can still name theirs. */
const known = new Map<string, M.Model>();
export const offered = signal<M.Model[]>([]);
/** Without tau's test model, which only echoes. */
export const real = () => offered().filter((m) => m.provider !== "dev");

/** There is none yet, as before the first sign-in. */
export const modelless = () => start()?.model.provider === "dev";

export function modelOf(ref: ModelKey) {
  const key = `${ref.provider}/${ref.modelId}`;
  if (!known.has(key)) known.set(key, M.unknown(ref));
  return known.get(key)!;
}

/** What a new chat runs on. */
export function start(): { model: M.Model; level: string } | null {
  const { defaultModel: ref, defaultThinkingLevel: level = "off" } = settings() ?? {};
  if (!ref) return null;
  const all = offered();
  const is = modelOf(ref);
  // If its account is gone, use the most recent model that still works.
  const model = !all.length || all.includes(is) ? is : (M.recent().map((r) => all.find((m) => M.refOf(m) === r)).find(Boolean) ?? real()[0] ?? all[0]);
  return { model, level: model === is || model.levels.includes(level as M.Level) ? level : "off" };
}

let listed = "";
/** Asks again, as after an account came or went. */
export async function lookForModels() {
  const client = untracked(() => server()?.client());
  const models = await client?.request<{ models: M.Offered[] }>("models.list").then((r) => r.models, () => undefined);
  const now = JSON.stringify(models);
  if (!models || now === listed) return;
  listed = now;
  const all = models.map(M.offered);
  // Together: `start` looks for the one among the other.
  for (const m of all) known.set(M.refOf(m), m);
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
