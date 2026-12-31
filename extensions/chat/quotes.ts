// Quotes in messages (docs/quotes.md): parsing `<tau:quote>` tags, and converting to and from the editor's document.

/** Trailing punctuation is not part of a link. */
export function linked(text: string): { text: string; url?: string }[] {
  const out: { text: string; url?: string }[] = [];
  let at = 0;
  for (const m of text.matchAll(/(?:https?:\/\/|tau:\/\/[0-9a-f]{8}\/\d)[^\s<>"，。；：、！？（）「」]*/gi)) {
    let url = m[0].replace(/[.,;:!?'*_]+$/, "");
    if (url.endsWith(")") && !url.includes("(")) url = url.slice(0, -1);
    if (m.index! > at) out.push({ text: text.slice(at, m.index) });
    out.push({ text: url, url });
    at = m.index! + url.length;
  }
  if (at < text.length) out.push({ text: text.slice(at) });
  return out;
}

/** ProseMirror's JSON. */
export interface Node {
  type: string;
  content?: Node[];
  text?: string;
  marks?: { type: string }[];
  attrs?: Record<string, unknown>;
}

export interface Span {
  text: string;
  quoted: boolean;
}

export type Block = { kind: "text"; lines: Span[][] } | { kind: "quote"; lines: string[] };

const OPEN = "<tau:quote>";
const CLOSE = "</tau:quote>";
const escape = (s: string) => s.replaceAll(CLOSE, `&lt;/tau:quote>`);
const unescape = (s: string) => s.replaceAll(`&lt;/tau:quote>`, CLOSE);

export function parse(text: string): Block[] {
  const out: Block[] = [];
  const own = (s: string) => {
    if (s) {
      out.push({ kind: "text", lines: s.split("\n").map(spans) });
    }
  };
  const block = /(^|\n)<tau:quote>\n([\s\S]*?)\n<\/tau:quote>(?=\n|$)/g;
  let at = 0;
  for (const m of text.matchAll(block)) {
    own(text.slice(at, m.index));
    out.push({ kind: "quote", lines: unescape(m[2]).split("\n") });
    at = m.index! + m[0].length;
    // The line break after a quote belongs to it.
    if (text[at] === "\n") {
      at++;
    }
  }
  own(text.slice(at));
  return out;
}

function spans(line: string): Span[] {
  const out: Span[] = [];
  let at = 0;
  for (const m of line.matchAll(/<tau:quote>(.*?)<\/tau:quote>/g)) {
    if (m.index! > at) out.push({ text: line.slice(at, m.index), quoted: false });
    out.push({ text: unescape(m[1]), quoted: true });
    at = m.index! + m[0].length;
  }
  if (at < line.length) out.push({ text: line.slice(at), quoted: false });
  return out;
}

const words = (text: string, quoted = false): Node[] => (text ? [{ type: "text", text, ...(quoted ? { marks: [{ type: "quoted" }] } : {}) }] : []);
const paragraph = (content: Node[]): Node => (content.length ? { type: "paragraph", content } : { type: "paragraph" });

export const quoteBlock = (text: string): Node => ({ type: "quote", content: text.split("\n").map((l) => paragraph(words(l))) });
export const quotedWords = (text: string): Node => words(text, true)[0];

export function toDoc(text: string): Node {
  const content = parse(text).flatMap((b): Node[] =>
    b.kind === "quote" ? [quoteBlock(b.lines.join("\n"))] : b.lines.map((l) => paragraph(l.flatMap((s) => words(s.text, s.quoted)))),
  );
  if (!content.length || content[content.length - 1].type === "quote") {
    content.push(paragraph([]));
  }
  return { type: "doc", content };
}

export function fromDoc(doc: Node): string {
  const line = (p: Node, plain: boolean) =>
    (p.content ?? []).map((t) => (t.type === "mention" ? `@${t.attrs?.id}` : t.marks?.some((m) => m.type === "quoted") && !plain ? `${OPEN}${escape(t.text ?? "")}${CLOSE}` : (t.text ?? ""))).join("");
  const blocks = (doc.content ?? []).map((n) =>
    n.type === "quote" ? `${OPEN}\n${escape((n.content ?? []).map((p) => line(p, true)).join("\n"))}\n${CLOSE}` : line(n, false),
  );
  return blocks.join("\n").trim();
}

export function preview(text: string): string {
  const blocks = parse(text);
  const own = blocks.flatMap((b) => (b.kind === "text" ? b.lines.map((l) => l.map((s) => s.text).join("")) : []));
  const said = own.join(" ").trim();
  return (said || blocks.flatMap((b) => (b.kind === "quote" ? b.lines : [])).join(" ")).replace(/\s+/g, " ").trim();
}

export function markdown(text: string): string {
  return parse(text)
    .map((b) => (b.kind === "quote" ? `${b.lines.map((l) => `> ${l}`).join("\n")}\n` : b.lines.map((l) => l.map((s) => (s.quoted ? `“${s.text}”` : s.text)).join("")).join("\n")))
    .join("\n")
    .trim();
}
