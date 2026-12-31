// Short messages at the bottom of a window.

import { signal, untracked } from "nsh";
import { errorText } from "../transcript/words";

interface Said {
  text: string;
  act?: { label: string; run: () => void };
  at: string;
}
export const front = signal("main");
export const said = signal<Said | null>(null);
const STAYS = 5000;

/** Returns a function that dismisses it. */
export function say(text: string, stays = STAYS, act?: Said["act"]) {
  const it = { text, act, at: untracked(front) };
  said.set(it);
  const over = () => void (said() === it && said.set(null));
  setTimeout(over, stays);
  return over;
}

export const failed = (what: string) => (e: unknown) => void say(`${what}: ${errorText(e instanceof Error ? e.message : String(e))}`);
