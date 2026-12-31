// What the app keeps on this computer, as JSON.

import { Storage } from "nsh";
import { moved } from "./move";

/** Undefined if there is nothing, or something else than it should be: a file cut short, or written by hand, must not
 * keep the app from starting. That is put aside, as it may be what the user wrote. */
export async function stored<T>(key: string, is: (x: unknown) => boolean): Promise<T | undefined> {
  await moved;
  const kept = await Storage.getItem(key).catch(() => null);
  if (!kept) return undefined;
  try {
    const x: unknown = JSON.parse(kept);
    if (x === null) return undefined;
    if (is(x)) return x as T;
  } catch {}
  console.warn(`${key} could not be read`);
  await Storage.setItem(`${key}.unread`, kept).catch(() => {});
  return undefined;
}
export const isObject = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);
export const isList = (of: (x: unknown) => boolean) => (x: unknown) => Array.isArray(x) && x.every(of);
export const isText = (x: unknown): x is string => typeof x === "string";
