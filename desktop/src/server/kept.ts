// Copies of the chat list and of recent chats, so that both show at once on the next start. If one is lost, it is read
// from the server again.

import { mkdir, readdir, readFile, unlink, writeFile } from "fs/promises";
import process from "process";

const dirOf = (server: string) => `${process.dataDir}/kept/${server.replace(/[/\0]/g, "_")}`;
const MOST = 8 * 1024 * 1024;

export async function readKept<T>(server: string, name: string): Promise<T | undefined> {
  try {
    return JSON.parse(await readFile(`${dirOf(server)}/${name}.json`, "utf8")) as T;
  } catch {
    return undefined;
  }
}

const written = new WeakMap<object, string>();
const SLICE = 4;
async function listOf(items: readonly object[]): Promise<string> {
  const out: string[] = [];
  let since = Date.now();
  for (const item of items) {
    let text = written.get(item);
    if (text === undefined) written.set(item, (text = JSON.stringify(item)));
    out.push(text);
    if (Date.now() - since < SLICE) continue;
    await new Promise((r) => setTimeout(r, 0));
    since = Date.now();
  }
  return `[${out.join(",")}]`;
}

/** Writes a value and a long list in it, `items` under `key`, a little at a time so that no frame is dropped. */
export async function keepFor(server: string, name: string, value: object, key: string, items: readonly object[]) {
  const text = `{${JSON.stringify(key)}:${await listOf(items)},${JSON.stringify(value).slice(1)}`;
  if (text.length > MOST / 3) return;
  try {
    await mkdir(dirOf(server), { recursive: true });
    await writeFile(`${dirOf(server)}/${name}.json`, text);
  } catch {
  }
}

export async function dropKept(server: string) {
  for (const file of await readdir(dirOf(server)).catch(() => [])) await unlink(`${dirOf(server)}/${file}`).catch(() => {});
}

const waiting = new Set<string>();
/** Runs `f` after `ms`, once, however often it is asked for. */
export function later(key: string, ms: number, f: () => unknown) {
  if (waiting.has(key)) return;
  waiting.add(key);
  setTimeout(() => {
    waiting.delete(key);
    f();
  }, ms);
}
