// Someone outside the app to notice that it hangs (assets/watch.sh). Only while something new runs in it: asking all the time
// would keep the computer awake for nothing.

import { readFile, unlink } from "fs/promises";
import { Watch } from "../native";
import process, { type ChildProcess, spawn } from "process";

/** What the app was starting when it hung. In the app's data folder, where the watcher runs. */
const FILE = "hung.json";
/** Windows has no shell for a script: there a thread of the app's own (native/) does what the script does elsewhere. */
const THREAD = Watch.available();
const CAN = THREAD || process.platform === "macos" || process.platform === "linux";
const BEAT = 1000;
let beats: ReturnType<typeof setInterval> | undefined;

let watcher: ChildProcess | undefined;
let rest: ReturnType<typeof setTimeout> | undefined;

/** For `ms` from now. `about` is what is being started, as JSON for the next launch. */
export function watch(about: readonly unknown[], ms: number) {
  if (!CAN) return;
  if (THREAD) {
    Watch.start(`${process.dataDir}/${FILE}`, JSON.stringify(about));
    beats ??= setInterval(Watch.beat, BEAT);
    clearTimeout(rest);
    rest = setTimeout(() => {
      clearInterval(beats);
      beats = undefined;
      Watch.stop();
    }, ms);
    return;
  }
  try {
    if (!watcher) {
      const mine = spawn("asset:/assets/watch.sh", [FILE], { stdin: "pipe", lines: true });
      watcher = mine;
      mine.on("stdout", () => watcher === mine && mine.write("!\n"));
      mine.on("exit", () => watcher === mine && (watcher = undefined));
    }
    watcher.write(`${JSON.stringify(about)}\n`);
  } catch (e) {
    // The app does without, as in tests.
    watcher = undefined;
    if ((e as { code?: string }).code !== "ENOENT") console.warn("Nobody watches the app:", e);
    return;
  }
  clearTimeout(rest);
  rest = setTimeout(() => {
    watcher?.end();
    watcher = undefined;
  }, ms);
}

/** What the last run was starting when it hung, if it did. Tells once. */
export async function hungWhile<T>(): Promise<T[] | undefined> {
  if (!CAN || !process.dataDir) return undefined;
  const file = `${process.dataDir}/${FILE}`;
  try {
    const about: unknown = JSON.parse(await readFile(file, "utf8"));
    await unlink(file);
    return Array.isArray(about) ? (about as T[]) : undefined;
  } catch {
    return undefined;
  }
}
