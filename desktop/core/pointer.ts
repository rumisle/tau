// What Windows does differently with the mouse and the window's buttons.

import { MAC } from "../base/system";

// It says that the mouse moved also when something new comes to lie under it. Then a list opened by the keyboard would
// begin at the row the mouse happens to rest on.

/** Where the window's buttons stand. On Windows they stay in the corner: an offset there also takes its height, twice, off
 * what can be clicked, which left nothing of it in a low bar. */
export const windowButtons = (at: { x: number; y: number }) => (MAC ? { controlsOffset: at } : {});

let last = "";
/** Whether it is somewhere else than when it was last heard of. */
export function moved({ pagePosition: { x, y } }: { pagePosition: { x: number; y: number } }) {
  const now = `${x},${y}`;
  if (now === last) return false;
  last = now;
  return true;
}
