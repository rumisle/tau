// The extensions that come from the server: signed packages, taken while the app runs and kept for the next launch
// (`nsh/extensions`). The server says which there are to be. The app tells it how each new version went.

import { appInfo, effect, signal, Storage, untracked } from "nsh";
import { Application } from "nsh/desktop";
import { Extensions } from "nsh/extensions";
import { RequestError, type TauClient } from "../../../client/src/connection.ts";
import { TRIAL, type Extension, extensions, failureOf, isOn, onFailure, onServer, onTurn, replace, setOff, turnedOff, undone, uninstall } from "./extension";
import { isSafe, server, serverRead } from "../server/server";
import { shared } from "./shared";
import { hungWhile, watch } from "./watch";
import { say } from "../ui/notice";
import { MAC, WINDOWS } from "../system";
import { openSettings } from "../settings/places";
import { isList, isObject, stored } from "../stored";

interface Version {
  id: string;
  /** What it is made from. The same source is the same version. */
  hash: string;
  /** NSH takes only a higher number than the last, so an older version comes back with a new one. */
  build: number;
}
interface Offer {
  /** Those without a `build` run only on the server. */
  extensions: (Version | { id: string; hash: string; build?: undefined; about: { title: string; about: string } })[];
  /** Why the newest version of one is not used, by extension. */
  undone: Record<string, string>;
  /** Why the server half of one does not work. */
  failed?: Record<string, string>;
  /** Those that are off. Undefined if none was ever turned, or the server does not keep it. */
  off?: string[];
  /** The user's own versions that are off, while the one that comes with the app runs in their place. */
  aside?: { id: string; title: string; about: string }[];
  /** Those that nothing was before. */
  first?: string[];
}
export const aside = signal<{ id: string; title: string; about: string }[]>([]);
export const first = signal<string[]>([]);
/** How a version went. `off`: it is here, and does not run, because of `why`. `refused`: this version of the app can't
 * take it, which says nothing against it. */
type Went = { state: "running" } | { state: "off" | "failed" | "refused"; why: string };

/** What a package is called: `dev.tau.desktop.x.green-bubbles`. */
const PREFIX = `${appInfo().id}.x.`;
/** What the packages on this computer hold, which is what the next launch starts with. */
const kept = new Map<string, Version>();

// --- What an extension that never returns leaves behind
// It stops the whole app. The watcher ends it and starts it again, and tells the next launch what was being started. That
// is written down here too, for where there is no watcher, or the user was faster.

const STARTING = "extensions.starting";
const HANGS = "extensions.hang";
/** After this long it has started. */
const STARTS = 3000;
/** The window has to be there to say it. */
const HEARD = 1500;
let mark = 0;
async function starting(these: Version[], ms = STARTS * 10) {
  const mine = ++mark;
  if (these.length) watch(these, ms);
  await Storage.setItem(STARTING, JSON.stringify(these));
  setTimeout(() => mine === mark && void Storage.setItem(STARTING, "[]"), STARTS);
}
/** Versions that were not got through. They are not started again, whatever the server says. */
let hangs: Version[] = [];
const isHung = (x: Version) => hangs.some((y) => y.id === x.id && y.hash === x.hash);
/** Several were being started, and one of them hung: nobody knows which, so none was started now. */
export const held = signal(false);

// --- Telling the server

/** Something the user had is not there any more, and nobody else says so. */
const tell = (words: string) => void say(words, 20_000, { label: "Show", run: () => openSettings("extensions") });
const titleOf = (id: string) => untracked(extensions).find((x) => x.id === id)?.title ?? id;

const ON = MAC ? "macOS" : WINDOWS ? "Windows" : "Linux";
const reports: (Version & Went & { on: string })[] = [];
let home: TauClient | undefined;
let sending = false;
function report(x: Version, went: Went) {
  reports.push({ id: x.id, hash: x.hash, build: x.build, ...went, on: ON });
  void send();
}
/** One that did not arrive waits for the next connection. */
async function send() {
  if (sending) return;
  sending = true;
  while (home && reports.length)
    try {
      await home.request("extensions.report", { ...reports[0] });
      reports.shift();
    } catch (e) {
      // What the server does not take would hold up the others.
      if (!(e instanceof RequestError)) break;
      reports.shift();
    }
  sending = false;
}

