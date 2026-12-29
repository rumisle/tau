// One clock for every endless motion, so that they change in the same frame, and only as often as they need to. Each
// change makes the system redraw much of the window; as animations of its own, at every refresh of a large screen, they
// kept the GPU busy for as long as an agent worked.

import { cleanup, computed, lifecycle, reduceMotion, signal, untracked } from "nsh";

const RATE = 15;
const now = signal(0);
let users = 0;
let timer: ReturnType<typeof setInterval> | undefined;

/** Goes from 0 to 1 every `ms`, for as long as the component that asks is there and the app can be seen. It changes
 * `rate` times a second. */
export function beat(ms: number, rate = RATE): () => number {
  if (!users++) {
    now.set(Date.now());
    timer = setInterval(() => untracked(lifecycle) !== "background" && now.set(Date.now()), 1000 / RATE);
  }
  cleanup(() => {
    if (!--users) clearInterval(timer);
  });
  const step = 1000 / rate;
  return computed(() => (reduceMotion() ? 0 : ((Math.floor(now() / step) * step) % ms) / ms));
}
