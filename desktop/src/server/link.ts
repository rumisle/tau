// The servers: their chat lists, the chats open here, and what the user does on them. Actions go through an outbox
// (docs/sending.md), which keeps them until the server has them.

import { batch, effect, type Signal, signal, Storage, untracked } from "nsh";
import { RequestError, type TauClient } from "../../../client/src/connection.ts";
import { DialogList } from "../../../client/src/dialogs.ts";
import { workingUnder } from "./agents";
import { Outbox, type OutboxState, type Upload, UploadError } from "../../../client/src/outbox.ts";
import type { Dialog, JsonObject } from "../../../client/src/protocol.ts";
import { type FileRef, forget, local, readBytes, sent } from "../files";
import { LAB } from "../mode";
import * as M from "../models";
import { failed, say } from "../notice";
import { allRead, atNewest } from "../reading";
import * as S from "../state";
import { live } from "../transcript";
import { type Config, nameOf, shortName } from "./address";
import { caught, Chat, type Home, lost } from "./chat";
import { Connection, type Status } from "./connection";
import { isHidden, sent as sentTurn } from "./entries";
import { User } from "native";
import { allowed, notifying, startNotifications, tell } from "./notify";
import { dropKept, keepFor, later, readKept } from "./kept";
import { Runs, type Settings } from "./runs";
import { keepServers, keptServers } from "./secrets";
import { searchChat, searchChats } from "./search";
import { plainLine } from "./words";

interface KeptList {
  serverId: string | undefined;
  version: string | undefined;
  dialogs: Dialog[];
}

/** How long a new chat waits for the server before going through the outbox. */
const PATIENCE = 400;
const OPENS = 10_000;

let made = 0;

class Link implements Home {
  /** Tells two connections to the same address apart. */
  readonly serial = ++made;
  readonly name: string;
  private readonly connection = new Connection();
  readonly status = this.connection.status;
  readonly arrived = this.connection.arrived;
  readonly runs = new Runs(this.connection);
  /** Without subagents, archived and hidden chats. */
  readonly chats = signal<Dialog[]>([]);
  readonly archived = signal<Dialog[]>([]);
  private list = new DialogList();
  /** A signal per chat, for whoever follows one. */
  private readonly followed = new Map<number, Signal<Dialog | undefined>>();
  /** The ID of the server's database. If it changes, chat IDs here mean other chats. */
  private database: string | undefined;
  private readonly open = new Map<number, Chat>();
  readonly label = signal("");
  outbox!: Outbox;
  readonly loaded: Promise<void>;

  config: Config;
  constructor(config: Config) {
    this.config = config;
    this.name = nameOf(config.origin);
    this.label.set(this.called());
    this.loaded = this.load();
    void this.loaded.then(() => this.connection.keep(() => this.config, (client) => this.greet(client), () => this.cut()));
  }

  private called = () => this.config.label ?? this.config.machine ?? this.name;
  know(names: Pick<Config, "label" | "machine">) {
    this.config = { ...this.config, ...names };
    this.label.set(this.called());
    keep(untracked(links));
  }

  private async load() {
    const was = await readKept<KeptList>(this.name, "list");
    if (was) {
      this.list = DialogList.restore(was.dialogs, was.version);
      this.database = was.serverId;
    }
    this.list.onChange((changed) => this.changed(changed));
    if (was) this.changed(was.dialogs);
    const key = `outbox.v1:${this.name}`;
    const kept = await Storage.getItem(key);
    this.outbox = new Outbox({
      state: kept ? (JSON.parse(kept) as OutboxState) : undefined,
      persist: (state) => Storage.setItem(key, JSON.stringify(state)),
      upload: (u) => this.upload(u),
      events: {
        changed: (id) => (id === undefined ? this.publishDrafts() : this.open.get(id)?.sent()),
        created: ({ requestId }, id, dialog) => {
          this.list.dialogs.set(id, dialog as unknown as Dialog);
          this.begun(requestId, id);
        },
        restored: (id, text) => this.restored(id, text),
        notice: (_, text) => say(text),
        removed: (_, keys) => keys.forEach((path) => void forget(path)),
      },
    });
    for (const [request, id] of Object.entries(this.outbox.state.created)) this.begun(request, id);
    this.publishDrafts();
  }

