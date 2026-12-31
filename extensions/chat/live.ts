// What the chats that are open show, by chat, and how much of it each pane shows.

import { signal } from "nsh";
import { byView, isWorking, type Transcript, type Turn } from "tau/transcript";

const EMPTY: Transcript = { items: [], queue: [], usage: { tokens: 0, cost: 0, cached: 0 } };
export const live = byView<Transcript>();
export const transcriptOf = (view: string): Transcript => live.of(view) ?? EMPTY;
export const runningTurn = (view: string): Turn | undefined => {
  const last = transcriptOf(view).items.findLast((i): i is Turn => i.kind === "turn");
  return last && isWorking(last) ? last : undefined;
};

/** `steps`: each run is one line that opens. `every`: all steps are open. */
export type Detail = "steps" | "every";
const details = signal<Record<string, Detail>>({});
export const detailOf = (pane: string): Detail => details()[pane] ?? "steps";
export const toggleDetail = (pane: string) => details.set({ ...details(), [pane]: detailOf(pane) === "steps" ? "every" : "steps" });
