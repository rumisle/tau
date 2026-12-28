// An open chat: what has been read of it, kept current while it is on screen. The end of it is stored on this computer,
// to show at once next time.

import { batch, untracked } from "nsh";
import { RequestError, type TauClient } from "../../../client/src/connection.ts";
import type { Outbox } from "../../../client/src/outbox.ts";
import type { Dialog, Entry, JsonObject } from "../../../client/src/protocol.ts";
import { ConversationReplica } from "../../../client/src/replica.ts";
import * as M from "../models";
import { byView, live } from "../transcript";
import { Reader } from "./entries";
import { keepFor, later, readKept } from "./kept";
import type { ModelKey } from "./runs";
import { readUser } from "./words";

export interface Home {
  readonly name: string;
  readonly outbox: Outbox;
  readonly loaded: Promise<void>;
  serverId(): string | undefined;
  key(): string;
  client(): TauClient | undefined;
  view(id: number): string;
  dialog(id: number): Dialog | undefined;
  model(ref: ModelKey): M.Model;
  came(chat: Chat): void;
}

interface Kept {
  serverId: string;
  entries: Entry[];
  hasOlder: boolean;
  head: number | undefined;
  docs: JsonObject;
}

const KEEP = 300;
const PAGE = 200;
const OLDER = 100;
/** The server's maximum. */
const MOST = 500;

/** Views that have caught up with the server. */
export const caught = byView<true>();
/** Views whose chat is no longer on the server. */
export const lost = byView<true>();

export class Chat {
  readonly id: number;
  readonly view: string;
  readonly replica: ConversationReplica;
  readonly reader: Reader;
  /** `behind`: showing what was read or stored before. `current`: up to date, and hearing changes. */
  state: "behind" | "loading" | "current" = "behind";
  private loading: Promise<void> | undefined;
  shown = false;
  /** On screen, but not looked at yet. */
  private arrived = false;
  /** It left the screen while loading, so the server no longer sends its changes. */
  private deaf = false;
  private ended = false;
  private matched = 0;
  private told = 0;
  /** The model just picked, until the server confirms it. */
  private chosen: { ref: ModelKey; level: string } | undefined;
  private publishing = false;
  private readonly home: Home;

  constructor(home: Home, id: number) {
    this.home = home;
    this.id = id;
    this.view = home.view(id);
    this.replica = new ConversationReplica(id);
    this.reader = new Reader({ view: home.view, dialog: (c) => home.dialog(c), key: () => home.key() });
    this.replica.onChange(() => {
      if (this.state !== "current") return;
      this.publish();
      this.keep();
    });
  }

  show(on: boolean) {
    if (this.shown === on) return;
    this.shown = on;
    if (on) {
      this.arrived = true;
      void this.recall().then(() => this.read());
    } else {
      if (this.state === "current") this.state = "behind";
      caught.set(this.view, undefined);
      this.leave();
    }
  }

  private leave() {
    this.deaf = true;
    this.replica.detach();
    this.home.client()?.request("conversation.unsubscribe", { conversationId: this.id }).catch(() => {});
  }

  cut() {
    if (this.state === "current") this.state = "behind";
  }

  end() {
    this.ended = true;
    this.replica.detach();
  }

  /** Loads run one at a time. While one runs the chat is not current, so what it brings does not animate in. */
  private async load(read: (client: TauClient) => Promise<void>): Promise<boolean> {
    while (this.state === "loading") await this.loading;
    const client = this.home.client();
    if (!client || this.ended) return false;
    this.state = "loading";
    let done = () => {};
    this.loading = new Promise((r) => (done = r));
    try {
      await read(client);
      if (this.ended) return false;
      this.publish();
      if (!this.shown || this.deaf) return false;
      this.state = "current";
      this.home.came(this);
      return true;
    } finally {
      if (this.state === "loading") this.state = "behind";
      done();
    }
  }

  async read() {
    while (this.state === "loading") await this.loading;
    if (!this.shown || this.state === "current") return;
    const all = async (client: TauClient) => {
      this.deaf = false;
      await this.replica.sync(client, { limit: PAGE });
      while (this.replica.holes.length) await this.replica.fillHole(client, PAGE);
      await this.older(client);
      this.settleSent();
      this.keep();
      lost.set(this.view, undefined);
    };
    const current = await this.load(all).catch((e) => {
      if (e instanceof RequestError && e.code === "not_found") lost.set(this.view, true);
    });
    if (current) queueMicrotask(() => this.shown && caught.set(this.view, true));
    // The server may have handled the unsubscribe before the subscribe, so unsubscribe again.
    else if (!this.shown && !this.ended) this.leave();
  }

  private async older(client: TauClient, more = 0) {
    const turns = () => this.reader.starts(this.replica);
    const before = turns();
    while (this.replica.hasOlder && turns() < Math.max(1, before + more)) {
      const { first } = this;
      await this.replica.loadOlder(client, OLDER);
      await this.reader.readAhead(this.replica, first);
    }
  }
  private get first() {
    return Math.min(...this.replica.entries.keys());
  }

