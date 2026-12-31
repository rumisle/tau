// Checks an extension's types and makes the signed package an app takes. The server runs its half as it is written.

import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import { importsOf, type Source } from "./sources.ts";
import { APP, BUILT_IN, HOST, SERVER, tools, TREE } from "./where.ts";

const app = JSON.parse(fs.readFileSync(`${APP}/nsh.json`, "utf8")) as { id: string; extensions: { api: string; roots: string[] }; resolve: { alias: Record<string, string> } };
/** An app built to try something, beside the user's own, has another ID. */
app.id = process.env.TAU_APP_ID ?? app.id;
/** Public, see root/README.md. */
const ROOT = `${HOST}/root/root.secret`;

/** What a server half imports as "tau/server". */
const API = `${SERVER}/src/extensions/api.ts`;

const run = promisify(execFile);
const nsh = async (cwd: string, ...args: string[]) => told((await tools()).nsh, cwd, args);
const tsc = async (cwd: string, ...args: string[]) => told((await tools()).tsc, cwd, ["--pretty", "false", "-p", ".", ...args]);
/** What it said, if it failed. */
const told = (command: string, cwd: string, args: string[]) =>
  run(command, args, { cwd, timeout: 60_000 }).then(
    () => undefined,
    (e: { stdout?: string; stderr?: string; message: string }) => `${e.stderr ?? ""}${e.stdout ?? ""}`.trim() || e.message,
  );
const write = (file: string, content: unknown) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, typeof content === "string" ? content : JSON.stringify(content, null, 2));
};
const sources = Object.entries(app.resolve.alias).filter(([name]) => name.startsWith("tau"));
const relative = (dir: string, to: string) => {
  const rest = path.relative(dir, to);
  return rest.startsWith(".") ? rest : `./${rest}`;
};

/** Where the source of the version in use is kept, for the contracts of the user's own. */
type Sources = (id: string) => string | undefined;

export const typesIn = (state: string) => `${state}/app/${path.basename(APP)}/.nsh/types/nsh`;

export class Builder {
  private readonly state: string;
  private readonly keys: string;
  constructor(state: string) {
    this.state = state;
    this.keys = `${state}/keys`;
  }