  // --- New chats that wait for the server, each in a view of its own
  draftView = (request: string) => `tau:${this.name}:new-${request}`;
  private publishDrafts() {
    const requests = new Set(this.outbox.state.items.flatMap((m) => (m.conversationId === undefined && m.createRequestId ? [m.createRequestId] : [])));
    for (const request of requests) live.set(this.draftView(request), { items: this.outbox.itemsOfCreate(request).map(sentTurn), queue: [], usage: { tokens: 0, cost: 0, cached: 0 } });
  }
  private begun(request: string, id: number) {
    const view = untracked(S.workspace).views[this.draftView(request)];
    if (view && !untracked(() => S.shows(view.id))) S.carry(view.id, this.view(id));
    else if (view) S.replaceView(view.id, { id: this.view(id), kind: "chat", title: view.title });
  }

  // --- The connection

  /** How links name this server. */
  key = () => (this.database ?? "").slice(0, 8).toLowerCase();
  serverId = () => this.database;
  client = () => this.connection.client;
  model = (ref: Parameters<Runs["model"]>[0]) => this.runs.model(ref);
  tell = <T>(method: string, params: Record<string, unknown> = {}) => this.connection.request<T>(method, params);
  close = () => this.connection.close();

  private async greet(client: TauClient) {
    const { serverId, hostname } = client.hello as unknown as { serverId: string; hostname?: string };
    const other = this.database !== undefined && this.database !== String(serverId);
    if (other) await this.startOver();
    this.database = String(serverId);
    client.on((push) => push.event === "submission" && this.outbox.apply(push.record as JsonObject));
    this.runs.listen(client);
    await this.list.sync(client);
    const models = await this.runs.list(client);
    batch(() => {
      this.runs.offered.set(models);
      this.runs.settle(client.hello as unknown as Settings);
      this.status.set("online");
    });
    const machine = hostname && shortName(hostname);
    if (machine && machine !== this.config.machine) this.know({ machine });
    this.outbox.connected(client, this.database);
    if (other) this.leaveChats();
    this.tellPresence();
    this.runs.again();
    for (const chat of this.open.values()) void chat.read();
  }

  private cut() {
    this.outbox.disconnected();
    for (const chat of this.open.values()) chat.cut();
  }

  private async startOver() {
    await dropKept(this.name);
    this.list.dialogs.clear();
    this.list.version = undefined;
    for (const [id, chat] of [...this.open]) {
      chat.end();
      const fresh = new Chat(this, id);
      fresh.shown = chat.shown;
      this.open.set(id, fresh);
    }
  }

  /** The server's data was replaced, so chats open here may be others there. They become new tabs, and unsent text is
   * kept. */
  private leaveChats() {
    const pages = new Map<number, string>();
    for (const view of Object.values(untracked(S.workspace).views)) {
      const chat = chatOf(view.id);
      if (chat?.link === this) pages.set(chat.id, S.turnNew(view.id, this.name));
    }
    S.forgetClosed();
    let said = pages.size > 0;
    for (const item of [...this.outbox.items]) {
      if (item.conversationId === undefined || item.state.type !== "failed" || item.state.code !== "server_changed") continue;
      restore(pages.get(item.conversationId) ?? [...pages.values()][0] ?? S.newPage(this.name), item.text);
      this.outbox.discard(item.requestId);
      said = true;
    }
    if (said) say(`${labelOf(this.name)} has other data now. The chats open here are not on it.`);
  }

  /** The user looks at the app. */
  private present = false;
  /** The user is at this computer, which notifies them, so their phone need not. */
  private here = false;
  setPresent(present: boolean, here: boolean, idle: number) {
    this.present = present;
    if (this.here === here) return;
    this.here = here;
    this.tellPresence(idle);
  }
  private tellPresence(idle = 0) {
    void this.client()?.request("client.presence", { active: this.here, computer: true, idle: Math.round(idle) }).catch(() => {});
  }

  // --- The chat list

  dialog = (conversation: number) => this.list.dialogs.get(conversation);
  watched(conversation: number) {
    let at = this.followed.get(conversation);
    if (!at) this.followed.set(conversation, (at = signal(this.dialog(conversation))));
    at();
    return this.dialog(conversation);
  }

  private under = signal(new Map<number, Dialog[]>());
  /** Its subagents that are working, and theirs. */
  helpers = (conversation: number): readonly Dialog[] => this.under().get(conversation) ?? [];

