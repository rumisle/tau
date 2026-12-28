// The setup pages (src/ui/Setup.tsx). Which one shows depends on what is missing, so setup can be left and resumed at
// any time.

import { signal, Storage } from "nsh";
import * as Lab from "./lab";
import { LAB } from "./mode";
import { ask, type Config, find, hostOf, nameOf, readAddress } from "./server/address";
import { addServer, type Link, linkNamed, removeServer } from "./server/link";
import { allowed } from "./server/notify";

const ONCE = ["tabs", "notify", "keys"] as const;
type Once = (typeof ONCE)[number];
export type Page = "connect" | "model" | Once;

const KEY = "setup.v1";
/** null: not loaded yet. */
const seen = signal<Once[] | null>(null);
/** Skipped for now; asked again on the next start. */
const later = signal<string[]>([]);

export async function loadSetup() {
  const kept = await Storage.getItem(KEY);
  seen.set(kept ? (JSON.parse(kept) as Once[]) : []);
}

/** "wait": not known yet. */
export function pageOn(host: string): Page | "wait" | undefined {
  const been = seen();
  if (!been) return "wait";
  if (!host) return "connect";
  if (LAB && !Lab.setup()) return undefined;
  const link = linkNamed(host);
  if (!link) return undefined;
  if (link.runs.modelless() && !later().includes(host)) return "model";
  // The demo has no notifications, but shows the page.
  return ONCE.find((p) => !been.includes(p) && (p !== "notify" || LAB || allowed() === "default"));
}

export function pass(page: Page, host: string) {
  if (page === "model") later.set([...later(), host]);
  else if (page !== "connect") {
    seen.set([...(seen() ?? []), page]);
    if (!LAB) void Storage.setItem(KEY, JSON.stringify(seen()));
  }
}

export function again() {
  Lab.setup.set(true);
  seen.set([]);
  later.set([]);
}

/** `token`: the server wants one. */
export interface Connecting {
  words: string;
  trying?: boolean;
  bad?: boolean;
  token?: boolean;
}

export function connector(done: (link: Link) => void) {
  const state = signal<Connecting>({ words: "" });
  let origin = "";
  /** A newer attempt cancels the one before. */
  let turn = 0;
  const trying = (token = false) => state.set({ words: "Connecting…", trying: true, token });
  const wrong = (words: string, token = false) => state.set({ words, bad: true, token });

  const enter = async (config: Config) => {
    const mine = turn;
    const link = addServer(config);
    const slow = new Promise<"slow">((r) => setTimeout(() => r("slow"), 15_000));
    const came = await Promise.race([link.arrived, slow]);
    if (came !== "slow") return mine === turn ? done(link) : undefined;
    removeServer(link.name);
    if (mine === turn) wrong(`Couldn't open a WebSocket to ${hostOf(config.origin)}. Check any proxy in between.`);
  };

  return {
    state,
    async go(text: string) {
      const typed = readAddress(text);
      const mine = ++turn;
      if (!typed) return wrong("Invalid address");
      trying();
      const known = typed.token ? undefined : typed.origins.map((o) => linkNamed(nameOf(o))?.config).find((c) => c?.token);
      const { answer, origin: at } = await find(known ? { origins: [known.origin], token: known.token } : typed);
      if (mine !== turn) return;
      origin = at;
      // Name the port if one was typed: it may be what is wrong.
      const host = /:\d+(\/|$)/.test(text.trim()) ? nameOf(at) : hostOf(at);
      const given = known?.token ?? typed.token;
      if (answer === "ok") return enter({ origin: at, ...(given ? { token: given } : {}) });
      if (answer === "token") return given ? wrong("Incorrect token", true) : state.set({ token: true, words: `Enter the token for ${host}` });
      wrong(answer === "other" ? `${host} isn't a tau server` : `Can't reach ${host}`);
    },
    async give(typed: string) {
      const mine = ++turn;
      trying(true);
      const answer = await ask({ origin, token: typed });
      if (mine !== turn) return;
      if (answer === "ok") return enter({ origin, token: typed });
      wrong(answer === "token" ? "Incorrect token" : `Can't reach ${hostOf(origin)}`, true);
    },
    again() {
      if (state().token && state().bad) state.set({ token: true, words: `Enter the token for ${hostOf(origin)}` });
    },
    rest() {
      turn++;
      state.set({ words: "" });
    },
  };
}
