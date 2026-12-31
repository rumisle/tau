// What the compiler can't see: who may import what, that what is drawn keeps to the design system
// (docs/desktop-design.md), and that extensions.ts lists every extension.
import fs from "node:fs";
import path from "node:path";

process.chdir(new URL("..", import.meta.url).pathname);
const extensions = path.resolve("../extensions");
const bad = [];
const sources = (dir) => fs.readdirSync(dir, { recursive: true }).filter((x) => /\.tsx?$/.test(x)).map((x) => path.join(dir, x));
const read = (file) => fs.readFileSync(file, "utf8");
const uses = (file) => [...read(file).matchAll(/^(?:import|export)( type)?[^;]*?from "([^"]+)"/gm)].map((m) => ({ type: !!m[1], from: m[2] }));
const under = (dir, file) => !path.relative(dir, file).startsWith("..");
const all = [extensions, "core"].flatMap(sources);

// An extension imports tau, NSH, its own files, and others' contracts as "extensions/<name>". A contract imports only tau
// and other contracts, or types. The core imports no extension.
for (const file of all)
  for (const u of uses(file)) {
    const to = path.resolve(path.dirname(file), u.from);
    if (!under(extensions, file)) {
      if (!/\.test\./.test(file) && (/^extensions\//.test(u.from) || (u.from.startsWith(".") && under(extensions, to)))) bad.push(`${file}: may not import ${u.from}`);
      continue;
    }
    const mine = path.join(extensions, path.relative(extensions, file).split(path.sep)[0]);
    const near = (u.from.startsWith(".") && under(mine, to)) || /^(nsh(\/|$)|fs\/promises$|process$|zlib$)/.test(u.from);
    if (!/^(tau|extensions)(\/|$)/.test(u.from) && !(near && (path.basename(file) !== "contract.ts" || u.type))) bad.push(`${file}: may not import ${u.from}`);
  }

// A prop is read again later, when a button is pressed for example, and then there is no window.
for (const file of all) if (/\.tsx$/.test(file) && /=\{[^{}]*\b(currentWindow|S\.here)\(\)/.test(read(file))) bad.push(`${file}: reads its window in a prop. Read it before`);

// A Mac takes Files.tsx and files.ts for one module.
const names = new Map();
for (const file of all) {
  const name = file.toLowerCase().replace(/\.tsx?$/, "");
  if (names.has(name)) bad.push(`${file}: has the name of ${names.get(name)}`);
  names.set(name, file);
}

// Corners, lines, colours, grounds and shadows come from look.ts. Files that draw pictures choose their own.
const PICTURES = ["Sketch.tsx", "Icon.tsx", "appearance/Themes.tsx", "WidgetPage.tsx"];
const OWN = [/\btint[=:]/, /^\s*\["#\w{6}", "#\w{6}"\],$/, /^const (SERIES|GREY)\b/, /get knob\(\)/, /linear-gradient/, /inset 0 1px 0/, /"#ffffff"/, /earchMatch: /];
const half = (l) => {
  const [r, h] = [/[rR]adius: (?:z\()?([\d.]+)/, /(?:height|width): (?:z\()?([\d.]+)/].map((x) => Number(x.exec(l)?.[1]));
  return r === h / 2 || r === h / 4 || /width: 64, height: 64/.test(l);
};
const RULES = [
  { what: "a corner is one of RADIUS, or half the height beside it", is: /[rR]adius: (?:z\()?[\d.]+/, but: half },
  { what: "a colour is the theme's (INK, TONE, a ground of look.ts)", is: /rgba?\(|#[0-9a-fA-F]{6}\b/ },
  { what: "a line is an EDGE or a RULE", is: /border\w*Width: (?:0\.5|1)(?![\d.])(?!.*lit\(\))/ },
  { what: "a ground to press is QUIET, BUTTON, PRIMARY or DANGER", is: /shade\(/, but: (l) => /strokeStyle/.test(l) },
  { what: "a shadow is a RAISED one's", is: /boxShadow: ["`]/, but: (l) => /PANE/.test(l) },
];
for (const file of all) {
  if (!/\.tsx$/.test(file) || /\.test\./.test(file) || PICTURES.some((p) => file.endsWith(p))) continue;
  read(file).split("\n").forEach((line, i) => {
    if (/^\s*(\/\/|\*|\/\*|\{\/\*)/.test(line) || OWN.some((o) => o.test(line))) return;
    for (const r of RULES) if (r.is.test(line) && !r.but?.(line)) bad.push(`${file}:${i + 1} ${r.what}\n    ${line.trim().slice(0, 160)}`);
  });
}

// extensions.ts: those that draw on others' ground come after them.
const has = fs.readdirSync(extensions).filter((id) => fs.existsSync(`${extensions}/${id}/desktop.tsx`));
const order = [];
const put = (id) => {
  if (order.includes(id)) return;
  for (const file of fs.readdirSync(`${extensions}/${id}`).filter((f) => /\.tsx?$/.test(f))) for (const m of read(`${extensions}/${id}/${file}`).matchAll(/from "extensions\/([\w-]+)"/g)) if (m[1] !== id) put(m[1]);
  order.push(id);
};
has.forEach(put);
const name = (id) => id.replace(/-(\w)/g, (_, c) => c.toUpperCase());
const list = `// Written by scripts/check.mjs from the folders in ../extensions.
${order.map((id) => `import ${name(id)} from "../extensions/${id}/desktop";\nimport ${name(id)}About from "../extensions/${id}/extension.json";`).join("\n")}
import type { Extension } from "./core/extensions/extension";

export const EXTENSIONS: Extension[] = [
${order.map((id) => `  { id: "${id}", ...${name(id)}About, start: ${name(id)} },`).join("\n")}
];
`;
if (read("extensions.ts") !== list) {
  fs.writeFileSync("extensions.ts", list);
  bad.push("extensions.ts did not list the extensions as they are. It does now: check again");
}

console.log(bad.join("\n") || "All is as it should be");
process.exit(bad.length ? 1 : 0);
