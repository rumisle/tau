// The server's token, in the system's keychain if there is one.

import { appInfo } from "nsh";
import { Keychain } from "../native";

const SERVICE = appInfo().id ?? "dev.tau.desktop";
/** What is known to be there, by address. */
const safe = new Map<string, string>();

/** Whether it is there now: then it need not be kept elsewhere. It is read back before it counts. */
export async function hide(origin: string, token: string): Promise<boolean> {
  if (!Keychain.available()) return false;
  if (safe.get(origin) === token) return true;
  try {
    await Keychain.set(SERVICE, origin, token);
    if ((await Keychain.get(SERVICE, origin)) !== token) return false;
    safe.set(origin, token);
    return true;
  } catch {
    return false;
  }
}
export async function hidden(origin: string): Promise<string | undefined> {
  if (!Keychain.available()) return undefined;
  const token = await Keychain.get(SERVICE, origin).catch(() => null);
  if (token) safe.set(origin, token);
  return token ?? undefined;
}
export async function forget(origin: string) {
  safe.delete(origin);
  if (Keychain.available()) await Keychain.remove(SERVICE, origin).catch(() => {});
}
