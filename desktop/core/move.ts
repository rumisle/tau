// What the app before this one kept, which had several servers and named chats by their addresses, made into what this
// one keeps. Once, at the first start. Nothing of the old is taken away, so that going back to it loses nothing.

import { Storage } from "nsh";
import { readFile } from "fs/promises";
import process from "process";

type Json = Record<string, any>;
interface Old {
  origin: string;
  token?: string;
  label?: string;
  machine?: string;
}

const nameOf = (origin: string) => origin.replace(/^https?:\/\//, "");
const parsed = async (key: string) => {
  try {
    return JSON.parse((await Storage.getItem(key)) ?? "null");
  } catch {
    return null;
  }
};
const keep = (key: string, value: unknown) => Storage.setItem(key, JSON.stringify(value));

/** How links and pages name a server: the start of its database's ID. */
async function keyOf(name: string): Promise<string | undefined> {
  try {
    const { serverId } = JSON.parse(await readFile(`${process.dataDir}/kept/${name.replace(/[/\0]/g, "_")}/list.json`, "utf8"));
    return typeof serverId === "string" ? serverId.slice(0, 8).toLowerCase() : undefined;
  } catch {
    return undefined;
  }
}

/** A page for each view, and only the sessions of one server. */
export function workspaceFor(old: Json, name: string, key: string) {
  const chat = chatOn(name, key);
  const page = (id: string) => {
    const v = old.views?.[id];
    if (v?.kind === "new") return { kind: "new", key: id };
    const to = chat(id);
    return to && { kind: "chat", key: to, ...(v?.title ? { title: v.title } : {}) };
  };
  const sessions = (old.sessions ?? []).filter((s: Json) => s.host === name).map(({ id, name, active, tabs }: Json) => ({
    id, name, active,
    tabs: (tabs ?? []).map(({ views, raised: _, unread: __, ...tab }: Json) => ({ ...tab, pages: Object.fromEntries(Object.entries(views ?? {}).flatMap(([pane, v]) => (page(v as string) ? [[pane, page(v as string)]] : []))) })),
  }));
  const windows = (old.windows ?? []).filter((w: Json) => sessions.some((s: Json) => s.id === w.session));
  // The app opens this one itself.
  if (windows.length && !windows.some((w: Json) => w.id === "main")) windows[0] = { ...windows[0], id: "main" };
  return { sessions, windows, next: old.next };
}
/** "tau:home:7878:42" is "7fa1b2c3/42", and one that waited for its server keeps its name too. */
const chatOn = (name: string, key: string) => (view: string) => {
  const rest = view.startsWith(`tau:${name}:`) ? view.slice(name.length + 5) : "";
  return /^(\d+|new-.+)$/.test(rest) ? `${key}/${rest}` : undefined;
};

export async function takeOver(keyFor = keyOf) {
  if ((await Storage.getItem("server")) !== null) return;
  const all = ((await parsed("servers.v1")) as Old[] | null)?.filter((s) => typeof s?.origin === "string");
  if (!all?.length) return;
  const old: Json = (await parsed("workspace.v3")) ?? {};
  const front = old.windows?.find((w: Json) => w.id === "main") ?? old.windows?.[0];
  const used = old.sessions?.find((s: Json) => s.id === front?.session)?.host;
  const it = all.find((s) => nameOf(s.origin) === used) ?? all[0];
  const name = nameOf(it.origin);
  const key = await keyFor(name);
  if (key) {
    const chat = chatOn(name, key);
    // A draft in a new tab goes by the server too.
    const view = (v: string) => chat(v) ?? (old.views?.[v]?.kind === "new" ? `${key}/${v}` : v);
    await keep(`workspace.${key}`, workspaceFor(old, name, key));
    await Storage.setItem("workspace.last", key);
    const drafts = await parsed("drafts.v1");
    if (drafts) await keep("drafts", Object.fromEntries(Object.entries(drafts).map(([v, d]) => [view(v), d])));
    const reading = await parsed("reading.v1");
    if (reading) await keep("reading", reading.map(([v, place]: [string, unknown]) => [view(v), place]));
    const outbox = await parsed(`outbox.v1:${name}`);
    if (outbox) await keep(`outbox.${key}`, outbox);
  }
  if (old.style === "sidebar") await keep("tabs.look", { side: true, shown: old.sidebar !== false });
  const shortcuts = await parsed("keys.v1");
  if (shortcuts) await keep("shortcuts", Object.entries(shortcuts).map(([title, keys]) => [`=${title}`, keys]));
  const others = all.filter((s) => s !== it);
  if (others.length) await keep("servers.others", others);
  // Last, as it says that all of this is done.
  await keep("server", { ...it, ...(key ? { key } : {}) });
}
/** What reads from storage waits for it. */
export const moved: Promise<void> = takeOver().catch((e) => console.error("What the app had before could not be taken over:", e));
