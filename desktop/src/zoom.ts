// The size of text in chats. It does not affect the rest of the window.

import { signal, Storage } from "nsh";
import { say } from "./notice";

export const ZOOMS = [0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2];
const KEY = "chat.zoom";

export const zoom = signal(1);
void Storage.getItem(KEY).then((kept) => ZOOMS.includes(Number(kept)) && zoom.set(Number(kept)));

export function setZoom(size: number) {
  zoom.set(size);
  say(`${Math.round(size * 100)}%`, 1200);
  void Storage.setItem(KEY, `${size}`);
}

export const zoomBy = (d: 1 | -1) => setZoom(ZOOMS[Math.max(0, Math.min(ZOOMS.length - 1, ZOOMS.indexOf(zoom()) + d))]);

/** A length in a chat, scaled by the zoom. */
export const z = (points: number) => points * zoom();

/** For things to press, which stay at least 24 points. */
export const pressed = (points: number) => Math.max(24, z(points));

type Lengths = { readonly [k: string]: number | Lengths };
export function zoomed<T extends Lengths>(lengths: T): T {
  const out = {};
  for (const [k, v] of Object.entries(lengths)) {
    Object.defineProperty(out, k, { enumerable: true, get: typeof v === "number" ? () => z(v) : ((o) => () => o)(zoomed(v)) });
  }
  return out as T;
}
