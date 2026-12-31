// Whether the user is at the app, and which windows they look at.

import { signal, untracked } from "nsh";
import { User } from "../native";

/** The one in front last. */
export const focusedWindows = signal<string[]>([]);
export function windowHasFocus(w: string, on: boolean) {
  const others = untracked(focusedWindows).filter((x) => x !== w);
  if (on || others.length !== untracked(focusedWindows).length) focusedWindows.set(on ? [...others, w] : others);
}
let touched = Date.now();
export const touch = () => {
  touched = Date.now();
};
/** After this long without input, the user counts as away. */
const AWAY = 3 * 60_000;
/** Milliseconds since the app was last touched. */
export const idle = () => Date.now() - touched;
export const isPresent = () => focusedWindows().length > 0 && idle() < AWAY;
/** The user is at this computer, in whichever app, for all the system tells. */
export const isHere = () => isPresent() || (User.available() && User.idle() < AWAY && !User.locked());