  /** At run time, `tau` and its parts are the app's own modules. Their names come from the bundler. */
  async prepare() {
    const like = this.coreAlone();
    for (const [name, file] of sources) {
      const out = `${this.state}/names/${name.replace("/", "-")}`;
      fs.mkdirSync(out, { recursive: true });
      const all = `${name.replace("/", "-")}.ts`;
      write(`${like}/${all}`, `export * from ${JSON.stringify(relative(like, path.resolve(like, file)))};\n`);
      const failed = await nsh(like, "build", all, "-o", out);
      if (failed) throw new Error(`${name} does not build:\n${failed}`);
      const names = [...(/export \{([^}]*)\};?\s*$/.exec(fs.readFileSync(`${out}/bundle.js`, "utf8"))?.[1] ?? "").matchAll(/(\w+)\s*(?:,|$)/g)].map((m) => m[1]);
      if (!names.length) throw new Error(`${name} exports nothing`);
      write(this.shim(name), `const m = globalThis.tau[${JSON.stringify(name)}];\n${names.map((n) => `export const ${n} = m.${n};`).join("\n")}\n`);
    }
    // For whoever writes one, to read (README.md).
    const untyped = await nsh(like, "types", "tau.ts");
    if (untyped) throw new Error(untyped);
    fs.mkdirSync(this.keys, { recursive: true, mode: 0o700 });
    const made = fs.existsSync(`${this.keys}/key.secret`) ? undefined : await nsh(this.keys, "keygen", "key");
    // Each time, as a certificate is good for a year.
    const failed = made ?? (await nsh(this.keys, "certify", "--root", ROOT, "--key", "key.pub", "--apps", `${app.id}.*`, "-o", "key.cert"));
    if (failed) throw new Error(`There is no key to sign with:\n${failed}`);
  }
  /** The app's core in a folder like the app's, but without its Rust, which there need not be a compiler for. */
  private coreAlone() {
    const at = `${this.state}/app`;
    const like = `${at}/${path.basename(APP)}`;
    fs.rmSync(at, { recursive: true, force: true });
    fs.mkdirSync(like, { recursive: true });
    for (const part of ["base", "core", "assets", "theme.json"]) fs.cpSync(`${APP}/${part}`, `${like}/${part}`, { recursive: true });
    for (const beside of ["client", "extensions"]) fs.symlinkSync(`${TREE}/${beside}`, `${at}/${beside}`);
    write(`${like}/core/native.ts`, "export const Keychain = undefined, User = undefined, Watch = undefined;\n");
    const { dependencies: _, ...rest } = app as typeof app & { dependencies?: unknown };
    write(`${like}/nsh.json`, rest);
    return like;
  }
  /** What a package is made with, besides its source. Another one means that those made before may not do any more. */
  with(): string {
    const sum = createHash("sha256");
    for (const [name] of sources) sum.update(fs.readFileSync(this.shim(name)));
    for (const file of [API, path.resolve(API, "../durable.ts"), path.resolve(API, "../chats.ts"), `${TREE}/PI_REVISION`]) sum.update(fs.readFileSync(file));
    return sum.update(JSON.stringify([app.id, app.extensions])).update(fs.readFileSync(`${this.keys}/key.pub`)).digest("hex").slice(0, 16);
  }
  private shim = (name: string) => `${this.state}/shims/${name.replace("/", "-")}.js`;

  private contracts(source: Source, own: Sources): Record<string, string> {
    const out: Record<string, string> = { [`extensions/${source.id}`]: `${own(source.id)}/contract.ts` };
    for (const id of source.uses) {
      const at = [own(id), `${BUILT_IN}/${id}`].find((d) => d && fs.existsSync(`${d}/contract.ts`));
      if (!at) throw new Error(`It uses extensions/${id}, which is not there or opens nothing`);
      out[`extensions/${id}`] = `${at}/contract.ts`;
    }
    // Those that the contracts it uses import.
    out["extensions/*"] = `${BUILT_IN}/*/contract.ts`;
    return out;
  }

  /** What is wrong with its types, if anything. */
  async check(source: Source, own: Sources): Promise<string | undefined> {
    const wrong = await Promise.all([source.files.has("desktop.tsx") && this.checkDesktop(source, own), source.files.has("server.ts") && this.checkServer(source, own)]);
    return wrong.filter(Boolean).join("\n") || undefined;
  }
  private async checkServer(source: Source, own: Sources) {
    const dir = `${this.state}/check/${source.id}-server`;
    const at = own(source.id)!;
    write(`${dir}/tsconfig.json`, {
      compilerOptions: {
        target: "es2024", lib: ["es2024"], module: "esnext", moduleResolution: "bundler", strict: true, noEmit: true, skipLibCheck: true,
        allowImportingTsExtensions: true, erasableSyntaxOnly: true, resolveJsonModule: true, types: ["node"], typeRoots: [`${SERVER}/node_modules/@types`],
        paths: Object.fromEntries(Object.entries({ "tau/server": API, "tau/durable": path.resolve(API, "../durable.ts"), tau: `${APP}/core/contract.ts`, ...this.contracts(source, own) }).map(([k, v]) => [k, [v]])),
      },
      files: [`${at}/server.ts`, path.resolve(API, "../nsh.d.ts")],
    });
    const said = await tsc(dir);
    return said && this.mine(said, at);
  }
  private async checkDesktop(source: Source, own: Sources) {
    const dir = `${this.state}/check/${source.id}`;
    const at = own(source.id)!;
    const paths = { ...Object.fromEntries(sources.map(([name, file]) => [name, path.resolve(APP, file)])), ...this.contracts(source, own) };
    write(`${dir}/nsh.json`, { name: source.id, id: "dev.tau.check", version: "1.0.0", entry: "none.ts", theme: "theme.json" });
    fs.copyFileSync(`${APP}/theme.json`, `${dir}/theme.json`);
    write(`${dir}/none.ts`, "export {};\n");
    write(`${dir}/tsconfig.json`, {
      extends: "./.nsh/tsconfig.json",
      compilerOptions: { paths: { ...Object.fromEntries(Object.entries(paths).map(([k, v]) => [k, [v]])), nsh: ["./.nsh/types/nsh/index.d.ts"], "nsh/*": ["./.nsh/types/nsh/*.d.ts"], "*": ["./.nsh/types/*.d.ts"] } },
      // Its "files" are NSH's own.
      include: ["desktop.tsx", "contract.ts"].map((f) => `${at}/${f}`),
    });
    const said = (await nsh(dir, "types", "none.ts")) ?? (await tsc(dir));
    return said && this.mine(said, at);
  }
  private mine(said: string, at: string): string | undefined {
    // An error, and the indented lines that go on about it.
    const errors = said.split(/\n(?=\S)/).filter((e) => /\.tsx?\(\d+,\d+\): error/.test(e));
    if (!errors.length) throw new Error(`The types could not be checked:\n${said}`);
    // It can do nothing about those in others' files.
    const mine = errors.filter((e) => e.includes(`${path.basename(at)}/`)).map((e) => e.replace(/^\S*?([^/\s]+\.tsx?\()/, "$1"));
    return mine.length > 10 ? [...mine.slice(0, 10), `And ${mine.length - 10} more`].join("\n") : mine.join("\n") || undefined;
  }

  async build(source: Source, own: Sources, hash: string, build: number, out: string): Promise<void> {
    const { id } = source;
    const dir = `${this.state}/build/${id}`;
    const contracts = this.contracts(source, own);
    const alias = { ...Object.fromEntries(sources.map(([name]) => [name, this.shim(name)])), ...contracts };
    write(`${dir}/nsh.json`, {
      name: id,
      id: `${app.id}.x.${id}`,
      version: "1.0.0",
      entry: "Mod.ts",
      theme: "theme.json",
      resolve: { alias: Object.fromEntries(Object.entries(alias).map(([k, v]) => [k, relative(dir, v)])) },
    });
    fs.copyFileSync(`${APP}/theme.json`, `${dir}/theme.json`);
    // An app of another version may lack some of what it imports, and says so instead of failing later.
    const needs: Record<string, string[]> = {};
    for (const { from, names } of importsOf(source.files)) if (alias[from] && from.startsWith("tau")) needs[from] = [...new Set([...(needs[from] ?? []), ...names])];
    const about = JSON.parse(String(source.files.get("extension.json"))) as object;
    write(`${dir}/Mod.ts`, `import start from ${JSON.stringify(relative(dir, `${own(id)}/desktop`))};\nexport default (tau) => tau.install({ ...${JSON.stringify(about)}, ...${JSON.stringify({ id, hash, build, needs })}, start });\n`);
    fs.mkdirSync(path.dirname(out), { recursive: true });
    const failed = await nsh(dir, "publish", "Mod.ts", "--extension", "--host", app.id, "--api", app.extensions.api, "--build", `${build}`, "--key", `${this.keys}/key.secret`, "--cert", `${this.keys}/key.cert`, "-o", out);
    if (failed) throw new Error(failed);
  }
}