  private changed(changed: Dialog[]) {
    later(`${this.name}/list`, 5000, () => {
      const { dialogs, version } = this.list;
      return keepFor(this.name, "list", { serverId: this.database, version } satisfies Omit<KeptList, "dialogs">, "dialogs", [...dialogs.values()]);
    });
    tell(this.view, changed, untracked(this.status) === "online", (id) => this.present && !!this.open.get(id)?.shown);
    batch(() => {
      for (const [id, at] of this.followed) at.set(this.dialog(id));
      const under = workingUnder(this.list.dialogs);
      if (under.size || untracked(this.under).size) this.under.set(under);
      const own = this.list.ordered().filter((d) => !d.hidden && !d.conversation.owner);
      this.chats.set(own.filter((d) => !d.archived));
      this.archived.set(own.filter((d) => d.archived));
      S.retitle(Object.fromEntries(changed.map((d) => [this.view(d.conversation.id), titleOf(d)])));
      const ids = new Set(changed.map((d) => d.conversation.id));
      for (const chat of this.open.values()) if (chat.state === "current" && [...chat.reader.children].some((c) => ids.has(c))) chat.publish();
    });
  }

  // --- Open chats

  view = (conversation: number) => `tau:${this.name}:${conversation}`;

  /** `kept`: chats in some tab, whether visible or not. */
  show(shown: Set<number>, kept: Set<number>) {
    for (const id of shown) if (!this.open.has(id)) this.open.set(id, new Chat(this, id));
    for (const [id, chat] of [...this.open]) {
      chat.show(shown.has(id));
      if (kept.has(id)) continue;
      chat.end();
      this.open.delete(id);
      live.set(chat.view, undefined);
    }
  }

  private readonly waiting = new Set<(chat: Chat) => void>();
  came(chat: Chat) {
    for (const hear of this.waiting) hear(chat);
  }
  /** Resolves once the chat is current. */
  private ready(id: number): Promise<Chat | undefined> {
    const chat = this.open.get(id);
    if (chat?.state === "current") return Promise.resolve(chat);
    return new Promise((resolve) => {
      const hear = (chat?: Chat) => {
        if (chat && chat.id !== id) return;
        this.waiting.delete(hear);
        resolve(chat);
      };
      this.waiting.add(hear);
      setTimeout(hear, OPENS);
    });
  }

  loadOlder = async (id: number) => this.open.get(id)?.loadOlder();
  reach = async (id: number, entry: number) => !!(await (await this.ready(id))?.reach(entry));
  beforeSummary = (id: number, entry: number) => this.open.get(id)?.beforeSummary(entry);

  async search(query: string, offset: number, limit: number) {
    const client = this.client();
    return client ? searchChats(client, query, offset, limit) : { found: [], more: false };
  }
  async searchIn(id: number, query: string) {
    const client = this.client();
    if (!client) return { hits: [], terms: [] };
    const { hits, terms } = await searchChat(client, id, query);
    // The server also searches old versions of messages, which the chat does not show.
    const docs = (await this.ready(id))?.replica.docs ?? {};
    return { hits: hits.filter((h) => !isHidden(docs, h.entryId)), terms };
  }

  // --- Actions

  /** Requests about one chat run in order. */
  ask<T>(id: number, method: string, params: Record<string, unknown> = {}, repeatable = true): Promise<T> {
    return this.outbox.request<T>(method, { conversationId: id }, params, { repeatable });
  }

  async configure(id: number, model: M.Model, level: string) {
    const ref = M.keyOf(model);
    const asked = this.ask(id, "conversation.configure", { agent: { model: ref, thinkingLevel: level } }).catch(failed("Couldn't change the model"));
    await (this.open.get(id)?.runsOn(ref, level, asked) ?? asked);
  }

  async fork(params: Record<string, unknown>): Promise<Dialog | undefined> {
    if (!this.client()) say(`Not connected to ${labelOf(this.name)}`);
    const answer = await this.client()?.request<{ dialog: Dialog }>("conversation.fork", { requestId: crypto.randomUUID(), ...params }).catch(failed("Couldn't fork the chat"));
    // Its push may arrive later than this answer.
    if (answer) this.list.dialogs.set(answer.dialog.conversation.id, answer.dialog);
    return answer?.dialog;
  }

  /** "away": the server did not answer in time. Asking again with the same ID gives the same chat. */
  async newChat(requestId: string, params: Record<string, unknown>): Promise<Dialog | "refused" | "away"> {
    const asked = this.client()?.request<{ dialog: Dialog }>("conversation.create", { requestId, ...params }).then(
      ({ dialog }) => {
        this.list.dialogs.set(dialog.conversation.id, dialog);
        return dialog;
      },
      (e) => {
        if (!(e instanceof RequestError)) return "away" as const;
        failed("Couldn't start the chat")(e);
        return "refused" as const;
      },
    );
    return Promise.race([asked ?? ("away" as const), new Promise<"away">((r) => setTimeout(() => r("away"), PATIENCE))] as const);
  }

  restored = (id: number, text: string, files?: FileRef[]) => restore(this.view(id), text, files);

