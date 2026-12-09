// A chat's agent as the chat menu shows and changes it: its model and thinking level, the server's models, and the
// requests that change them, in order with the chat's messages (docs/sending.md rule 2). As iOS's ServerStore.agent:
// a choice shows at once and stands until the conversation's `pi.agent` doc agrees.
import type { Entry, JsonObject } from 'tau-client/protocol';

import { formatCost, formatTokens } from './numbers';
import {
  channelOfChat,
  clientOf, dialogs, docsOf, draftState, entriesOf, getOutbox, isDraftChat, onConversationChange, setDraftAgent,
  slotOfChat,
} from './session';

export { formatCost, formatTokens };

export type ModelRef = { provider: string; modelId: string };
export type ModelInfo = {
  provider: string;
  id: string;
  name: string;
  reasoning?: boolean;
  thinkingLevels: string[];
  contextWindow?: number;
};
export type Agent = { model?: ModelRef; thinkingLevel: string };

const FALLBACK_LEVELS = ['off', 'low', 'medium', 'high'];
// How long a confirmed choice waits for the doc to say the same before the doc is believed again
const CONFIRMED_TTL_MS = 5000;

// Each server's models, by slot: a chat's are its server's
const modelsBySlot = new Map<number, ModelInfo[]>();
const modelsRequests = new Map<string, Promise<ModelInfo[] | undefined>>();
const overrides = new Map<number, { agent: Agent; token: number; confirmed: boolean }>();
let nextToken = 0;
const listeners = new Set<() => void>();

onConversationChange(() => emit());