// --- On and off

/** What the server does not know yet. */
const turns = new Map<string, boolean>();
let turning = false;
async function sendTurns() {
  if (turning) return;
  turning = true;
  for (const [id, on] of turns)
    try {
      if (!home) break;
      await home.request("extensions.turn", { id, on });
      if (turns.get(id) === on) turns.delete(id);
    } catch (e) {
      if (!(e instanceof RequestError)) break;
      turns.delete(id);
    }
  turning = false;
}
function takeOff(off: string[] | undefined) {
  if (off) setOff([...off.filter((id) => turns.get(id) !== true), ...[...turns].filter(([id, on]) => !on && !off.includes(id)).map(([id]) => id)]);
  else for (const id of untracked(turnedOff)) turns.set(id, false);
  void sendTurns();
}

// --- Taking them

/** Those that run only on the server: here they have a line in the settings. */
const elsewhere = new Map<string, string>();

/** What a package calls with itself. It resolves once the extension runs: NSH goes back to the package before if it
 * does not. */
interface Packaged extends Extension, Version {
  hash: string;
  /** What it imports from the app, by module. */
  needs: Record<string, string[]>;
}
const api = {
  async install({ needs, build, ...x }: Packaged) {
    const it = { id: x.id, hash: x.hash, build };
    // While the app runs, each has been written down before its package was opened.
    if (launching) await starting([it]);
    for (const [module, names] of Object.entries(needs))
      for (const name of names) if (!(name in ((shared as Record<string, object>)[module] ?? {}))) throw new Error(`This version of the app has no ${name} in "${module}"`);
    opened.add(x.hash);
    const was = kept.get(x.id);
    kept.set(x.id, it);
    try {
      await replace(x);
    } catch (e) {
      if (was) kept.set(x.id, was);
      else kept.delete(x.id);
      if (launching) report(it, { state: "failed", why: String(e instanceof Error ? e.message : e) });
      throw e;
    }
  },
};
let launching = true;
/** The versions whose packages were good for this app. When one does not start, NSH calls the one before it again. */
const opened = new Set<string>();

/** Before the first window is filled, so that nothing in it changes at once. */
export async function startDelivered() {
  Object.assign(globalThis, { tau: shared });
  onFailure((x, why, back) => {
    const it = kept.get(x.id);
    if (it && it.hash === x.hash) report(it, { state: "failed", why });
    if (!launching && it) tell(back ? `${x.title} had an error, so its last change was taken back` : `${x.title} had an error and was stopped`);
  });
  onTurn((id, on) => (turns.set(id, on), void sendTurns()));
  Application.on("quit", () => Storage.setItem(STARTING, "[]"));
  hangs = (await stored<Version[]>(HANGS, isList(isObject))) ?? [];
  const hung = await hungWhile<Version>();
  const stuck: Version[] = hung ?? (await stored<Version[]>(STARTING, isList(isObject))) ?? [];
  if (stuck.length === 1) {
    hangs.push(stuck[0]);
    await Storage.setItem(HANGS, JSON.stringify(hangs));
    for (const x of Extensions.list()) if (x.id === PREFIX + stuck[0].id && x.build === stuck[0].build) await Extensions.uninstall(x.id);
  }
  for (const x of hangs) report(x, { state: "failed", why: "tau hung while it ran this, or was stopped while it started it" });
  held.set(stuck.length > 1);
  if (stuck.length) setTimeout(() => tell(stuck.length === 1 ? `tau stopped answering while it ran ${titleOf(stuck[0].id)}, so its last change was taken back` : "tau stopped answering, so your own extensions are off for now"), HEARD);
  if (!untracked(held)) await start();
}
async function start() {
  for (const x of await Extensions.activate(api)) if (!x.ok) console.warn(`${x.id}: ${x.error}`);
  launching = false;
  // What hangs from here on does so when it is drawn, and could be any of them.
  await starting([...kept.values()]);
  effect(() => {
    const from = server();
    const client = from?.client();
    // Disconnected, or connected to one that has none for this app.
    if (serverRead() && (!from || (client && !(client.hello?.extensions && isSafe(from.id))))) take(undefined, { extensions: [], undone: {} });
    if (!client?.hello?.extensions || !isSafe(from!.id)) return;
    const stop = client.on((push) => push.event === "extensions" && take(client, push as unknown as Offer));
    home = client;
    void untracked(send);
    void client.request<Offer>("extensions.subscribe", { builds: Object.fromEntries([...kept.values()].map((x) => [x.id, x.build])) }).then((offer) => take(client, offer), () => {});
    return () => (stop(), (home = undefined));
  });
}
export function release() {
  held.set(false);
  void start();
}

