// What a release has beside its bundle so that the server can check, build and copy extensions: the app's source, its
// extensions, and the types of what a server half can use, where they are in the repository (extension-host/where.ts).
// Usage: node release-tree.ts <the release's folder> [linux-x64 …], the systems whose tools it brings (scripts/setup-nsh.sh)
import { execFileSync } from "node:child_process";
import { copyFileSync, cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readlinkSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
import { Builder } from "../extension-host/build.ts";
import { readSource } from "../extension-host/sources.ts";
import { TREE, tools } from "../extension-host/where.ts";

const [release, ...systems] = process.argv.slice(2);
if (!release) throw new Error("Usage: node release-tree.ts <the release's folder> [system …]");
const out = resolve(release, "tree");
const copy = (from: string, to: string) => {
	mkdirSync(dirname(join(out, to)), { recursive: true });
	copyFileSync(from, join(out, to));
};

const SOURCE = ["desktop/base", "desktop/core", "desktop/assets", "desktop/watch", "desktop/theme.json", "desktop/nsh.json", "client/src", "extensions", "extension-host/ext.ts", "extension-host/README.md", "extension-host/root", "extension-host/examples", "PI_REVISION"];
for (const file of execFileSync("git", ["ls-files", ...SOURCE], { cwd: TREE, encoding: "utf8" }).trim().split("\n"))
	if (!/\.(test|fixture)\.tsx?$/.test(file)) copy(`${TREE}/${file}`, file);

// Every file the compiler reads for one that uses all there is.
const work = mkdtempSync(join(tmpdir(), "tau-tree-"));
mkdirSync(`${work}/all`);
writeFileSync(`${work}/all/extension.json`, JSON.stringify({ title: "All", about: "All there is" }));
writeFileSync(`${work}/all/server.ts`, 'import * as server from "tau/server";\nimport * as durable from "tau/durable";\nimport * as tau from "tau";\nexport default server.extension(() => void [durable, tau]);\n');
const said = await new Builder(`${work}/state`).check(readSource(`${work}/all`, "all"), () => `${work}/all`);
if (said) throw new Error(said);
const tsc = (await tools()).tsc;
const read = execFileSync(tsc, ["-p", `${work}/state/check/all-server`, "--listFilesOnly"], { encoding: "utf8" }).trim().split("\n");
/** The real place of each folder that may be a link. */
const places = ["server/node_modules", "vendor/pi", ""].map((at) => [realpathSync(`${TREE}/${at}`), at] as const);
const placeOf = (file: string) => {
	const [real, at] = places.find(([real]) => file.startsWith(`${real}/`)) ?? [];
	return real === undefined ? undefined : join(at!, relative(real, file));
};
for (const file of read.map((each) => realpathSync(each))) {
	const to = placeOf(file);
	if (to === undefined || to.startsWith("vendor/nsh/")) continue;
	copy(file, to);
	for (let dir = dirname(file); placeOf(`${dir}/package.json`); dir = dirname(dir)) if (existsSync(`${dir}/package.json`)) copy(`${dir}/package.json`, placeOf(`${dir}/package.json`)!);
}
// The packages of pi are links to their folders.
for (const at of ["server/node_modules/@earendil-works", "vendor/pi/node_modules/@earendil-works"])
	for (const name of readdirSync(`${TREE}/${at}`))
		if (lstatSync(`${TREE}/${at}/${name}`).isSymbolicLink() && existsSync(join(out, at, readlinkSync(`${TREE}/${at}/${name}`)))) {
			mkdirSync(join(out, at), { recursive: true });
			symlinkSync(readlinkSync(`${TREE}/${at}/${name}`), join(out, at, name));
		}

for (const system of systems) {
	const [from, to] = [`${TREE}/vendor/nsh/${system}`, `${out}/vendor/nsh/${system}`];
	// Packed: unpacked when they are first needed (extension-host/where.ts).
	cpSync(from, to, { recursive: true, dereference: true, filter: (each) => !/\/(nsh|tsc|tsc\.sig|made)$/.test(each) });
}
