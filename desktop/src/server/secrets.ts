// Server tokens, in the system's keychain if there is one.

import { Storage } from "nsh";
import { Keychain } from "keychain";
import { LAB } from "../mode";
import type { Config } from "./address";

/** The demo is signed anew with each build, and macOS would ask before letting it read the app's secrets, so it keeps
 * its own servers. */
const KEY = LAB ? "lab.servers.v1" : "servers.v1";
const SERVICE = "dev.tau.desktop";

const safe = new Map<string, string>();

export async function keepServers(all: readonly Config[]) {
  if (!LAB && Keychain.available()) {
    for (const { origin, token } of all) if (token && safe.get(origin) !== token) await hide(origin, token);
    const there = new Set(all.map((c) => c.origin));
    for (const origin of [...safe.keys()].filter((o) => !there.has(o))) {
      safe.delete(origin);
      await Keychain.remove(SERVICE, origin).catch(() => {});
    }
  }
  const plain = all.map(({ token, ...rest }) => (token && safe.get(rest.origin) !== token ? { ...rest, token } : rest));
  await Storage.setItem(KEY, JSON.stringify(plain));
}

/** Reads it back before removing it from the app's storage. */
async function hide(origin: string, token: string) {
  try {
    await Keychain.set(SERVICE, origin, token);
    if ((await Keychain.get(SERVICE, origin)) === token) safe.set(origin, token);
  } catch {
  }
}

export async function keptServers(): Promise<Config[]> {
  const kept = await Storage.getItem(KEY);
  const all = kept ? (JSON.parse(kept) as Config[]) : [];
  if (LAB || !Keychain.available()) return all;
  const whole = await Promise.all(
    all.map(async (c) => {
      if (c.token) return c;
      const token = await Keychain.get(SERVICE, c.origin).catch(() => null);
      if (!token) return c;
      safe.set(c.origin, token);
      return { ...c, token };
    }),
  );
  if (all.some((c) => c.token)) await keepServers(whole);
  return whole;
}
