// Who may import what. An extension: tau, NSH, its own files, and others' contracts as "extensions/<name>". A contract:
// only tau and other contracts, or types. The core: no extension.
import fs from "node:fs";
import path from "node:path";
const bad = [];
const each = (dir, f) => fs.readdirSync(dir, { recursive: true }).filter((x) => /\.tsx?$/.test(x)).forEach((x) => f(path.join(dir, x), [...fs.readFileSync(path.join(dir, x), "utf8").matchAll(/^(?:import|export)( type)?[^;]*?from "([^"]+)"/gm)].map((m) => ({ type: !!m[1], from: m[2] }))));
process.chdir(new URL(".", import.meta.url).pathname);
const at = path.resolve("../extensions");
each(at, (file, uses) => {
  const [mine] = path.relative(at, file).split(path.sep);
  const contract = path.basename(file) === "contract.ts";
  for (const u of uses) {
    const own = u.from.startsWith(".") && path.relative(path.join(at, mine), path.resolve(path.dirname(file), u.from)).split(path.sep)[0] !== "..";
    const ok = /^(tau|extensions)(\/|$)/.test(u.from) || ((own || /^(nsh(\/|$)|fs\/promises$|process$|zlib$)/.test(u.from)) && (!contract || u.type));
    if (!ok) bad.push(`${path.relative("..", file)}: may not import ${u.from}`);
  }
});
// A prop is read again later, when a button is pressed for example, and then there is no window.
for (const dir of [at, "core", "base"]) for (const x of fs.readdirSync(dir, { recursive: true }).filter((x) => /\.tsx$/.test(x)))
  if (/=\{[^{}]*\b(currentWindow|S\.here)\(\)/.test(fs.readFileSync(path.join(dir, x), "utf8"))) bad.push(`${dir}/${x}: reads its window in a prop. Read it before`);
// A Mac takes Files.tsx and files.ts for one module.
const names = new Map();
for (const dir of [at, "core"]) for (const x of fs.readdirSync(dir, { recursive: true }).filter((x) => /\.tsx?$/.test(x))) {
  const name = path.join(dir, x).toLowerCase().replace(/\.tsx?$/, "");
  if (names.has(name)) bad.push(`${dir}/${x}: has the name of ${names.get(name)}`);
  names.set(name, x);
}
each("core", (file, uses) => uses.filter((u) => u.from.includes("extensions/") && !u.from.startsWith("nsh/")).forEach((u) => bad.push(`${file}: may not import ${u.from}`)));
console.log(bad.join("\n") || "Every import is allowed");
process.exit(bad.length ? 1 : 0);
