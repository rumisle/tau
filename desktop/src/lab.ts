// What the demo app (Lab.tsx) can do besides: start over, and show the setup pages.

import { signal } from "nsh";

export let restart = () => {};
export const onRestart = (f: () => void) => {
  restart = f;
};

export const setup = signal(false);
