// Writes extensions.ts: the extensions that come with tau, by their folders. `node list.mjs` after adding one.
import fs from "node:fs";
const at = new URL("../extensions/", import.meta.url);
const has = fs.readdirSync(at).filter((d) => fs.existsSync(new URL(`${d}/desktop.tsx`, at)));
// Those that draw on others' ground come after them.
const uses = (d) => fs.readdirSync(new URL(`${d}/`, at)).filter((f) => /\.tsx?$/.test(f)).flatMap((f) => [...fs.readFileSync(new URL(`${d}/${f}`, at), "utf8").matchAll(/from "extensions\/([\w-]+)"/g)].map((m) => m[1]));
const order = [];
const put = (d) => order.includes(d) || (uses(d).filter((u) => u !== d).forEach(put), order.push(d));
has.forEach(put);
const name = (d) => d.replace(/-(\w)/g, (_, c) => c.toUpperCase());
fs.writeFileSync(new URL("extensions.ts", import.meta.url), `// Written by list.mjs from the folders in ../extensions.\n${order.map((d) => `import ${name(d)} from "../extensions/${d}/desktop";\nimport ${name(d)}About from "../extensions/${d}/extension.json";`).join("\n")}\nimport type { Extension } from "./core/extension";\n\nexport const EXTENSIONS: Extension[] = [\n${order.map((d) => `  { id: "${d}", ...${name(d)}About, start: ${name(d)} },`).join("\n")}\n];\n`);
