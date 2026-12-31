// Calls of tools that have a card: they stand on their own in the transcript, and not in a run of work.

import type { Item, Step, StepOf } from "tau/transcript";
import type { Call, ToolCard } from "./contract";

export interface CardStep {
  id: string;
  kind: "card";
  at: number;
  ms?: number;
  call: Call;
}
export const asCard = (s: Step | CardStep | undefined) => (s?.kind === "card" ? s : undefined);

/** One per view of a chat. What has not changed stays the same object, as rows go by it. */
export function carder(callOf: (id: string) => Call | undefined) {
  const done = new WeakMap<StepOf<"tool">, CardStep>();
  /** Turns that are over, as they come here with each word of the last one. */
  let turns = new WeakMap<Item, Item>();
  let kinds = "";
  const step = (s: Step, cards: ToolCard[]): Step => {
    if (s.kind !== "tool" || s.failed || s.stopped || !cards.some((c) => c.tool === s.tool)) return s;
    const was = done.get(s);
    if (was) return was as unknown as Step;
    const call = callOf(s.id);
    if (!call || !cards.some((c) => c.tool === s.tool && c.when(call.args))) return s;
    const made: CardStep = { id: s.id, kind: "card", at: s.at, ms: s.ms, call };
    if (call.result) done.set(s, made);
    return made as unknown as Step;
  };
  return (items: readonly Item[], cards: ToolCard[]): readonly Item[] => {
    if (!cards.length) return items;
    const now = cards.map((c) => c.tool).join();
    if (now !== kinds) [kinds, turns] = [now, new WeakMap()];
    return items.map((item) => {
      if (item.kind !== "turn") return item;
      const was = turns.get(item);
      if (was) return was;
      const steps = item.steps.map((s) => step(s, cards));
      const made = steps.some((s, i) => s !== item.steps[i]) ? { ...item, steps } : item;
      if (item.ended) turns.set(item, made);
      return made;
    });
  };
}