  mark(id: number, marks: Record<string, unknown>) {
    return this.ask(id, "conversation.mark", marks).catch(failed("Couldn't update the chat"));
  }

  readAll() {
    allRead.set(untracked(allRead) + 1);
    for (const d of [...untracked(this.chats), ...untracked(this.archived)]) {
      if (!d.unreadCount && !d.markedUnread) continue;
      void this.ask(d.conversation.id, "conversation.read", { at: d.last?.id ?? 0 }).catch(failed("Couldn't mark the chats as read"));
    }
  }
  seen(ids: Iterable<number>) {
    for (const id of ids) this.open.get(id)?.seen(() => void this.mark(id, { unread: false }));
  }

  // --- Files

  private get auth(): Record<string, string> {
    return this.config.token ? { authorization: `Bearer ${this.config.token}` } : {};
  }

  private async upload(u: Upload): Promise<string> {
    if (u.key.startsWith("kept-")) return u.key.slice(5);
    const bytes = await readBytes(u.key).catch(() => {
      throw new UploadError(400, `Can't find ${u.name}`);
    });
    const answer = await fetch(`${this.config.origin}/files?name=${encodeURIComponent(u.name)}`, { method: "POST", headers: this.auth, body: bytes });
    if (!answer.ok) throw new UploadError(answer.status, (await answer.json().catch(() => undefined))?.error?.message ?? `Couldn't upload ${u.name}`);
    const { id, name } = (await answer.json()) as { id: string; name: string };
    await sent(this.name, id, name, bytes);
    return id;
  }

  file(f: FileRef): Promise<string> {
    return local(f, this.name, async () => {
      if (f.media) {
        const { conversation, entry, index } = f.media;
        const { data, mimeType } = await this.tell<{ data: string; mimeType: string }>("media.get", { conversationId: conversation, entryId: entry, index });
        return new Blob([Uint8Array.from(atob(data), (c) => c.charCodeAt(0))], { type: mimeType });
      }
      const answer = await fetch(`${this.config.origin}/files/${f.id}`, { headers: this.auth });
      if (!answer.ok) throw new Error(`HTTP ${answer.status}`);
      return answer.blob();
    });
  }
}

let restore: (view: string, text: string, files?: FileRef[]) => void = () => {};
export const onRestore = (f: typeof restore) => {
  restore = f;
};

export const titleOf = (d: Dialog) => d.title ?? (d.last?.text ? plainLine(d.last.text).slice(0, 80) : "New chat");

// --- All servers

export const links = signal<Link[]>([]);
export type { Link, Settings, Status };
/** What the actions in chat.ts need of a server. The demo implements it too. */
export type Host = Pick<Link, "name" | "status" | "arrived" | "key" | "view" | "dialog" | "helpers" | "watched" | "ask" | "mark" | "configure" | "fork" | "restored" | "beforeSummary" | "loadOlder" | "reach" | "searchIn" | "file"> & {
  runs: Pick<Runs, "offered" | "start">;
  outbox: Pick<Outbox, "interrupt" | "withdraw" | "move" | "item" | "discard"> & { enqueue(message: Parameters<Outbox["enqueue"]>[0]): unknown };
};

export const linkNamed = (name: string) => links().find((l) => l.name === name);
/** If two servers have the same name, their addresses are added. */
export function labelOf(name: string) {
  const label = linkNamed(name)?.label() ?? name;
  const alike = links().filter((l) => l.name !== name && l.label() === label);
  if (!alike.length) return label;
  const [host, port] = [name.replace(/:\d+$/, ""), /:\d+$/.exec(name)?.[0]];
  return `${label} (${port && alike.every((l) => l.name.replace(/:\d+$/, "") === host) ? port.slice(1) : name})`;
}
export const withState = (name: string) => `${labelOf(name)}${["offline", "refused"].includes(linkNamed(name)?.status() ?? "") ? ", offline" : ""}`;
/** Set by the demo, for its own chats. */
let elsewhere: (view: string) => { link: Host; id: number } | undefined = () => undefined;
export const onChat = (f: typeof elsewhere) => {
  elsewhere = f;
};
export function chatOf(view: string): { link: Host; id: number } | undefined {
  const m = /^tau:(.+):(\d+)$/.exec(view);
  if (!m) return elsewhere(view);
  const link = linkNamed(m[1]);
  return link && { link, id: Number(m[2]) };
}

export function draftIn(view: string) {
  const m = /^tau:(.+):new-(.+)$/.exec(view);
  const link = m && linkNamed(m[1]);
  return link ? { link, request: m[2] } : undefined;
}

