// `node check-look.ts` checks that corners, lines, grounds and shadows come from base/look.ts (docs/desktop-design.md).
// It is not in `nsh test` because tests cannot read the source.

import { readdir, readFile } from "fs/promises";

const DRAWN = ["Sketch.tsx", "Icon.tsx", "appearance/Themes.tsx", "WidgetPage.tsx"];
const OWN = [/\btint[=:]/, /^\s*\["#\w{6}", "#\w{6}"\],$/, /^const (SERIES|GREY)\b/, /get knob\(\)/, /linear-gradient/, /inset 0 1px 0/, /"#ffffff"/, /earchMatch: /];

const RULES: { what: string; is: RegExp; but?: (line: string) => boolean }[] = [
  {
    what: "a corner is one of RADIUS, or half the height beside it",
    is: /[rR]adius: (?:z\()?[\d.]+/,
    but: (l) => {
      const [r, h] = [/[rR]adius: (?:z\()?([\d.]+)/, /(?:height|width): (?:z\()?([\d.]+)/].map((x) => Number(x.exec(l)?.[1]));
      return r === h / 2 || r === h / 4 || /width: 64, height: 64/.test(l);
    },
  },
  { what: "a colour is the theme's (INK, TONE, a ground of look.ts)", is: /rgba?\(|#[0-9a-fA-F]{6}\b/ },
  { what: "a line is an EDGE or a RULE", is: /border\w*Width: (?:0\.5|1)(?![\d.])(?!.*lit\(\))/ },
  { what: "a ground to press is QUIET, BUTTON, PRIMARY or DANGER", is: /shade\(/, but: (l) => /strokeStyle/.test(l) },
  { what: "a shadow is a RAISED one's", is: /boxShadow: ["`]/, but: (l) => /PANE/.test(l) },
];

async function files(dir: string): Promise<string[]> {
  const out: string[] = [];
  for (const e of await readdir(dir, { withFileTypes: true })) {
    if (e.isDirectory()) out.push(...(await files(`${dir}/${e.name}`)));
    else if (/\.tsx$/.test(e.name) && !/\.test\./.test(e.name)) out.push(`${dir}/${e.name}`);
  }
  return out;
}

const ROOTS = ["base", "core", "../extensions"].map((dir) => new URL(dir, import.meta.url).pathname);
const wrong: string[] = [];
for (const path of (await Promise.all(ROOTS.map(files))).flat()) {
  if (DRAWN.some((d) => path.endsWith(d))) continue;
  (await readFile(path, "utf8")).split("\n").forEach((line, i) => {
    if (/^\s*(\/\/|\*|\/\*|\{\/\*)/.test(line) || OWN.some((o) => o.test(line))) return;
    for (const r of RULES) if (r.is.test(line) && !r.but?.(line)) wrong.push(`${path}:${i + 1} ${r.what}\n    ${line.trim().slice(0, 160)}`);
  });
}
if (wrong.length) throw new Error(`${wrong.length} outside the design system (docs/desktop-design.md):\n${wrong.join("\n")}`);
console.log("The corners, lines, grounds and shadows are look.ts's");
