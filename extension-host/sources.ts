// Reads the user's folder. An extension is read whole and once, so that what is checked, built and named by its hash is
// the same, whatever is saved meanwhile.

import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

export interface Source {
  id: string;
  files: Map<string, Buffer>;
  /** The extensions whose contracts it imports. */
  uses: string[];
}

const NAME = /^[a-z][a-z0-9]*(-[a-z0-9]+)*$/;
const MOST = 8 << 20;
const code = (file: string) => /\.tsx?$/.test(file);

/** The folders there are. Hidden ones are not extensions. */
export const folders = (dir: string) =>
  fs
    .readdirSync(dir, { withFileTypes: true })
    .filter((d) => !d.name.startsWith(".") && d.name !== "node_modules" && fs.statSync(path.join(dir, d.name), { throwIfNoEntry: false })?.isDirectory())
    .map((d) => d.name)
    .sort();

/** The extension in the folder `at`. Throws with what is wrong with it, for whoever wrote it. */
export function readSource(at: string, id: string): Source {
  if (!NAME.test(id)) throw new Error("A folder's name is small letters, digits and single dashes");
  const files = new Map<string, Buffer>();
  let size = 0;
  const walk = (sub: string) => {
    for (const d of fs.readdirSync(path.join(at, sub), { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) {
      const file = path.posix.join(sub, d.name);
      if (d.name.startsWith(".") || d.name === "node_modules" || /\.test\.tsx?$/.test(d.name)) continue;
      if (d.isDirectory()) walk(file);
      else if (!d.isFile()) throw new Error(`${file} is a link. Only files of its own can be sent`);
      else {
        const bytes = fs.readFileSync(path.join(at, file));
        if ((size += bytes.length) > MOST) throw new Error(`It is larger than ${MOST >> 20} MB`);
        files.set(file, bytes);
      }
    }
  };
  walk("");
  if (!files.has("extension.json")) throw new Error("There is no extension.json");
  if (!files.has("desktop.tsx") && !files.has("server.ts")) throw new Error("There is no desktop.tsx and no server.ts");
  let about: { title?: unknown; about?: unknown };
  try {
    about = JSON.parse(String(files.get("extension.json")));
  } catch (e) {
    throw new Error(`extension.json is not JSON: ${(e as Error).message}`);
  }
  if (typeof about?.title !== "string" || typeof about.about !== "string") throw new Error('extension.json needs a "title" and an "about"');
  return { id, files, uses: [...new Set(importsOf(files).flatMap(({ from }) => /^extensions\/([\w-]+)$/.exec(from)?.[1] ?? []))].filter((u) => u !== id) };
}

/** What the extension in `at` opens to others: its contract, and the files of its own that this imports. */
export function contractOf(at: string): string | undefined {
  const texts = new Map<string, string>();
  const add = (file: string) => {
    const found = ["", ".ts", ".tsx"].map((end) => file + end).find((f) => fs.statSync(f, { throwIfNoEntry: false })?.isFile());
    if (!found || texts.has(found)) return;
    const bytes = fs.readFileSync(found);
    texts.set(found, String(bytes));
    for (const { from } of importsOf(new Map([[found, bytes]]))) if (from.startsWith(".")) add(path.resolve(path.dirname(found), from));
  };
  add(path.join(at, "contract.ts"));
  return texts.size ? [...texts.values()].join("\0") : undefined;
}

/** `contract`: the text of the contract of each extension it uses, so that one built on another that changes is
 * checked and built again. */
export function hashOf(source: Source, contract: (id: string) => string | undefined): string {
  const sum = createHash("sha256");
  for (const [file, bytes] of source.files) sum.update(`${file}\0${bytes.length}\0`).update(bytes);
  for (const id of [...source.uses].sort()) sum.update(`\0${id}\0${contract(id) ?? ""}`);
  return sum.digest("hex").slice(0, 16);
}

/** Those others build on come first. */
export function inOrder(sources: Source[]): Source[] {
  const out: Source[] = [];
  const seen = new Set<Source>();
  const visit = (s: Source) => {
    if (seen.has(s)) return;
    seen.add(s);
    for (const id of s.uses) for (const other of sources) if (other.id === id) visit(other);
    out.push(s);
  };
  sources.forEach(visit);
  return out;
}

export function write(source: Source, to: string) {
  fs.rmSync(to, { recursive: true, force: true });
  for (const [file, bytes] of source.files) {
    fs.mkdirSync(path.dirname(path.join(to, file)), { recursive: true });
    fs.writeFileSync(path.join(to, file), bytes);
  }
}

/** The values, not the types, that its files import, by module. A namespace import gives no names. */
export function importsOf(files: Map<string, Buffer>): { from: string; names: string[] }[] {
  return [...files].filter(([file]) => code(file)).flatMap(([, bytes]) =>
    [...String(bytes).matchAll(/^\s*(?:import|export)\s+(type\s+)?(?:\{([^}]*)\}|\*(?:\s+as\s+\w+)?|\w+)?\s*(?:from\s*)?["']([^"']+)["']/gm)].map(([, type, names, from]) => ({
      from: from!,
      names: type || !names ? [] : names.split(",").map((n) => n.trim()).filter((n) => n && !n.startsWith("type ")).map((n) => n.split(/\s+as\s+/)[0]!),
    })),
  );
}