export const chatInfo = (link: Pick<Link, "view">, d: Dialog): S.ViewInfo => ({ id: link.view(d.conversation.id), kind: d.channel ? "channel" : d.conversation.owner ? "subagent" : "chat", title: titleOf(d) });

/** New messages in a chat the user is looking at do not count. */
export const isUnread = (l: Pick<Link, "view">, d: Dialog) => !!d.markedUnread || (d.unreadCount > 0 && !(atNewest(l.view(d.conversation.id)) && S.shownViews(focusedWindows()).includes(l.view(d.conversation.id))));

/** It works itself, or a subagent of it does. */
export const isAtWork = (l: Pick<Link, "helpers">, d: Dialog) => d.busy || l.helpers(d.conversation.id).length > 0;

export function doing(t: S.Tab) {
  const all = Object.values(t.views).flatMap((v) => {
    const chat = chatOf(v);
    const d = chat?.link.watched(chat.id);
    return chat && d ? [{ l: chat.link, d }] : [];
  });
  return { working: all.some(({ l, d }) => isAtWork(l, d)), unread: all.some(({ l, d }) => isUnread(l, d)) };
}

export const anyUnread = () => links().some((l) => l.chats().some((d) => !isAtWork(l, d) && isUnread(l, d)));

export const statusWords = (name: string) => wordsOf(linkNamed(name)?.status() ?? "connecting", name);
function wordsOf(status: Status, name: string): string | undefined {
  return status === "offline" ? `Can't reach ${labelOf(name)}. Retrying…` : status === "refused" ? `The token for ${labelOf(name)} is no longer valid` : status === "connecting" ? "Connecting…" : undefined;
}

export const isGone = (view: string) => !!lost.of(view);

export function stateOf(view: string): string | undefined {
  const chat = chatOf(view) ?? draftIn(view);
  if (!chat) return undefined;
  return wordsOf(chat.link.status(), chat.link.name) ?? (isGone(view) ? `This chat isn't on ${labelOf(chat.link.name)} any more` : live.of(view) ? undefined : "Loading…");
}

export const isCaughtUp = (view: string) => !chatOf(view) || !!caught.of(view);

export const loadOlder = (view: string) => {
  const chat = chatOf(view);
  void chat?.link.loadOlder(chat.id);
};

export function addServer(config: Config): Link {
  const was = linkNamed(nameOf(config.origin));
  const link = new Link({ ...was?.config, ...config });
  was?.close();
  keep([...links().filter((l) => l.name !== link.name), link]);
  return link;
}
let keeping = Promise.resolve();
function keep(all: Link[]) {
  links.set(all);
  // In order, so that the last change is the one kept.
  keeping = keeping.then(() => keepServers(all.map((l) => l.config))).catch(failed("Couldn't save the servers"));
}

export function removeServer(name: string) {
  linkNamed(name)?.close();
  keep(links().filter((l) => l.name !== name));
}

export const focusedWindows = signal<string[]>([]);
let touched = Date.now();
export const touch = () => {
  touched = Date.now();
};
/** After this long without input, the user counts as away. */
const AWAY = 3 * 60_000;

function look() {
  const present = focusedWindows().length > 0 && Date.now() - touched < AWAY;
  const idle = User.available() ? User.idle() : Date.now() - touched;
  const here = present || (idle < AWAY && User.available() && !User.locked() && notifying() && allowed() === "granted");
  for (const l of links()) {
    l.setPresent(present, here, idle);
    if (present) l.seen(S.shownViews(focusedWindows()).flatMap((v) => (atNewest(v) && chatOf(v)?.link === l ? [chatOf(v)!.id] : [])));
  }
}

export async function loadServers() {
  links.set((await keptServers()).map((c) => new Link(c)));
  for (const l of LAB ? [] : links()) if (!S.workspace().sessions.some((s) => s.host === l.name)) S.sessionOn(S.workspace().windows[0].id, l.name);
  startNotifications();
  // The server allows one every two seconds.
  setInterval(() => untracked(look), 2000);
  effect(() => {
    const byLink = (views: string[]) => {
      const out = new Map<Host, Set<number>>();
      for (const v of views) {
        const chat = chatOf(v);
        if (chat) out.set(chat.link, (out.get(chat.link) ?? new Set()).add(chat.id));
      }
      return out;
    };
    const shown = byLink(S.shownViews());
    const all = byLink(S.allViews());
    untracked(() => {
      for (const l of links()) l.show(shown.get(l) ?? new Set(), all.get(l) ?? new Set());
    });
  });
}
