// Each pane's search in its chat: the matches from the server, newest first, and which one is current.

import { signal, untracked } from "nsh";
import { TextView } from "nsh/base";
import { asShown } from "./markdown";
import { type Hit, rangesIn, type Term } from "./server/search";
import { isWork, type Item, type Step } from "./transcript";

export interface Find {
  query: string;
  /** Undefined until the server answers. */
  hits?: Hit[];
  terms: Term[];
  at: number;
  /** Which mark within the match; undefined picks the best one. */
  nth?: number;
  /** The entry to start at. */
  from?: number;
}

const finds = signal<Record<string, Find>>({});
const set = (pane: string, f: Find | undefined) => finds.set({ ...finds(), [pane]: f as Find });

export const findOf = (pane: string): Find | undefined => finds()[pane];
export const asked = signal(0);

export function openFind(pane: string, query?: string, from?: number) {
  const now = untracked(finds)[pane];
  if (!now || query !== undefined) set(pane, { query: query ?? "", terms: [], at: 0, from });
  asked.set(untracked(asked) + 1);
}
export const closeFind = (pane: string) => set(pane, undefined);

export const setQuery = (pane: string, query: string) => set(pane, { query, terms: [], at: 0 });

export function answer(pane: string, query: string, hits: Hit[], terms: Term[]) {
  const now = untracked(finds)[pane];
  if (now?.query !== query) return;
  set(pane, { query, hits, terms, at: Math.max(0, hits.findIndex((h) => h.entryId === now.from)) });
}

export function refresh(pane: string, query: string, hits: Hit[], terms: Term[]) {
  const now = untracked(finds)[pane];
  if (now?.query !== query || !now.hits || (hits.length === now.hits.length && hits[0]?.entryId === now.hits[0]?.entryId)) return;
  const stands = now.hits[now.at]?.entryId;
  set(pane, { ...now, hits, terms, at: Math.max(0, hits.findIndex((h) => h.entryId === stands)) });
}

/** The number of marks in a match, counted by the chat that draws it. Matches it has not drawn count as one. */
const counters = signal<Record<string, (hit: Hit) => number>>({});
export const countWith = (pane: string, count: (hit: Hit) => number) => counters.set({ ...untracked(counters), [pane]: count });
const marksAt = (pane: string, f: Find, hit: Hit) => (f.terms.length > 1 ? 1 : Math.max(1, counters()[pane]?.(hit) ?? 1));

export function step(pane: string, d: 1 | -1) {
  const f = untracked(finds)[pane];
  if (!f?.hits?.length) return;
  const n = untracked(() => marksAt(pane, f, f.hits![f.at]));
  const to = Math.min(f.nth ?? n - 1, n - 1) - d;
  if (to >= 0 && to < n) return set(pane, { ...f, nth: to });
  set(pane, { ...f, at: (f.at + d + f.hits.length) % f.hits.length, nth: d > 0 ? undefined : 0 });
}

export function countOf(pane: string): { at: number; of: number } | undefined {
  const f = findOf(pane);
  if (!f?.hits?.length) return undefined;
  const counts = f.hits.map((h) => marksAt(pane, f, h));
  const n = counts[f.at];
  const before = counts.slice(0, f.at).reduce((a, b) => a + b, 0);
  return { at: before + n - Math.min(f.nth ?? n - 1, n - 1), of: counts.reduce((a, b) => a + b, 0) };
}
export const nthOf = (pane: string, n: number, best: () => number) => {
  const f = findOf(pane);
  return (f?.terms.length ?? 0) > 1 ? best() : Math.min(f?.nth ?? n - 1, n - 1);
};

export const targetOf = (pane: string): Hit | undefined => {
  const f = findOf(pane);
  return f?.hits?.[f.at];
};
const NONE: Term[] = [];
export const marksOf = (pane: string): Term[] => findOf(pane)?.terms ?? NONE;

/** `folds` are the rows to open to see the match. */
export interface Place {
  index: number;
  key: string;
  folds: string[];
}

export const withThoughts = (items: Item[], hits: Hit[], terms: Term[]): Hit[] =>
  hits.flatMap((h) => {
    if (h.kind !== "assistant") return [h];
    const thought = items.some((i) => i.kind === "turn" && i.steps.some((s) => s.kind === "thinking" && s.entry === h.entryId && rangesIn(s.text, terms).length > 0));
    return thought ? [h, { ...h, kind: "reasoning" as const }] : [h];
  });

export function textAt(items: Item[], hit: Hit, terms: Term[]): string | undefined {
  const place = locate(items, hit, terms);
  const item = place && items[place.index];
  if (!item) return undefined;
  const plain = (markdown: string) => TextView.plainText(TextView.parse(markdown));
  if (item.kind === "post") return plain(item.text);
  const step = item.kind === "turn" ? item.steps.find((s) => s.id === place.key) : undefined;
  return step?.kind === "text" ? plain(asShown(step.markdown)) : step?.kind === "thinking" ? step.text : undefined;
}

export function locate(items: Item[], hit: Hit, terms: Term[]): Place | undefined {
  const text = (s: Step) => (s.kind === "thinking" ? s.text : s.kind === "text" ? s.markdown : "");
  const fit = (s: Step) => (s.kind === "steer" && s.entry === hit.entryId ? 9 : "entry" in s && s.entry === hit.entryId ? 1 + (rangesIn(text(s), terms).length ? 1 : 0) + ((s.kind === "thinking") === (hit.kind === "reasoning") ? 1 : 0) : s.id === `e${hit.entryId}` ? 9 : 0);
  for (let index = items.length - 1; index >= 0; index--) {
    const item = items[index];
    if (item.kind === "post" && item.entry === hit.entryId) return { index, key: item.id, folds: [] };
    if (item.kind !== "turn") continue;
    if (item.entry === hit.entryId) return { index, key: item.id, folds: item.notice ? [item.id] : [] };
    const best = item.steps.reduce<{ at: number; fit: number }>((b, s, at) => (fit(s) > b.fit ? { at, fit: fit(s) } : b), { at: -1, fit: 0 });
    if (best.at < 0) continue;
    const step = item.steps[best.at];
    if (!isWork(step)) return { index, key: step.id, folds: [] };
    let first = best.at;
    while (first > 0 && isWork(item.steps[first - 1])) first--;
    return { index, key: step.id, folds: [`run:${item.steps[first].id}`, step.id] };
  }
  return undefined;
}
