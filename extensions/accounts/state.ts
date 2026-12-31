// The accounts the server has with model providers. It tells of them from the first time they are asked for.

import { effect, signal, untracked } from "nsh";
import { server } from "tau";
import { lookForModels } from "tau/models";
import type { AccountsState } from "./logins";

export const accounts = signal<AccountsState | undefined>(undefined);
const wanted = signal(false);
export const follow = () => wanted.set(true);

const ids = (s?: AccountsState) => s?.accounts.map((a) => a.id).join();
/** Called once, while the extension starts. */
export function followAccounts() {
  effect(() => {
    const client = wanted() ? server()?.client() : undefined;
    if (!client) return;
    client.request<AccountsState>("accounts.subscribe", {}).then((state) => accounts.set(state), () => {});
    return client.on((push) => {
      if (push.event !== "accounts") return;
      const state = push.state as unknown as AccountsState;
      const other = ids(state) !== ids(untracked(accounts));
      accounts.set(state);
      if (other) void lookForModels();
    });
  });
}
