// Where each chat was left (docs/reading-position.md).

import { signal, Storage, untracked } from "nsh";
import type { Item } from "tau/transcript";
import { isList, isObject, stored } from "tau";

export interface Place {
  /** The row at the top of the view, and how far into it the view starts. */
  key: string;
  offset: number;
  height: number;
  /** The last visible row, if it was at the end. */
  low?: { key: string; offset: number };
  zoom?: number;
  end: boolean;
  stamp: string;
  unseen?: boolean;
}

const KEY = "reading";
const MOST = 200;
const places = new Map<string, Place>();
void stored<[string, Place][]>(KEY, isList((x) => Array.isArray(x) && isObject(x[1]))).then((kept) => {
  for (const [view, p] of kept ?? []) if (!places.has(view)) places.set(view, p);
});

let timer: ReturnType<typeof setTimeout> | undefined;
export function leftAt(view: string, place: Place) {
  places.delete(view);
  places.set(view, place);
  clearTimeout(timer);
  timer = setTimeout(() => void Storage.setItem(KEY, JSON.stringify([...places].slice(-MOST))), 800);
}
export const placeOf = (view: string) => places.get(view);

/** Tells whether there is something new. It does not count rows, because older ones load as the user scrolls up. */
export function stampOf(items: readonly Item[]): string {
  const last = items[items.length - 1];
  if (!last) return "";
  if (last.kind !== "turn") return last.id;
  const text = last.steps.reduce((n, s) => n + (s.kind === "text" ? s.markdown.length : 1), 0);
  return `${last.id}:${last.steps.length}:${text}`;
}

/** `stamp` describes what the chat has now; `context` is how much of what was already seen stays visible above anything
 * new. */
export function opensAt(place: Place | undefined, rows: readonly string[], stamp: string, context: number, zoom = 1): { index: number; offset: number } | "end" {
  if (!place) return "end";
  const scale = zoom / (place.zoom ?? 1);
  const index = rows.indexOf(place.key);
  if (!place.end) return index < 0 ? "end" : { index, offset: place.offset * scale };
  if (place.stamp === stamp) return "end";
  const [id, steps] = place.stamp.split(":");
  const asked = steps === "0" ? rows.indexOf(id) : -1;
  if (asked >= 0) return { index: asked, offset: 0 };
  const low = place.low ? rows.indexOf(place.low.key) : -1;
  if (low >= 0) return { index: low, offset: place.low!.offset * scale - context };
  return index < 0 ? "end" : { index, offset: Math.max(0, (place.offset + place.height) * scale - context) };
}

/** Chats whose newest message is in view. Only these are marked as read. */
const newest = signal<Record<string, number>>({});
export const atNewest = (view: string) => !!newest()[view];
export const allRead = signal(0);
export function showsNewest(view: string) {
  const count = (by: number) => {
    const { [view]: n = 0, ...rest } = untracked(newest);
    newest.set(n + by ? { ...rest, [view]: n + by } : rest);
  };
  count(1);
  return () => count(-1);
}

/** Set by each pane, for the commands that scroll its chat. */
export interface Moves {
  /** To the previous or next message from the user. */
  message(d: 1 | -1): void;
  page(d: 1 | -1): void;
  top(): void;
}
export const moves = new Map<string, Moves>();
export const ends = new Map<string, () => void>();