  async loadOlder() {
    if (this.state !== "current" || !this.replica.hasOlder) return;
    await this.load((client) => this.older(client, 1)).catch(() => {});
  }

  async reach(entry: number): Promise<boolean> {
    if (this.replica.hasOlder && this.first > entry)
      await this.load(async (client) => {
        while (this.replica.hasOlder && this.first > entry) await this.replica.loadOlder(client, MOST);
        await this.older(client);
      });
    return this.replica.entries.has(entry);
  }

  private async recall() {
    if (this.replica.entries.size) return;
    const [kept] = await Promise.all([readKept<Kept>(this.home.name, `${this.id}`), this.home.loaded]);
    if (!kept || this.ended || this.replica.entries.size || kept.serverId !== this.home.serverId()) return;
    for (const e of kept.entries) this.replica.entries.set(e.id, e);
    this.replica.hasOlder = kept.hasOlder;
    this.replica.head = kept.head;
    this.replica.docs = kept.docs;
    this.publish();
  }

  private keep() {
    later(`${this.home.name}/${this.id}`, 3000, () => {
      const serverId = this.home.serverId();
      if (this.ended || !serverId) return;
      const all = this.replica.ordered();
      const { "pi.live": _live, "pi.inbox": _inbox, ...docs } = this.replica.docs;
      const rest = { serverId, hasOlder: this.replica.hasOlder || all.length > KEEP, head: this.replica.head, docs };
      return keepFor(this.home.name, `${this.id}`, rest satisfies Omit<Kept, "entries">, "entries", all.slice(-KEEP));
    });
  }

  publish() {
    if (this.ended) return;
    this.publishing = true;
    this.land();
    this.publishing = false;
    const { entries, docs, hasOlder } = this.replica;
    const agent = docs["pi.agent"] as { model?: ModelKey; thinkingLevel?: string } | undefined;
    const ref = this.chosen?.ref ?? agent?.model;
    batch(() => {
      live.set(this.view, this.reader.transcript({ entries, docs, hasOlder, outgoing: this.home.outbox.itemsOf(this.id), channel: !!this.home.dialog(this.id)?.channel }, this.state === "current"));
      if (ref) M.runsOn(this.view, this.home.model(ref), this.chosen?.level ?? agent?.thinkingLevel);
    });
  }

  sent() {
    // `land` below changes the outbox, which calls back here.
    if (this.publishing) return;
    if (this.replica.entries.size || untracked(() => live.of(this.view)) || this.home.outbox.itemsOf(this.id).length) this.publish();
  }

  async runsOn(ref: ModelKey, level: string, asked: Promise<unknown>) {
    const choice = { ref, level };
    this.chosen = choice;
    this.publish();
    await asked;
    if (this.chosen !== choice) return;
    this.chosen = undefined;
    this.publish();
  }

  private settleSent() {
    const unsettled = new Set<number>();
    for (const record of this.replica.submissions.values()) {
      if (record.status === "queued" || record.status === "placed") unsettled.add(record.id as number);
      this.home.outbox.apply(record);
    }
    this.home.outbox.refreshSettled(this.id, unsettled);
  }

  /** Replaces a message sent from here with its entry, in one step so the row does not jump. */
  private land() {
    const { replica } = this;
    const { outbox } = this.home;
    const post = (e: Entry) => (e.kind === "tau.channel.message" ? (e.data as { from: unknown; text: string }) : undefined);
    const users = [...replica.entries.values()].filter((e) => e.id > this.matched && (e.kind === "pi.user" || post(e)?.from === "user"));
    this.matched = Math.max(this.matched, replica.maxId);
    if (users.length) {
      outbox.matchPlacements(
        this.id,
        users.map((e) => {
          if (post(e)) return { id: e.id, text: post(e)!.text };
          const { text, files } = readUser((e.model as { content: unknown }[])[0]?.content);
          return { id: e.id, text, files: files?.length ?? 0 };
        }),
      );
    }
    for (const m of outbox.itemsOf(this.id)) {
      if (m.state.type !== "placed") continue;
      this.reader.name(m.state.entryId, m.requestId);
      if (!replica.awaits(m.state.entryId)) outbox.settle(m.requestId);
    }
  }

  /** A chat marked as unread stays so until it is opened again. */
  seen(unmark: () => void) {
    if (this.state !== "current") return;
    const dialog = this.home.dialog(this.id);
    if (this.arrived) {
      this.arrived = false;
      if (dialog?.markedUnread) unmark();
    }
    const at = this.replica.maxId;
    if (at <= Math.max(this.told, dialog?.read ?? 0)) return;
    this.told = at;
    void this.home.client()?.request("conversation.read", { conversationId: this.id, at }).catch(() => (this.told = 0));
  }

  /** The entry before `entry`, if a compaction has replaced `entry`: where a fork can start. */
  beforeSummary(entry: number): number | undefined {
    const { head, entries } = this.replica;
    if (head === undefined || entry >= head) return undefined;
    return Math.max(...[...entries.keys()].filter((e) => e < entry));
  }
}
