// Where what extensions are made with is: this repository, or in a release the parts of it that are for this, in
// `tree/` beside the bundle (scripts/build-release.sh).

import fs from "node:fs";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import { fileURLToPath } from "node:url";
import { constants, createBrotliDecompress } from "node:zlib";

const beside = fileURLToPath(new URL("tree", import.meta.url));
export const TREE = fs.existsSync(beside) ? beside : fileURLToPath(new URL("..", import.meta.url)).replace(/\/$/, "");
export const APP = `${TREE}/desktop`;
export const BUILT_IN = `${TREE}/extensions`;
export const HOST = `${TREE}/extension-host`;
/** The `tau` command itself (scripts/tau). */
export const TAU = fs.existsSync(beside) ? path.resolve(beside, "../bin/tau") : `${TREE}/scripts/tau`;
export const SERVER = `${TREE}/server`;

const TOOLS = `${TREE}/vendor/nsh/${process.platform}-${process.arch}`;
const files = { nsh: "nsh", tsc: "typescript/lib/tsc" };
/** tau's own NSH and TypeScript, whatever else is installed. A release has them packed until they are first needed. */
export async function tools(): Promise<{ nsh: string; tsc: string }> {
  const at = await Promise.all(
    Object.values(files).map(async (name) => {
      const file = `${TOOLS}/${name}`;
      if (fs.existsSync(file)) return file;
      if (!fs.existsSync(`${file}.br`))
        throw new Error(fs.existsSync(beside) ? `This release of tau can't build extensions on ${process.platform}-${process.arch}` : `There is no ${path.relative(TREE, file)}: run scripts/setup-nsh.sh`);
      const part = `${file}.${process.pid}`;
      await pipeline(fs.createReadStream(`${file}.br`), createBrotliDecompress({ params: { [constants.BROTLI_DECODER_PARAM_LARGE_WINDOW]: 1 } }), fs.createWriteStream(part, { mode: 0o755 }));
      fs.renameSync(part, file);
      return file;
    }),
  );
  return { nsh: at[0]!, tsc: at[1]! };
}
