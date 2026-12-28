// Search on the server (docs/search.md), and marking the matches in a text.

import type { TauClient } from "../../../client/src/connection.ts";

/** `parts` in a row; the last may be a prefix or have one typo. */
export interface Term {
  tokens: string[];
  prefix: boolean;
  variants: string[];
}

export type Kind = "user" | "assistant" | "reasoning" | "title";
export type Range = [number, number];

export interface Hit {
  entryId: number;
  kind: Kind;
  time: number;
}

export interface Found {
  conversation: number;
  entryId?: number;
  kind: Kind;
  time: number;
  text: string;
  ranges: Range[];
  score: number;
}

export async function searchChats(client: TauClient, query: string, offset: number, limit: number): Promise<{ found: Found[]; more: boolean }> {
  type Result = { conversationId: number; score: number; hits: (Omit<Hit, "entryId"> & { entryId?: number; text: string; before: boolean; after: boolean; ranges: Range[] })[] };
  const { results, total } = await client.request<{ results: Result[]; total: number }>("search", { query, typing: true, offset, limit });
  const found = results.flatMap((r) => {
    const h = r.hits[0];
    if (!h) return [];
    const lead = h.before ? "…" : "";
    return [{
      conversation: r.conversationId,
      entryId: h.entryId,
      kind: h.kind,
      time: h.time,
      text: `${lead}${h.text.replace(/\s/g, " ")}${h.after ? "…" : ""}`,
      ranges: h.ranges.map(([a, b]): Range => [a + lead.length, b + lead.length]),
      score: r.score,
    }];
  });
  return { found, more: offset + results.length < total };
}

/** Finds words in a row, the last one possibly unfinished. Quotes would require whole words. */
export const inARow = (query: string) => query.replace(/"/g, " ").trim().replace(/\s+/g, "-").replace(/^-+/, "");

export const searchChat = (client: TauClient, conversation: number, query: string): Promise<{ hits: Hit[]; terms: Term[] }> =>
  client.request("search", { query, typing: true, conversationId: conversation });

const HAN = /[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uac00-\ud7af\uf900-\ufaff\u{20000}-\u{2ffff}]/u;
/** Han characters separate words, and are matched one by one. */
const WORDS = new RegExp(`(?:(?!${HAN.source})[\\p{L}\\p{N}])+`, "gu");
const plain = (word: string) => word.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

export function rangesIn(text: string, terms: Term[]): Range[] {
  if (!terms.length) return [];
  const out: Range[] = [];
  const lower = text.toLowerCase();
  let all: { word: string; from: number; to: number }[] | undefined;
  const words = () => (all ??= [...text.matchAll(WORDS)].map((m) => ({ word: plain(m[0]), from: m.index!, to: m.index! + m[0].length })));
  for (const { tokens, prefix, variants } of terms) {
    if (!tokens.length) continue;
    if (tokens.every((t) => [...t].every((c) => HAN.test(c)))) {
      const needle = tokens.join("");
      for (let i = lower.indexOf(needle); i >= 0; i = lower.indexOf(needle, i + needle.length)) out.push([i, i + needle.length]);
      continue;
    }
    for (let i = 0; i + tokens.length <= words().length; i++) {
      const last = tokens.length - 1;
      const end = words()[i + last];
      const begins = prefix && end.word.startsWith(tokens[last]);
      const fits = tokens.every((t, k) => words()[i + k].word === t || (k === last && (begins || (last === 0 && variants.includes(end.word)))));
      if (!fits) continue;
      const whole = end.word === tokens[last] || variants.includes(end.word);
      out.push([words()[i].from, whole ? end.to : Math.min(end.to, end.from + tokens[last].length)]);
    }
  }
  out.sort((a, b) => a[0] - b[0] || b[1] - a[1]);
  return out.filter((r, i) => i === 0 || r[0] >= out[i - 1][1]);
}

/** The match with the most terms closest together. */
export function bestOf(text: string, terms: Term[]): number {
  if (terms.length < 2) return 0;
  const all = terms.flatMap((t, term) => rangesIn(text, [t]).map(([from, to]) => ({ term, from, to }))).sort((a, b) => a.from - b.from);
  let best = { terms: 0, span: 0, from: 0 };
  const last = new Map<number, number>();
  for (const r of all) {
    last.set(r.term, r.from);
    const from = Math.min(...last.values());
    const span = r.to - from;
    if (last.size > best.terms || (last.size === best.terms && span < best.span)) best = { terms: last.size, span, from };
  }
  return Math.max(0, rangesIn(text, terms).findIndex(([from, to]) => from <= best.from && best.from < to));
}

/** Estimates how far down a text a position is, from 0 to 1, when lines are `cols` wide. */
export function shareAt(text: string, at: number, cols: number): number {
  const wide = (line: string) => [...line].reduce((n, c) => n + (c.charCodeAt(0) < 0x2e80 ? 1 : 2), 0);
  const lines = (t: string) => t.split("\n").reduce((n, l) => n + (l ? Math.ceil(wide(l) / Math.max(1, cols)) : 0.6), 0);
  const above = text.slice(0, at);
  return Math.max(0, lines(above) - (/(^|\n)$/.test(above) ? 0.6 : 1)) / Math.max(1, lines(text));
}

export function pieces(text: string, ranges: Range[]): { text: string; hit: boolean }[] {
  const out: { text: string; hit: boolean }[] = [];
  let at = 0;
  for (const [from, to] of ranges) {
    if (from > at) out.push({ text: text.slice(at, from), hit: false });
    out.push({ text: text.slice(from, to), hit: true });
    at = to;
  }
  if (at < text.length || !out.length) out.push({ text: text.slice(at), hit: false });
  return out;
}

/** Removes Markdown from an excerpt. */
export function bare({ text, ranges }: { text: string; ranges: Range[] }): { text: string; ranges: Range[] } {
  const gone: Range[] = [...text.matchAll(/(?<=^|\s)#{1,6}\s+|\*\*|__|`+|(?<=^|\s)>\s+|\s*\|(?:\s*:?-{2,}:?\s*\|)+|(?<=^|\s)\|\s*|\s*\|(?=\s|$)/g)].map((m) => [m.index!, m.index! + m[0].length]);
  const before = (at: number) => gone.reduce((n, [a, b]) => n + Math.max(0, Math.min(at, b) - a), 0);
  let [out, at] = ["", 0];
  for (const [a, b] of gone) {
    out += text.slice(at, a);
    at = b;
  }
  return { text: out + text.slice(at), ranges: ranges.map(([a, b]): Range => [a - before(a), b - before(b)]).filter(([a, b]) => b > a) };
}

/** Starts an excerpt shortly before its first match. */
export function fromMatch({ text, ranges }: { text: string; ranges: Range[] }, lead = 10): { text: string; ranges: Range[] } {
  const cut = (ranges[0]?.[0] ?? 0) - lead;
  if (cut <= 1) return { text, ranges };
  return { text: `…${text.slice(cut)}`, ranges: ranges.map(([a, b]): Range => [a - cut + 1, b - cut + 1]) };
}
