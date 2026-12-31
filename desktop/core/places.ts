// The settings window: which page shows, and the history for Back and Forward.

import { signal, untracked } from "nsh";
import { Window } from "nsh/desktop";

/** One of the core's, or an extension's by its name. */
export type Page = string;
/** `item`: what is open in the page, such as a file or a timer. */
export interface Place {
  page: Page;
  item?: string;
}

export const settingsOpen = signal(false);
const trail = signal<{ places: Place[]; at: number }>({ places: [{ page: "general" }], at: 0 });
export const place = () => trail().places[trail().at];
const same = (a: Place, b: Place) => a.page === b.page && a.item === b.item;

export function go(page: Page, item?: string) {
  const { places, at } = untracked(trail);
  const to = { page, item };
  if (!same(places[at], to)) trail.set({ places: [...places.slice(0, at + 1), to], at: at + 1 });
}
export const canStep = (by: 1 | -1) => trail().places[trail().at + by] !== undefined;
export function step(by: 1 | -1) {
  if (untracked(() => canStep(by))) trail.set({ ...untracked(trail), at: untracked(trail).at + by });
}
/** The open item was deleted or renamed: replace it in the history. */
export function leave(page: Page, item?: string) {
  const { places, at } = untracked(trail);
  const kept = places.slice(0, at).filter((p) => !same(p, places[at]));
  const to = { page, item };
  if (kept.length && same(kept.at(-1)!, to)) trail.set({ places: kept, at: kept.length - 1 });
  else trail.set({ places: [...kept, to], at: kept.length });
}

export function openSettings(page?: Page, item?: string) {
  if (page) go(page, item);
  settingsOpen.set(true);
  Window.get("settings")?.focus();
}

export const titles = signal<Record<string, string>>({});
export function titled(item: string, title: string) {
  if (untracked(titles)[item] !== title) titles.set({ ...untracked(titles), [item]: title });
}
