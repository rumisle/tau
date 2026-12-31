// The server's chats: the list of them, those that are open, and what is on its way there. Actions go through an outbox
// (docs/sending.md), which keeps them until the server has them. There is one at a time, as an app has one server.

import { batch, computed, effect, type Signal, signal, Storage, untracked } from "nsh";
import { all, failed, focusedWindows, idle, isHere, isObject, isPresent, say, server, stored, trouble } from "tau";
import { type Dialog, DialogList, type JsonObject, Outbox, type OutboxState, RequestError, type TauClient, type Upload, UploadError } from "tau/client";
import * as M from "tau/models";
import { isHidden, lastLine, plainLine, sent as sentTurn, workingUnder } from "tau/transcript";
import { searchChat } from "tau/search";
import * as S from "tau/workspace";
import { type Chat as Info, chatPage, dialogChanges, notifies } from "./contract";
import { type FileRef, forget, local, readBytes, sent } from "./file";
import { keepFor, later, readKept } from "./kept";
import { live } from "./live";
import { caught, Chat, lost, type Home as Around } from "./open";
import { allRead, atNewest } from "./reading";

interface KeptList {
  version: string | undefined;
  dialogs: Dialog[];
}

/** How long a new chat waits for the server before going through the outbox. */
const PATIENCE = 400;
const OPENS = 10_000;
/** What the user did to a chat, which counts whenever it arrives. The others mean the moment they are asked in. */
const LASTING = new Set(["conversation.rename", "conversation.mark", "conversation.configure"]);
/** Chats that stay in memory after they left the screen, to show at once when they come back. The others are read from
 * the copies on this computer. */
const HELD = 8;

class Home implements Around {
  readonly key: string;
  /** Without subagents, archived and hidden chats. */
  readonly chats = signal<Dialog[]>([]);
  readonly archived = signal<Dialog[]>([]);
  private list = new DialogList();
  /** A signal per chat, for whoever follows one. */
  private readonly followed = new Map<number, Signal<Dialog | undefined>>();
  private readonly open = new Map<number, Chat>();
  outbox!: Outbox;
  readonly loaded: Promise<void>;
  private now: TauClient | undefined;
  /** It has caught up with the server's list. */
  private online = false;

  constructor(key: string) {
    this.key = key;
    this.loaded = this.load();
  }

  private async load() {
    const was = await readKept<KeptList>(this.key, "list");
    if (was) this.list = DialogList.restore(was.dialogs, was.version);
    this.list.onChange((changed) => this.changed(changed));
    if (was) this.changed(was.dialogs);
    const key = `outbox.${this.key}`;
    this.outbox = new Outbox({
      state: await stored<OutboxState>(key, (x) => isObject(x) && Array.isArray(x.items) && isObject(x.created)),
      persist: (state) => Storage.setItem(key, JSON.stringify(state)),
      upload: (u) => this.upload(u),
      events: {
        changed: (id) => (id === undefined ? this.publishDrafts() : this.open.get(id)?.sent()),
        created: ({ requestId }, id, dialog) => {
          this.list.dialogs.set(id, dialog as unknown as Dialog);
          this.begun(requestId, id);
        },
        restored: (id, text) => this.restored(id, text),
        asked: (id) => this.arrange([id]),
        notice: (_, text) => say(text),
        removed: (_, keys) => keys.forEach((path) => void forget(path)),
      },
    });
    for (const [request, id] of Object.entries(this.outbox.state.created)) this.begun(request, id);
    this.publishDrafts();
    const asked = this.outbox.state.requests ?? [];
    if (asked.length) this.arrange(asked.map((r) => r.conversationId));
  }

  // --- New chats that wait for the server, each in a page of its own
  draftView = (request: string) => `${this.key}/new-${request}`;
  private publishDrafts() {
    const requests = new Set(this.outbox.state.items.flatMap((m) => (m.conversationId === undefined && m.createRequestId ? [m.createRequestId] : [])));
    for (const request of requests) live.set(this.draftView(request), { items: this.outbox.itemsOfCreate(request).map(sentTurn), queue: [], usage: { tokens: 0, cost: 0, cached: 0 } });
  }
  private begun(request: string, id: number) {
    const [old, now] = [this.draftView(request), this.view(id)];
    S.replacePage(chatPage(old), chatPage(now));
    carry(old, now);
  }

  // --- The connection

  client = () => this.now;
  tell<T>(method: string, params: Record<string, unknown> = {}): Promise<T> {
    if (!this.now) return Promise.reject(new Error("not connected"));
    return this.now.request<T>(method, params);
  }

