// Light and dark. Named colours are in theme.json. Everything is read when drawn, so it follows the system.

import { colorScheme, setColorScheme, signal, Storage, token, untracked } from "nsh";

export const dark = () => colorScheme() === "dark";

export type Appearance = "system" | "light" | "dark";
const KEY = "appearance.v1";
export const appearance = signal<Appearance>("system");
export function setAppearance(to: Appearance) {
  appearance.set(to);
  setColorScheme(to);
  void Storage.setItem(KEY, to);
}
/** The system's appearance when the user switched away from it. Switching back to it follows the system again. */
let apart: boolean | undefined;
export function toggleDark() {
  const to = !dark();
  if (untracked(appearance) === "system") apart = !to;
  setAppearance(to === apart ? "system" : to ? "dark" : "light");
  if (to === apart) apart = undefined;
}
void Storage.getItem(KEY).then((kept) => /^(system|light|dark)$/.test(kept ?? "") && (appearance.set(kept as Appearance), setColorScheme(kept as Appearance)));

export const shade = (alpha: number) => thin("shade", dark() ? alpha * 1.25 : alpha);

export const thin = (name: Parameters<typeof token>[0], alpha: number) => faded(`${token(name)}`, alpha);
/** "#rrggbb", see-through. */
export function faded(color: string, alpha: number) {
  const n = Number.parseInt(color.slice(1, 7), 16);
  return `rgba(${n >> 16}, ${(n >> 8) & 255}, ${n & 255}, ${+alpha.toFixed(3)})`;
}
export const tint = (alpha: number) => thin("brand", alpha);

type Tree = { readonly [k: string]: unknown };
type Part<T> = { [K in keyof T]?: T[K] extends Tree ? Part<T[K]> : unknown };
const isTree = (v: unknown): v is Tree => !!v && typeof v === "object" && !Array.isArray(v);
/** Merges two sets of values, and reads the right one on each access. */
export function themed<T extends Tree>(light: T, onDark: Part<T>): T {
  const out = {};
  for (const [k, v] of Object.entries(light)) {
    const d = (onDark as Tree)[k];
    const both = isTree(v) ? themed(v, (d ?? {}) as Part<Tree>) : undefined;
    Object.defineProperty(out, k, { enumerable: true, get: () => both ?? (d !== undefined && dark() ? d : light[k]) });
  }
  return out as T;
}