export function onAgentChange(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function emit() {
  for (const listener of listeners) listener();
}

/** A picker reloads the server's local list; only a nonempty search miss may refresh its remote catalog. */
export function loadModels(slot = 0, query?: string, reload = false) {
  const known = modelsBySlot.get(slot);
  if (known && !query && !reload) return Promise.resolve(known);
  const client = clientOf(slot);
  if (!client) return Promise.resolve(undefined);
  const key = `${slot}:${query ?? ''}`;
  if (!modelsRequests.has(key)) {
    modelsRequests.set(key, client.request<{ models: ModelInfo[] }>('models.list', query ? { query } : {})
      .then((result) => {
        modelsBySlot.set(slot, result.models);
        emit();
        return result.models;
      })
      .catch(() => undefined)
      .finally(() => {
        modelsRequests.delete(key);
      }));
  }
  return modelsRequests.get(key)!;
}

export function cachedModels(slot = 0) {
  return modelsBySlot.get(slot);
}

export function modelInfo(model?: ModelRef, slot = 0) {
  return model && modelsBySlot.get(slot)?.find((each) => each.provider === model.provider && each.id === model.modelId);
}

export function modelName(model?: ModelRef, slot = 0) {
  if (!model) return 'Default';
  return modelInfo(model, slot)?.name ?? model.modelId;
}

// Models picked lately, newest first, on this device (iOS keeps its recent models so)
const RECENT_KEY = 'tau-recent-models';
const RECENT_COUNT = 5;

export function recentModels(): string[] {
  try {
    return JSON.parse(localStorage.getItem(RECENT_KEY) ?? '[]') as string[];
  } catch {
    return [];
  }
}

export function rememberModel(key: string) {
  const next = [key, ...recentModels().filter((each) => each !== key)].slice(0, RECENT_COUNT);
  localStorage.setItem(RECENT_KEY, JSON.stringify(next));
}

/** The levels the chat's model has, `off` first (pi-ai's getSupportedThinkingLevels) */
export function thinkingLevels(agent: Agent, slot = 0) {
  return modelInfo(agent.model, slot)?.thinkingLevels ?? FALLBACK_LEVELS;
}

export function thinkingTitle(level: string) {
  return level.charAt(0).toUpperCase() + level.slice(1);
}

/**
 * The field's placeholder, as iOS's: Message, or Steer while the agent works, then the model and its thinking level
 * unless that is off. A provider's prefix before ": " in a model's name is left out, as iOS's `modelDisplayName`
 */
export function composerPlaceholder(chatId: string, isBusy?: boolean) {
  // A channel runs no model: a message goes to its members (docs/channels.md)
  const channel = channelOfChat(chatId);
  if (channel) return `Message #${channel}`;
  const verb = isBusy ? 'Steer' : 'Message';
  const { model, thinkingLevel } = agentOf(chatId);
  if (!model) return verb;
  const name = modelInfo(model, slotOfChat(chatId))?.name ?? model.modelId;
  const shortName = name.includes(': ') ? name.slice(name.indexOf(': ') + 2) || name : name;
  return thinkingLevel === 'off' ? `${verb} ${shortName}` : `${verb} ${shortName} ${thinkingTitle(thinkingLevel)}`;
}

function defaults(slot = 0): Agent {
  const hello = clientOf(slot)?.hello as { defaultModel?: ModelRef; defaultThinkingLevel?: string } | undefined;
  return { model: hello?.defaultModel, thinkingLevel: hello?.defaultThinkingLevel ?? 'off' };
}

function fromPatch(base: Agent, patch?: JsonObject): Agent {
  if (!patch) return base;
  return {
    model: (patch.model as ModelRef | undefined) ?? base.model,
    // null clears it back to the server's default, which the menu shows as Off
    // eslint-disable-next-line no-null/no-null
    thinkingLevel: patch.thinkingLevel === null ? 'off' : (patch.thinkingLevel as string | undefined)
      ?? base.thinkingLevel,
  };
}

/** The chat's agent: a choice just made, else its `pi.agent` doc, else the chat list's model, else the defaults */
/** The agent a chat shows as an AgentPatch, which a create or a fork asks for */
export function agentPatchOf(chatId: string): JsonObject {
  const { model, thinkingLevel } = agentOf(chatId);
  // The protocol clears a field with null (AgentPatch)
  // eslint-disable-next-line no-null/no-null
  return { ...(model && { model }), thinkingLevel: thinkingLevel === 'off' ? null : thinkingLevel };
}

export function agentOf(chatId: string): Agent {
  if (isDraftChat(chatId)) return fromPatch(defaults(slotOfChat(chatId)), draftState(chatId).agent);
  const conversationId = Number(chatId);
  const doc = docsOf(conversationId)?.['pi.agent'] as { model?: ModelRef; thinkingLevel?: string } | undefined;
  const stored = doc?.model ? { model: doc.model, thinkingLevel: doc.thinkingLevel ?? 'off' } : undefined;
  const override = overrides.get(conversationId);
  if (override) {
    if (override.confirmed && stored && sameAgent(stored, override.agent)) overrides.delete(conversationId);
    else return override.agent;
  }
  if (stored) return stored;
  const dialog = dialogs.dialogs.get(conversationId);
  return { ...defaults(slotOfChat(chatId)), ...(dialog?.agent.model && { model: dialog.agent.model }) };
}

function sameAgent(a: Agent, b: Agent) {
  return a.model?.provider === b.model?.provider && a.model?.modelId === b.model?.modelId
    && a.thinkingLevel === b.thinkingLevel;
}

/** Picks a model or thinking level: shown at once, sent after what the chat has asked before */
export function configureAgent(chatId: string, change: { model?: ModelRef; thinkingLevel?: string }) {
  const patch: JsonObject = {};
  if (change.model) patch.model = change.model;
  // The protocol clears a field with null (AgentPatch)
  // eslint-disable-next-line no-null/no-null
  if (change.thinkingLevel) patch.thinkingLevel = change.thinkingLevel === 'off' ? null : change.thinkingLevel;
  const next = fromPatch(agentOf(chatId), patch);
  if (change.model && !change.thinkingLevel) {
    // Fitted to the model, as the server fits it (pi's clampThinkingLevel), so the menu does not show a level it lacks
    const levels = thinkingLevels(next, slotOfChat(chatId));
    if (!levels.includes(next.thinkingLevel)) next.thinkingLevel = levels.at(-1) ?? 'off';
  }
  const outbox = getOutbox(chatId);
  if (isDraftChat(chatId)) {
    // Not created yet: the create asks for it, or, already on its way, a configure follows it
    setDraftAgent(chatId, patch);
    const { requestId, agent } = draftState(chatId);
    if (requestId && outbox.create(requestId) && !outbox.updateCreate(requestId, { agent })) {
      void outbox.request('conversation.configure', { createRequestId: requestId }, { agent: patch }).catch(() => {});
    }
    return;
  }
  const conversationId = Number(chatId);
  const token = ++nextToken;
  overrides.set(conversationId, { agent: next, token, confirmed: false });
  emit();
  outbox.request('conversation.configure', { conversationId }, { agent: patch })
    .then(() => {
      const override = overrides.get(conversationId);
      if (override?.token !== token) return;
      // The doc's change may come after the answer; until then the choice stands
      override.confirmed = true;
      window.setTimeout(() => {
        if (overrides.get(conversationId)?.token === token) {
          overrides.delete(conversationId);
          emit();
        }
      }, CONFIRMED_TTL_MS);
    })
    .catch(() => {
      if (overrides.get(conversationId)?.token !== token) return;
      overrides.delete(conversationId);
      emit();
    });
}

/** Compact Context: not repeated after a lost connection, as two in a row would summarize the summary */
export function compact(chatId: string) {
  if (isDraftChat(chatId)) return Promise.resolve();
  return getOutbox(chatId)
    .request('conversation.compact', { conversationId: Number(chatId) }, {}, { repeatable: false });
}

export type TokenUsage = { input: number; output: number; cacheRead: number; cacheWrite: number; cost: number };
export type Usage = {
  // Tokens the model saw in the latest response of the current context, as pi's footer shows
  contextTokens?: number;
  contextWindow?: number;
  // Spend by `provider/modelId`, most expensive first; the whole spend, refreshes that kept the cache warm included
  models: { model: string; usage: TokenUsage }[];
  total: TokenUsage;
  cost: number;
};

function tokenUsage(object: any): TokenUsage {
  return {
    input: object?.input ?? 0,
    output: object?.output ?? 0,
    cacheRead: object?.cacheRead ?? 0,
    cacheWrite: object?.cacheWrite ?? 0,
    cost: object?.cost?.total ?? 0,
  };
}

/**
 * A conversation's usage (ios/Tau/Server/ServerStore.swift `usage`): `pi.usage`'s ledger by model, and the context's
 * fill from the latest response since the newest reset or compaction (an aborted or failed one reports nothing)
 */
export function computeUsage(
  entries: Entry[], head: number | undefined, usageDoc: any, contextWindow?: number, cacheCost = 0,
): Usage {
  const ledger = (usageDoc?.models ?? {}) as Record<string, unknown>;
  const byModel = Object.entries(ledger).map(([model, value]) => ({ model, usage: tokenUsage(value) }))
    .sort((a, b) => b.usage.cost - a.usage.cost);
  const total = byModel.reduce((sum, { usage }) => ({
    input: sum.input + usage.input,
    output: sum.output + usage.output,
    cacheRead: sum.cacheRead + usage.cacheRead,
    cacheWrite: sum.cacheWrite + usage.cacheWrite,
    cost: sum.cost + usage.cost,
  }), tokenUsage(undefined));
  let contextTokens: number | undefined;
  for (const entry of [...entries].sort((a, b) => b.id - a.id)) {
    if (head !== undefined && entry.id <= head) break;
    if (entry.kind === 'pi.reset' || entry.kind === 'pi.compaction') break;
    const usage = entry.kind === 'pi.assistant' ? (entry.model as any[] | undefined)?.[0]?.usage : undefined;
    if (!usage) continue;
    const value = tokenUsage(usage);
    const sum = value.input + value.output + value.cacheRead + value.cacheWrite;
    if (sum > 0) {
      contextTokens = sum;
      break;
    }
  }
  return {
    contextTokens, contextWindow, models: byModel, total, cost: total.cost + cacheCost,
  };
}

export function usageOf(chatId: string): Usage {
  const agent = agentOf(chatId);
  const window = modelInfo(agent.model, slotOfChat(chatId))?.contextWindow;
  if (isDraftChat(chatId)) return computeUsage([], undefined, undefined, window);
  const conversationId = Number(chatId);
  const { entries, head } = entriesOf(conversationId);
  const cacheCost = (dialogs.dialogs.get(conversationId)?.cache?.cost as number | undefined) ?? 0;
  return computeUsage(entries, head, docsOf(conversationId)?.['pi.usage'], window, cacheCost);
}

export function contextPercent(usage: Usage) {
  if (usage.contextTokens === undefined || !usage.contextWindow) return undefined;
  return Math.round((usage.contextTokens / usage.contextWindow) * 100);
}

/** "21%, 41k of 200k", or what is known of it */
export function describeContext(usage: Usage) {
  if (usage.contextTokens === undefined) return 'Empty';
  const percent = contextPercent(usage);
  if (percent === undefined) return `${formatTokens(usage.contextTokens)} tokens`;
  return `${percent}%, ${formatTokens(usage.contextTokens)} of ${formatTokens(usage.contextWindow!)}`;
}

/** The Usage row's second line: how full the context is, and the spend */
export function summarizeUsage(usage: Usage) {
  const percent = contextPercent(usage);
  const context = percent !== undefined ? `${percent}%`
    : usage.contextTokens === undefined ? 'Empty' : `${formatTokens(usage.contextTokens)} tokens`;
  return `${context}, ${formatCost(usage.cost)}`;
}
