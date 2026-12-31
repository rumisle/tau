// The server that chats run on, and that the user's own extensions come from. An app has one: what it looks like is up to
// that server, and nothing of another is in it. (Another one is for another app, with a data folder of its own.)
//
// The core keeps the connection, and extensions talk over it.

import { AlertDialog } from "nsh/base";
import { batch, effect, signal, Storage, untracked } from "nsh";
import type { TauClient } from "../../client/src/connection.ts";
import { ask, type Config, find, hostOf, nameOf, readAddress, shortName } from "../base/server/address";
import { forget, hidden, hide } from "./secrets";
import { isObject, isText, stored } from "./stored";
import { Connection, type Status } from "../base/server/connection";

export interface Server {
  /** Its address. */
  id: string;
  name: () => string;
  status: () => Status;
  /** Undefined while not connected, and another one after each reconnect: an effect that reads it starts again. */
  client: () => TauClient | undefined;
  /** The start of its database's ID, as in tau links and in the IDs of chats. Known without a connection, once it was
   * there. */
  key: () => string | undefined;
  /** What it has besides the socket: files. */
  fetch: (path: string, init?: { method?: string; body?: Uint8Array }) => Promise<Response>;
}
type KeptConfig = Config & { key?: string };
interface Kept extends Server {
  config: KeptConfig;
  /** It has answered over the socket. */
  arrived: Promise<void>;
  close: () => void;
}

const kept = signal<Kept | undefined>(undefined);
/** False until it has been read from storage. */
export const serverRead = signal(false);
export const server = (): Server | undefined => kept();
const keyOf = (client: TauClient) => String(client.hello?.serverId).slice(0, 8).toLowerCase();

/** Whether code can come from there: over https, or without leaving this computer or a private network. On the way,
 * somebody else could change it. */
export function isSafe(origin: string) {
  const host = hostOf(origin);
  return origin.startsWith("https:") || /^(localhost|[\w-]+|.+\.(local|ts\.net))$/.test(host) || /^(127|10|192\.168|172\.(1[6-9]|2\d|3[01])|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7]))\.[\d.]+$/.test(host);
}
function open(config: KeptConfig): Kept {
  const link = new Connection();
  const client = signal<TauClient | undefined>(undefined);
  const machine = signal(config.machine);
  const key = signal(config.key);
  const server: Kept = {
    id: config.origin,
    config,
    arrived: link.arrived,
    name: () => config.label ?? machine() ?? nameOf(config.origin),
    status: link.status,
    client,
    key,
    fetch: (path, init) => fetch(config.origin + path, { ...init, headers: config.token ? { authorization: `Bearer ${config.token}` } : {} }),
    close: () => (link.close(), client.set(undefined)),
  };
  void link.keep(
    () => config,
    async (now) => {
      const { hostname } = now.hello as { hostname?: string };
      if (hostname) machine.set((config.machine = shortName(hostname)));
      batch(() => {
        key.set((config.key = keyOf(now)));
        client.set(now);
        link.status.set("online");
      });
      keep();
    },
    () => client.set(undefined),
  );
  return server;
}

const KEY = "server";
/** One after another, so that the last is the one kept. */
let keeping: Promise<void> = Promise.resolve();
const keep = () => void (keeping = keeping.then(write));
async function write() {
  const config = untracked(kept)?.config;
  const { token, ...rest } = config ?? {};
  const safe = config && token && (await hide(config.origin, token));
  await Storage.setItem(KEY, JSON.stringify(config ? (safe ? rest : config) : null));
}
function use(config: KeptConfig | undefined) {
  untracked(kept)?.close();
  kept.set(config && open(config));
}
/** A proxy on the way may let requests through and no socket. */
const SLOW = 15_000;

export async function loadServer() {
  const config = await stored<KeptConfig>(KEY, (x) => isObject(x) && isText(x.origin));
  use(config && !config.token ? { ...config, token: await hidden(config.origin) } : config);
  serverRead.set(true);
}
export function disconnect() {
  void forget(untracked(kept)!.config.origin);
  use(undefined);
  keep();
}

/** The popup with its name (window.tsx). */
export const SERVER_NAME = "tau.server";
export async function askToRemove() {
  const { action } = await AlertDialog.show({
    title: `Remove ${untracked(() => server()?.name())}?`,
    description: "Its chats stay on the server, and what is open here is kept for when you connect again.",
    actions: [{ label: "Cancel", role: "cancel", id: "cancel" }, { label: "Remove", role: "destructive", id: "remove" }],
  });
  if (action === "remove" && untracked(server)) disconnect();
}

/** Another name for it, or another token. Returns what is wrong with that. */
export async function change({ label, token }: { label?: string; token?: string }): Promise<string | undefined> {
  const { config } = untracked(kept)!;
  if (label !== undefined) return void (use({ ...config, label: label || undefined }), keep());
  const answer = await ask({ origin: config.origin, token });
  if (answer !== "ok") return answer === "token" ? "Incorrect token" : "Can't reach it";
  use({ ...config, token });
  keep();
}

/** Asks the server. Rejects if it can't be reached. */
export function tell<T>(method: string, params: Record<string, unknown> = {}): Promise<T> {
  const client = untracked(() => kept()?.client());
  return client ? client.request<T>(method, params) : Promise.reject(new Error("The server can't be reached"));
}

/** Runs `f` now, and again whenever the server is back: what could not be read then can be read now. As long as the
 * component is there that calls it. */
export function reading(f: () => void) {
  let begun = false;
  effect(() => {
    if (!kept()?.client() && begun) return;
    begun = true;
    untracked(f);
  });
}

export interface Tried {
  done?: true;
  /** It is a tau server, and asks for a token, or for another one. */
  asks?: { origin: string };
  words: string;
  bad?: true;
}
/** Connects to the server at what the user typed or pasted: a name, an address, or a setup link. */
export async function connect(text: string, token?: string, wanted = () => true): Promise<Tried> {
  const typed = readAddress(text);
  if (!typed) return { bad: true, words: "Invalid address" };
  const given = token ?? typed.token;
  const { answer, origin } = await find({ origins: typed.origins, ...(given ? { token: given } : {}) });
  // Name the port if one was typed: it may be what is wrong.
  const host = /:\d+(\/|$)/.test(text.trim()) ? nameOf(origin) : hostOf(origin);
  if (answer === "token") return given ? { asks: { origin }, bad: true, words: "Incorrect token" } : { asks: { origin }, words: `Enter the token for ${host}` };
  if (answer !== "ok") return { bad: true, words: answer === "other" ? `${host} isn't a tau server` : `Can't reach ${host}` };
  if (!wanted()) return { words: "" };
  const next = open({ origin, ...(given ? { token: given } : {}) });
  const came = await Promise.race([next.arrived.then(() => true), new Promise<false>((r) => setTimeout(() => r(false), SLOW))]);
  if (!came || !wanted()) return next.close(), { bad: true, words: `Couldn't open a WebSocket to ${hostOf(origin)}. Check any proxy in between.` };
  untracked(kept)?.close();
  kept.set(next);
  keep();
  return { done: true, words: "" };
}
/** Why its chats may be missing or old. */
export function trouble() {
  const s = server();
  if (s?.status() === "offline") return `Can't reach ${s.name()}. Retrying…`;
  if (s?.status() === "refused") return `${s.name()} doesn't accept the token any more`;
  return s?.status() === "connecting" ? `Connecting to ${s.name()}…` : undefined;
}
