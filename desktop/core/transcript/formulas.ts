// NSH's formula fonts have no Chinese and leave blanks for it, so such a formula is written as plain text, or as its
// source if it is too complex.

const DRAWN = /^[\u0000-\u024f\u0370-\u03ff\u2000-\u209f\u2100-\u22ff\u27c0-\u2aff]*$/;
export const drawn = (tex: string) => DRAWN.test(tex);
/** Tells formulas from two prices, or two shell variables, with words between them. */
const isFormula = (tex: string) => /\\[a-zA-Z]|[^\s=]\s*[=≈≠≤≥]\s*[^\s=]/.test(tex);

const SIGNS: Record<string, string> = {
  ...{ times: "×", cdot: "·", div: "÷", pm: "±", le: "≤", leq: "≤", ge: "≥", geq: "≥", ne: "≠", neq: "≠", approx: "≈" },
  ...{ to: "→", rightarrow: "→", sum: "∑", infty: "∞", quad: " ", qquad: " ", "%": "%", ",": " ", ";": " ", " ": " " },
};
export function plainFormula(tex: string): string | undefined {
  let s = tex.replace(/\\(?:text|mathrm|mathbf|mathit|operatorname|textbf)\s*\{([^{}]*)\}/g, "$1");
  const part = (x: string) => (/[\s+\-×·/=]/.test(x.trim()) ? `(${x.trim()})` : x.trim());
  for (let was = ""; was !== s; ) [was, s] = [s, s.replace(/\\[dt]?frac\s*\{([^{}]*)\}\s*\{([^{}]*)\}/g, (_, a, b) => `${part(a)} / ${part(b)}`)];
  s = s.replace(/\\(?:left|right)(?![a-z])/g, "").replace(/\\([a-zA-Z]+|[%,; ])/g, (all, name) => SIGNS[name] ?? all);
  return /[\\{}^_&]/.test(s) ? undefined : s.replace(/\s*([=≈≠≤≥<>+×÷→])\s*/g, " $1 ").replace(/\s+/g, " ").trim();
}

const PRICE = /(`+[^`]*`+)|(\\?)\$(?=\d[\d,.]*[kKmMbB%]?[+/]?(?:\*\*)?\s*(?:$|[\u2e80-\u9fff\uff00-\uffef、。，；：）]|-\s*\$|[,;:.)]?\s+[A-Za-z]{2,}))/g;
const VARIABLE = /(`+[^`]*`+)|(\\?)\$(?=[A-Z_][A-Z0-9_]+[\u2e80-\u9fff\uff00-\uffef])/g;
const escaped = (all: string, code?: string, already?: string) => (code || already ? all : "\\$");
const priced = (line: string) => line.replace(PRICE, escaped).replace(VARIABLE, escaped);

const INLINE = /(`+[^`]*`+)|(?<!\\)(\$\$?)(?=\S)([^$\n]*[^$\s\\])\2(?!\d)|\\\((.+?)\\\)|\\\[(.+?)\\\]/g;
const isVariable = (tex: string, next: string) => /^[A-Z_][A-Z0-9_]+(?![a-z])/.test(tex) && /[A-Za-z_{]/.test(next);

/** Rewrites formulas that cannot be drawn, and escapes dollars that are not part of one. */
export const written = (line: string) =>
  priced(line).replace(INLINE, (all, code, _, inDollars, round, square, at: number, rest: string) => {
    const tex: string | undefined = inDollars ?? round ?? square;
    if (code || !tex) return all;
    if (drawn(tex) ? inDollars && isVariable(tex, rest[at + all.length] ?? "") : !isFormula(tex)) return inDollars ? all.replaceAll("$", "\\$") : all;
    return drawn(tex) ? all : (plainFormula(tex) ?? `\`${tex}\``);
  });

export const plainMath = (text: string) =>
  priced(text).replace(INLINE, (all, code, _, inDollars, round, square, at: number, rest: string) => {
    const tex: string | undefined = inDollars ?? round ?? square;
    if (code || !tex || (inDollars && isVariable(tex, rest[at + all.length] ?? ""))) return all;
    return isFormula(tex) || (drawn(tex) && /[\^_]/.test(tex)) ? (plainFormula(tex) ?? tex) : all;
  }).replaceAll("\\$", "$");

export const writtenBlock = (lines: string[]) => {
  const tex = lines.slice(1, -1).join("\n");
  if (drawn(tex)) return lines;
  const plain = plainFormula(tex.replace(/\n/g, " "));
  return plain === undefined ? ["```", tex, "```"] : ["", plain, ""];
};
