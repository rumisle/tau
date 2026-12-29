// One clock for every endless motion, so that all of them change in the same frame. The system's own animations each
// redraw the window at a moment of their own, together at every refresh of the screen: on a large one, that alone kept
// the GPU busy for as long as an agent worked.

import { cleanup, lifecycle, reduceMotion, signal, untracked } from "nsh";

const RATE = 30;
const now = signal(0);
let users = 0;
let timer: ReturnType<typeof setInterval> | undefined;

/** Goes from 0 to 1 every `ms`, for as long as the component that asks is there and the app can be seen. */
export function beat(ms: number): () => number {
  if (!users++) {
    now.set(Date.now());
    timer = setInterval(() => untracked(lifecycle) !== "background" && now.set(Date.now()), 1000 / RATE);
  }
  cleanup(() => {
    if (!--users) clearInterval(timer);
  });
  return () => (reduceMotion() ? 0 : (now() % ms) / ms);
}
