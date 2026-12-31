// The server halves of extensions: the values they provide, and what they answer.

import { effect, type Signal, signal, untracked } from "nsh";
import type { TauClient } from "../../../client/src/connection.ts";
import type { Method } from "../contract";
import { server } from "../server/server";

/** Those that were read, whether or not anybody provides them. */
const values = new Map<string, Signal<unknown>>();
let home: TauClient | undefined;
const watch = (value: string) => void home?.request("extensions.watch", { value }).catch((e) => console.warn(`${value}:`, e));

/** What the server says the value is. The server tells of its changes from the first time it is read. */
export function provided(value: string): unknown {
  let now = values.get(value);
  if (!now) {
    values.set(value, (now = signal<unknown>(undefined)));
    watch(value);
  }
  return now();
}

/** Asks the server half. Rejects with what it threw, or if it can't be reached. */
export async function call<A, R>({ method }: Method<A, R>, ...[args]: A extends void ? [] : [NoInfer<A>]): Promise<R> {
  const client = untracked(() => server()?.client());
  if (!client) throw new Error("The server can't be reached");
  return (await client.request<{ result: R }>("extensions.call", { method, args })).result;
}

/** While it is away, what it said last stays. */
export const followValues = () =>
  effect(() => {
    const client = server()?.client();
    if (!server()) for (const now of values.values()) now.set(undefined);
    if (!client?.hello?.extensions) return;
    const stop = client.on((push) => {
      const { event, value, now } = push as unknown as { event: string; value: string; now?: unknown };
      if (event === "extensions.value") values.get(value)?.set(now);
    });
    home = client;
    for (const value of values.keys()) watch(value);
    return () => (stop(), (home = undefined));
  });
