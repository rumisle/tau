// Prepares the models' Markdown for NSH's text view.

import { written, writtenBlock } from "./formulas";

/** Chinese and Japanese lines join without the space a line break would add. */
const WIDE = "[\\u2e80-\\u9fff\\uf900-\\ufaff\\uff00-\\uffef\\u{20000}-\\u{3ffff}]";
const JOINS = new RegExp(`${WIDE}\\n${WIDE}`, "u");
const ENDS = new RegExp(`${WIDE}$`, "u");
const BEGINS = new RegExp(`^${WIDE}`, "u");

const linked = (line: string) => line.replace(/(`[^`]*`)|(^|[\s，。：（])(tau:\/\/[0-9a-f]{8}\/\d+(?:\/\d+)?)/gi, (all, code, before, url) => (code ? all : `${before}<${url}>`));

/** `open`: the text ends inside code or a formula. `list`: it starts, or ends, inside a list. */
function walk(markdown: string, list = false) {
  const out: { line: string; raw: boolean }[] = [];
  let fence: string | undefined;
  let block: { ends: string; lines: string[]; bare?: boolean } | undefined;
  let [blank, indented] = [true, false];
  for (const line of markdown.split("\n")) {
    const bare = line.trim();
    indented = /^(?: {4}|\t)/.test(line) && !!bare && !list && (blank || indented);
    if (bare && !/^\s/.test(line)) list = /^(?:[-*+]|\d+[.)])\s/.test(line);
    blank = !bare;
    if (fence) {
      out.push({ line, raw: true });
      if (/^(`{3,}|~{3,})$/.test(bare) && bare[0] === fence[0] && bare.length >= fence.length) fence = undefined;
    } else if (block) {
      block.lines.push(line);
      if (bare !== block.ends) continue;
      if (block.bare) block.lines.push("\\]");
      for (const l of writtenBlock(block.lines)) out.push({ line: l, raw: true });
      block = undefined;
    } else if (indented) out.push({ line, raw: true });
    else if ((fence = /^\s*(`{3,}(?=[^`]*$)|~{3,})/.exec(line)?.[1])) out.push({ line, raw: true });
    else if (bare === "$$" || bare === "\\[") block = { ends: bare === "$$" ? "$$" : "\\]", lines: [line] };
    else if (/^\\begin\{(align|equation|gather|cases|[pbv]?matrix)\*?\}/.test(bare)) (block = { ends: `\\end${/\{.+?\}/.exec(bare)![0]}`, lines: ["\\[", line] }), (block.bare = true);
    // NSH draws `$$…$$` inline, so a formula on its own line is written as `\[…\]`.
    else out.push({ line: written(linked(line)).replace(/^(\s*)\$\$([^$]+)\$\$(\s*)$/, "$1\\[$2\\]$3"), raw: false });
  }
  for (const line of block?.lines.slice(block.bare ? 1 : 0) ?? []) out.push({ line, raw: true });
  return { out, open: !!fence || !!block, list };
}

export function asShown(markdown: string, list = false): string {
  if (!/\$|tau:\/\/|\\(?:[([]|begin)/.test(markdown) && !JOINS.test(markdown)) return markdown;
  return walk(markdown, list).out.reduce((all, { line, raw }, i, lines) => {
    const before = lines[i - 1]?.line ?? "";
    const joins = i > 0 && !raw && ENDS.test(before) && BEGINS.test(line) && !/^\s*#/.test(before);
    return i === 0 ? line : `${all}${joins ? "" : "\n"}${line}`;
  }, "");
}

/** For streaming. Finished paragraphs are processed only once. */
export function streamed(): (markdown: string) => string {
  let done = "";
  let read = "";
  let list = false;
  return (markdown) => {
    if (!markdown.startsWith(done)) [done, read, list] = ["", "", false];
    for (let at = markdown.indexOf("\n\n", done.length); at >= 0; at = markdown.indexOf("\n\n", at + 2)) {
      const part = markdown.slice(done.length, at + 2);
      const end = walk(part, list);
      if (end.open) continue;
      read += asShown(part, list);
      list = end.list;
      done += part;
    }
    return read + asShown(markdown.slice(done.length), list);
  };
}

const inWord = (c: string | undefined) => !!c && !/[\s\u2e80-\u9fff\uac00-\ud7af\uf900-\ufaff\uff00-\uffef]/.test(c);
/** Longer than this, a word is shown before it is complete. */
const WORD = 24;
const whole = (text: string, n: number) => {
  while (n > 0 && (/[\udc00-\udfff\u200d\ufe0f]/.test(text[n] ?? "") || text[n - 1] === "\u200d")) n--;
  return n;
};
/** Cuts at whole words, so a word is never started on one line and moved to the next. `more`: text is still coming, so
 * the last word may be incomplete. */
export function wholeWords(text: string, n: number, more: boolean): number {
  if (n >= text.length && !more) return text.length;
  let i = Math.min(n, text.length);
  const from = i;
  while (i > 0 && inWord(text[i - 1]) && (i === text.length || inWord(text[i]))) {
    if (from - --i > WORD) return whole(text, from);
  }
  return i;
}