/** One offer at a time, and only the newest: what came while one was taken makes those between old. */
let newest = 0;
let taking: Promise<void> = Promise.resolve();
function take(client: TauClient | undefined, offer: Offer) {
  const mine = ++newest;
  taking = taking.then(() => (mine === newest ? bring(client, offer, () => mine === newest) : undefined)).catch((e) => console.error("Extensions:", e));
}
async function bring(client: TauClient | undefined, offer: Offer, still: () => boolean) {
  undone.set(offer.undone);
  aside.set(offer.aside ?? []);
  first.set(offer.first ?? []);
  onServer.set(offer.failed ?? {});
  takeOff(offer.off);
  const left = hangs.filter((x) => offer.extensions.some((y) => y.id === x.id && y.hash === x.hash));
  if (left.length !== hangs.length) await Storage.setItem(HANGS, JSON.stringify((hangs = left)));
  for (const { id } of [...kept.values()]) {
    if (offer.extensions.some((x) => x.id === id && x.build !== undefined)) continue;
    await uninstall(id);
    kept.delete(id);
    await Extensions.uninstall(PREFIX + id);
  }
  for (const id of elsewhere.keys()) {
    if (offer.extensions.some((x) => x.id === id && x.build === undefined)) continue;
    elsewhere.delete(id);
    await uninstall(id);
  }
  for (const x of offer.extensions) {
    if (!still()) return;
    if (x.build === undefined) {
      if (elsewhere.get(x.id) === x.hash) continue;
      elsewhere.set(x.id, x.hash);
      await replace({ id: x.id, hash: x.hash, ...x.about, start: () => {} });
      continue;
    }
    if (kept.get(x.id)?.hash === x.hash || refused.get(x.id) === x.hash || isHung(x)) continue;
    // The connection went, or this version is not used any more: another offer comes.
    const data = await client!.request<{ data: string }>("extensions.get", { ...x }).then((r) => r.data, () => undefined);
    if (data === undefined) return;
    // One that is here and did not start is taken anew: NSH takes a build only once.
    if (!kept.has(x.id)) await Extensions.uninstall(PREFIX + x.id).catch(() => {});
    const went = await change(x, Uint8Array.from(atob(data), (c) => c.charCodeAt(0)));
    if (went.state === "refused") refused.set(x.id, x.hash);
    report(x, went);
  }
}

/** Until the next launch, which may be of a newer app. */
const refused = new Map<string, string>();

/** Long enough for what it adds to be drawn. */
const DRAWN = 300;
async function change(x: Version, bytes: Uint8Array): Promise<Went> {
  await starting([x], TRIAL);
  const { ok, error } = await Extensions.install(bytes).catch((error: unknown) => ({ ok: false, error }));
  if (!ok) return { state: opened.has(x.hash) ? "failed" : "refused", why: error instanceof Error ? error.message : String(error) };
  await new Promise((r) => setTimeout(r, DRAWN));
  return untracked((): Went => {
    const now = extensions().find((y) => y.id === x.id);
    if (now?.hash !== x.hash) return { state: "failed", why: undone()[x.id] ?? "Another version runs" };
    const why = failureOf(x.id);
    if (isOn(x.id)) return why ? { state: "failed", why } : { state: "running" };
    return { state: "off", why: why ?? (now.shell ? "Another layout is in use" : "It is turned off in the settings") };
  });
}
