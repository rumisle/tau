// The workspace of each server, kept on this computer.

import { effect, signal, Storage, untracked } from "nsh";
import { Application } from "nsh/desktop";
import { server, serverRead } from "../server/server";
import { reset, workspace } from "./state";
import { isObject, stored } from "../stored";
import { blank, repair, type Workspace } from "./workspace";

const NAME = (of: string) => `workspace.${of}`;
const LAST = "workspace.last";
/** The server whose workspace this is. */
const home = signal<string | undefined>(undefined);
let written = "";
async function read(of: string): Promise<Workspace> {
  const kept = await stored<Workspace>(NAME(of), isObject);
  try {
    return kept ? repair(kept) : blank();
  } catch {
    return blank();
  }
}
function write() {
  const of = untracked(home);
  const now = JSON.stringify(untracked(workspace));
  if (!of || now === written) return;
  written = now;
  return Storage.setItem(NAME(of), now);
}
async function take(of: string | undefined) {
  if (untracked(home) === of) return;
  void write();
  home.set(undefined);
  const to = of ? await read(of) : blank();
  written = "";
  reset(to);
  home.set(of);
  void Storage.setItem(LAST, of ?? "");
}

const SOON = 300;
/** Before the first window: with that of the server used last, as it may be away. */
export async function loadWorkspace() {
  const last = await Storage.getItem(LAST);
  if (last) await take(last);
  let timer: ReturnType<typeof setTimeout> | undefined;
  effect(() => {
    workspace();
    clearTimeout(timer);
    timer = setTimeout(write, SOON);
  });
  Application.on("quit", write);
  let turn: Promise<void> = Promise.resolve();
  effect(() => {
    const key = server()?.key();
    if (serverRead() && !server()) turn = turn.then(() => take(undefined));
    else if (key) turn = turn.then(() => take(key));
  });
}