  async connect(client: TauClient) {
    this.now = client;
    await this.loaded;
    client.on((push) => push.event === "submission" && this.outbox.apply(push.record as JsonObject));
    try {
      await this.list.sync(client);
    } catch {
      return;
    }
    if (this.now !== client) return;
    this.online = true;
    this.outbox.connected(client, String(client.hello?.serverId));
    for (const chat of this.open.values()) void chat.read();
  }
  cut() {
    this.now = undefined;
    this.online = false;
    this.list.detach();
    this.outbox?.disconnected();
    for (const chat of this.open.values()) chat.cut();
  }
  end() {
    this.cut();
    for (const chat of this.open.values()) chat.end();
  }

  // --- The chat list

  dialog = (conversation: number) => {
    const d = this.list.dialogs.get(conversation);
    return d && this.asAsked(d);
  };
  /** With the name and the marks the user gave it, which the server may not have yet. */
  private asAsked(d: Dialog): Dialog {
    const asked = this.outbox?.lasting(d.conversation.id) ?? [];
    if (!asked.length) return d;
    const key = asked.map((r) => r.seq).join();
    if (this.asked.get(d)?.key !== key) {
      const now = { ...d };
      for (const { method, params } of asked) {
        if (method === "conversation.rename") now.title = String(params.title);
        if (method === "conversation.mark" && "archived" in params) now.archived = params.archived ? true : undefined;
        if (method === "conversation.mark" && "pinned" in params) now.pinned = params.pinned ? Number(params.pinned) : undefined;
      }
      this.asked.set(d, { key, now });
    }
    return this.asked.get(d)!.now;
  }
  private readonly asked = new WeakMap<Dialog, { key: string; now: Dialog }>();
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
    // It changes with each step of every agent, and what is lost comes from the server again.
    later(`${this.key}/list`, 60_000, () => {
      const { dialogs, version } = this.list;
      return keepFor(this.key, "list", { version } satisfies Omit<KeptList, "dialogs">, "dialogs", [...dialogs.values()]);
    });
    for (const hear of untracked(() => all(dialogChanges))) hear(changed, this.online);
    this.arrange(changed.map((d) => d.conversation.id));
  }
  private arrange(changed: number[]) {
    batch(() => {
      for (const id of changed) this.followed.get(id)?.set(this.dialog(id));
      const under = workingUnder(this.list.dialogs);
      if (under.size || untracked(this.under).size) this.under.set(under);
      const own = this.list.ordered().map((d) => this.asAsked(d)).filter((d) => !d.hidden && !d.conversation.owner);
      const same = (a: Dialog[], b: Dialog[]) => a.length === b.length && a.every((d, i) => d === b[i]);
      const [chats, archived] = [own.filter((d) => !d.archived), own.filter((d) => d.archived)];
      if (!same(chats, untracked(this.chats))) this.chats.set(chats);
      if (!same(archived, untracked(this.archived))) this.archived.set(archived);
      const ids = new Set(changed);
      for (const chat of this.open.values()) if (chat.state === "current" && [...chat.reader.children].some((c) => ids.has(c))) chat.publish();
    });
  }

  // --- Open chats

  view = (conversation: number) => `${this.key}/${conversation}`;

  /** For as long as something shows it. Returns what to call when it does no more. */
  show(id: number): () => void {
    let chat = this.open.get(id);
    // The one shown last is the last to go.
    if (chat) this.open.delete(id);
    else chat = new Chat(this, id);
    this.open.set(id, chat);
    this.shows.set(id, (this.shows.get(id) ?? 0) + 1);
    chat.show(true);
    return () => {
      this.shows.set(id, this.shows.get(id)! - 1);
      // Another view of it may come at once.
      queueMicrotask(() => {
        if (this.shows.get(id)) return;
        this.shows.delete(id);
        this.open.get(id)?.show(false);
        this.letGo();
      });
    };
  }
  private readonly shows = new Map<number, number>();
  private letGo() {
    const hidden = [...this.open.values()].filter((c) => !c.shown);
    for (const chat of hidden.slice(0, Math.max(0, hidden.length - HELD))) {
      chat.end();
      this.open.delete(chat.id);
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
  call = (id: number, call: string) => this.open.get(id)?.call(call);

  async searchIn(id: number, query: string) {
    if (!this.now) return { hits: [], terms: [] };
    const { hits, terms } = await searchChat(this.now, id, query);
    // The server also searches old versions of messages, which the chat does not show.
    const docs = (await this.ready(id))?.replica.docs ?? {};
    return { hits: hits.filter((h) => !isHidden(docs, h.entryId)), terms };
  }

  // --- Actions

  /** Requests about one chat run in order. */
  ask<T>(id: number, method: string, params: Record<string, unknown> = {}, repeatable = true): Promise<T> {
    return this.outbox.request<T>(method, { conversationId: id }, params, { repeatable, lasting: LASTING.has(method) });
  }

  async configure(id: number, model: M.Model, level: string) {
    const ref = M.keyOf(model);
    const asked = this.ask(id, "conversation.configure", { agent: { model: ref, thinkingLevel: level } }).catch(failed("Couldn't change the model"));
    await (this.open.get(id)?.runsOn(ref, level, asked) ?? asked);
  }

  async fork(params: Record<string, unknown>): Promise<Dialog | undefined> {
    if (!this.now) say(trouble() ?? "Not connected");
    const answer = await this.now?.request<{ dialog: Dialog }>("conversation.fork", { requestId: crypto.randomUUID(), ...params }).catch(failed("Couldn't fork the chat"));
    // Its push may arrive later than this answer.
    if (answer) this.list.dialogs.set(answer.dialog.conversation.id, answer.dialog);
    return answer?.dialog;
  }

  /** "away": the server did not answer in time. Asking again with the same ID gives the same chat. */
  async newChat(requestId: string, params: Record<string, unknown>): Promise<Dialog | "refused" | "away"> {
    const asked = this.now?.request<{ dialog: Dialog }>("conversation.create", { requestId, ...params }).then(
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
  seen(id: number) {
    this.open.get(id)?.seen(() => void this.mark(id, { unread: false }));
  }

  // --- Files

  private async upload(u: Upload): Promise<string> {
    if (u.key.startsWith("kept-")) return u.key.slice(5);
    const bytes = await readBytes(u.key).catch(() => {
      throw new UploadError(400, `Can't find ${u.name}`);
    });
    const answer = await untracked(server)!.fetch(`/files?name=${encodeURIComponent(u.name)}`, { method: "POST", body: bytes });
    if (!answer.ok) throw new UploadError(answer.status, (await answer.json().catch(() => undefined))?.error?.message ?? `Couldn't upload ${u.name}`);
    const { id, name } = (await answer.json()) as { id: string; name: string };
    await sent(this.key, id, name, bytes);
    return id;
  }

  file(f: FileRef): Promise<string> {
    return local(f, this.key, async () => {
      if (f.media) {
        const { conversation, entry, index } = f.media;
        const { data, mimeType } = await this.tell<{ data: string; mimeType: string }>("media.get", { conversationId: conversation, entryId: entry, index });
        return new Blob([Uint8Array.from(atob(data), (c) => c.charCodeAt(0))], { type: mimeType });
      }
      const answer = await untracked(server)!.fetch(`/files/${f.id}`);
      if (!answer.ok) throw new Error(`HTTP ${answer.status}`);
      return answer.blob();
    });
  }
}
export type { Home };

/** Set by the field, which has the drafts. */
let restore: (view: string, text: string, files?: FileRef[]) => void = () => {};
let carry: (old: string, now: string) => void = () => {};
export function onRestore(give: typeof restore, take: typeof carry) {
  restore = give;
  carry = take;
}

// --- The one there is, and its chats by their IDs

export const home = signal<Home | undefined>(undefined);

/** Called once, while the extension starts. */
export function followHome() {
  effect(() => {
    const key = server()?.key();
    untracked(() => {
      if (home()?.key === key) return;
      home()?.end();
      home.set(key ? new Home(key) : undefined);
    });
  });
  effect(() => {
    const [client, at] = [server()?.client(), home()];
    if (!client || !at || server()?.key() !== at.key) return;
    void untracked(() => at.connect(client));
    return () => at.cut();
  });
  effect(() => () => untracked(home)?.end());
}

export function chatOf(view: string): { link: Home; id: number } | undefined {
  const at = home();
  const m = /^(.+)\/(\d+)$/.exec(view);
  return at && m?.[1] === at.key ? { link: at, id: Number(m[2]) } : undefined;
}
export function draftIn(view: string) {
  const at = home();
  const m = /^(.+)\/new-(.+)$/.exec(view);
  return at && m?.[1] === at.key ? { link: at, request: m[2] } : undefined;
}
/** The server a chat is on, or a page that is not a chat yet. */
export const linkOf = (view: string): Home | undefined => {
  const at = home();
  return at && view.startsWith(`${at.key}/`) ? at : undefined;
};

/** What a page's draft, model and transcript go by: the chat's ID, or one of its own for a page that is not a chat yet. */
export const viewOf = (page: S.Page | undefined) => (page?.kind === "chat" ? page.key : `${home()?.key ?? "-"}/${page?.key ?? ""}`);
export const viewIn = (w: string, pane: string) => viewOf(S.tab(w).pages[pane]);

/** Reading a last message into a line is slow for a thousand chats, and one changes at a time. */
const read = new WeakMap<Dialog, { title: string; line: string }>();
function wordsOf(d: Dialog) {
  let words = read.get(d);
  if (!words) read.set(d, (words = { title: d.title ?? (d.last?.text ? plainLine(d.last.text).slice(0, 80) : "New chat"), line: lastLine(d.last) }));
  return words;
}
export const titleOf = (d: Dialog) => wordsOf(d).title;

const inView = computed(() => S.shownPages(focusedWindows()).flatMap((p) => (p.kind === "chat" ? [p.key] : [])).join());
const onScreen = computed(() => new Set(inView().split(",")));
/** New messages in a chat the user is looking at do not count. */
export const isUnread = (l: Home, d: Dialog) => !!d.markedUnread || (d.unreadCount > 0 && !(onScreen().has(l.view(d.conversation.id)) && atNewest(l.view(d.conversation.id))));
/** It works itself, or a subagent of it does. */
export const isAtWork = (l: Home, d: Dialog) => d.busy || l.helpers(d.conversation.id).length > 0;

/** Each is made once, and works out only what it is asked for: with a thousand chats, a dozen are on screen. */
class Shown implements Info {
  readonly id: string;
  private readonly l: Home;
  private readonly d: Dialog;
  constructor(l: Home, d: Dialog) {
    [this.l, this.d, this.id] = [l, d, l.view(d.conversation.id)];
  }
  get title() { return wordsOf(this.d).title; }
  get line() { return wordsOf(this.d).line; }
  get at() { return this.d.last?.timestamp ?? this.d.createdAt ?? 0; }
  get working() { return isAtWork(this.l, this.d); }
  get unread() { return isUnread(this.l, this.d); }
  get marked() { return !!this.d.markedUnread; }
  get archived() { return !!this.d.archived; }
  get pinned() { return this.d.pinned || undefined; }
  get kind() { return this.d.channel ? "channel" as const : this.d.conversation.owner ? "subagent" as const : "chat" as const; }
  get owner() { return this.d.conversation.owner && this.l.view(this.d.conversation.owner.conversationId); }
}
const made = new WeakMap<Dialog, Info>();
function infoFrom(l: Home, d: Dialog): Info {
  let info = made.get(d);
  if (!info) made.set(d, (info = new Shown(l, d)));
  return info;
}
export function infoOf(view: string): Info | undefined {
  const at = chatOf(view);
  const d = at?.link.watched(at.id);
  return d && infoFrom(at!.link, d);
}
const listOf = (get: (l: Home) => Dialog[]) => computed(() => {
  const l = home();
  return l ? get(l).map((d) => infoFrom(l, d)) : [];
});
export const allChats = listOf((l) => l.chats());
export const allArchived = listOf((l) => l.archived());
export const helpersOf = (view: string): Info[] => {
  const at = chatOf(view);
  return at ? at.link.helpers(at.id).map((d) => infoFrom(at.link, d)) : [];
};

/** Also of a chat that nobody can tell of now. */
export const titleIn = (view: string) => infoOf(view)?.title ?? S.shownPages().find((p) => S.same(p, chatPage(view)))?.title ?? "";

export const isGone = (view: string) => !!lost.of(view);
/** Why it may be missing or old. */
export function stateOf(view: string): string | undefined {
  if (!linkOf(view)) return trouble();
  return trouble() ?? (isGone(view) ? "This chat isn't on the server any more" : live.of(view) ? undefined : "Loading…");
}
export const isCaughtUp = (view: string) => !chatOf(view) || !!caught.of(view);
export const loadOlder = (view: string) => {
  const chat = chatOf(view);
  void chat?.link.loadOlder(chat.id);
};

/** Tells the server what the user has seen, and whether they are at a computer that notifies them, so that their phone
 * need not. */
export function followEyes() {
  let here: boolean | undefined;
  let told: TauClient | undefined;
  const look = () => {
    const at = home();
    const client = at?.client();
    if (!at || !client) return;
    const present = isPresent();
    const now = present || (isHere() && all(notifies).some((f) => f()));
    if (here !== now || told !== client) {
      [here, told] = [now, client];
      client.request("client.presence", { active: now, computer: true, idle: Math.round(idle()) }).catch(() => {});
    }
    if (present) for (const view of onScreen()) if (atNewest(view)) at.seen(chatOf(view)?.id ?? 0);
  };
  effect(() => {
    // The server allows one every two seconds.
    const timer = setInterval(() => untracked(look), 2000);
    return () => clearInterval(timer);
  });
}
