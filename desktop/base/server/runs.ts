// What a server runs chats on: its models, settings and accounts (docs/models.md, docs/accounts.md).

import { signal, untracked } from "nsh";
import type { TauClient } from "../../../client/src/connection.ts";
import type { Push } from "../../../client/src/protocol.ts";
import * as M from "../models";
import type { AccountsState } from "./accounts";
import type { Connection } from "./connection";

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
type Patch = Omit<Settings, "memory"> & { memory?: { enabled?: boolean; dreamModel?: ModelKey | null; dreamScope?: "memory" | "all" } };

export class Runs {
  private readonly connection: Connection;
  constructor(connection: Connection) {
    this.connection = connection;
  }

  readonly settings = signal<Settings | undefined>(undefined);
  settle = (settings: Settings) => this.settings.set(settings);
  set = async (patch: Patch) => this.settle({ ...untracked(this.settings), ...(await this.connection.request<Settings>("settings.configure", patch)) });

  /** Includes models no longer offered, so that old chats can still name theirs. */
  private readonly known = new Map<string, M.Model>();
  readonly offered = signal<M.Model[]>([]);
  /** Without tau's test model, which only echoes. */
  readonly real = () => this.offered().filter((m) => m.provider !== "dev");
  readonly modelless = () => this.start()?.model.provider === "dev";

  model(ref: ModelKey) {
    const key = `${ref.provider}/${ref.modelId}`;
    if (!this.known.has(key)) this.known.set(key, M.unknown(ref));
    return this.known.get(key)!;
  }

  readonly start = (): { model: M.Model; level: string } | null => {
    const { defaultModel: ref, defaultThinkingLevel: level = "off" } = this.settings() ?? {};
    if (!ref) return null;
    const all = this.offered();
    const is = this.model(ref);
    // If its account is gone, use the most recent model that still works.
    const model = !all.length || all.includes(is) ? is : (M.recent().map((r) => all.find((m) => M.refOf(m) === r)).find(Boolean) ?? this.real()[0] ?? all[0]);
    return { model, level: model === is || model.levels.includes(level as M.Level) ? level : "off" };
  };
  startWith = (model: M.Model) => this.set({ defaultModel: M.keyOf(model) });

  async list(client: TauClient) {
    const { models } = await client.request<{ models: M.Offered[] }>("models.list");
    const all = models.map(M.offered);
    for (const m of all) this.known.set(M.refOf(m), m);
    return all;
  }

  async lookForModels() {
    const { client } = this.connection;
    const models = client && (await this.list(client).catch(() => undefined));
    const names = (all: M.Model[]) => all.map(M.refOf).join();
    if (models && names(models) !== names(untracked(this.offered))) this.offered.set(models);
  }

  readonly accounts = signal<AccountsState | undefined>(undefined);
  private asked = false;

  async followAccounts() {
    this.asked = true;
    const state = await this.connection.client?.request<AccountsState>("accounts.subscribe", {}).catch(() => undefined);
    if (state) this.accounts.set(state);
  }

  listen(client: TauClient) {
    client.on((push: Push) => push.event === "accounts" && this.followed(push.state as unknown as AccountsState));
  }
  again() {
    if (this.asked) void this.followAccounts();
  }

  private followed(state: AccountsState) {
    const ids = (s?: AccountsState) => s?.accounts.map((a) => a.id).join();
    const other = ids(state) !== ids(untracked(this.accounts));
    this.accounts.set(state);
    if (other) void this.lookForModels();
  }
}
