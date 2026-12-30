// Search over all chats (⌘P): recent ones first, then by name, then by content (docs/search.md).

import { effect, signal } from "nsh";
import { Menu as NativeMenu } from "nsh/desktop";
import type { Dialog } from "../../../client/src/protocol.ts";
import * as C from "../chat";
import { openPopup, popup } from "../commands";
import { chatInfo, isAtWork, isUnread, type Link, labelOf, links, statusWords, titleOf } from "../server/link";
import { bare, fromMatch } from "../server/search";
import { lastLine } from "../server/words";
import { match } from "../fuzzy";
import { isTauLink, openLink } from "../links";
import * as S from "../state";
import { clock } from "../transcript";
import { openFound } from "./chat/Found";
import { type Entry, Menu } from "./Menu";

type Item = Extract<Entry, { kind: "item" }>;
const LATEST = 50;
const NAMED = 20;
const SAID = 20;
const PAUSE = 120;
const WIDTH = 520;

export const dragOf = (l: Link, d: Dialog) => ({ view: chatInfo(l, d), chat: { host: l.name, url: `tau://${l.key() ?? "0"}/${d.conversation.id}` } });
const bareName = (s: string) => s.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
/** Matches every word, or the whole query ignoring spaces and punctuation. */
export function isNamed(title: string, query: string) {
  const words = query.normalize("NFKC").toLowerCase().split(/\s+/).filter(Boolean);
  const [name, bare] = [title.normalize("NFKC").toLowerCase(), bareName(query)];
  return words.every((w) => name.includes(w)) || (!!bare && bareName(title).includes(bare));
}
export const last = (d: Dialog) =>
  `${d.last?.kind === "pi.user" || (d.channel && d.last?.role === "user") ? "You: " : ""}${lastLine(d.last)}`;

export const whence = (l: Link, at?: number) => [links().length > 1 ? labelOf(l.name) : "", at ? clock(at) : ""].filter(Boolean).join("  ");

export function Chats(props: { width: number; archived?: boolean }) {
  const w = S.here();
  const all = () =>
    links()
      .flatMap((l) => (props.archived ? l.archived() : l.chats()).map((d) => ({ l, d })))
      .sort((a, b) => (b.d.pinned ?? 0) - (a.d.pinned ?? 0) || (b.d.last?.timestamp ?? 0) - (a.d.last?.timestamp ?? 0));
  const item = ({ l, d }: { l: Link; d: Dialog }): Item => ({
    kind: "item",
    label: titleOf(d),
    line: last(d),
    chat: { working: isAtWork(l, d), unread: !props.archived && isUnread(l, d) },
    pinned: !!d.pinned,
    shortcut: whence(l, d.last?.timestamp),
    drag: dragOf(l, d),
    onMenu: (at) => menu(l, d, at),
    run: () => S.bring(w, chatInfo(l, d), l.name),
  });
  const said = signal<{ query: string; items: Item[] }>({ query: "", items: [] });
  const asked = signal("");
  let timer: ReturnType<typeof setTimeout> | undefined;
  const ask = (query: string) => {
    clearTimeout(timer);
    const q = query.trim();
    if (!q) return said.set({ query: "", items: [] });
    timer = setTimeout(async () => {
      asked.set(q);
      const answers = await Promise.all(links().map((l) => l.search(q, 0, SAID).then(({ found }) => found.map((f) => ({ l, f })), () => [])));
      if (asked() !== q) return;
      const found = answers.flat().filter(({ l, f }) => {
        const d = l.dialog(f.conversation);
        // Skip chats already listed by name.
        return f.kind !== "title" || (d ? !!d.archived !== !!props.archived || !isNamed(titleOf(d), q) : true);
      });
      said.set({
        query: q,
        items: found.sort((a, b) => b.f.score - a.f.score).slice(0, SAID).map(({ l, f }): Item => {
          const d = l.dialog(f.conversation);
          return { kind: "item", label: d ? titleOf(d) : "Chat", archived: !!d?.archived && !props.archived, said: fromMatch(bare(f)), shortcut: whence(l, f.time), drag: d && dragOf(l, d), onMenu: d && ((at) => menu(l, d, at)), run: () => openFound(w, l, d, f, q) };
        }),
      });
    }, PAUSE);
  };
  effect(() => () => clearTimeout(timer));
  const entries = (query: string): Entry[] => {
    if (isTauLink(query)) return [{ kind: "item", label: "Open Link", icon: "chatTab", run: () => openLink(query.trim(), w) }];
    const words = query.toLowerCase().split(/\s+/).filter(Boolean);
    const count = links().reduce((n, l) => n + l.archived().length, 0);
    const archived = (): Item => ({ kind: "item", label: "Archived", icon: "archive", shortcut: `${count}`, more: true, run: () => openPopup(w, "archived") });
    if (!words.length) {
      const latest = all().slice(0, props.archived ? undefined : LATEST).map(item);
      return props.archived || !count ? latest : [...latest, { kind: "rule" }, archived()];
    }
    const named = all().filter(({ d }) => isNamed(titleOf(d), query)).slice(0, NAMED).map((x) => ({ ...item(x), hit: match(titleOf(x.d), query)?.hit }));
    const more: Entry[] = !props.archived && "archived".startsWith(words.join(" ")) ? [archived()] : [];
    // Servers that are offline were not searched.
    const unasked = links().filter((l) => ["offline", "refused"].includes(l.status())).map((l) => ({ kind: "section" as const, label: `Can't search ${labelOf(l.name)} now` }));
    return [...named, ...more, ...unasked, ...(said().items.length ? [{ kind: "section" as const, label: "Messages" }, ...said().items] : [])];
  };
  return (
    <Menu
      entries={entries}
      onQuery={ask}
      placeholder={props.archived ? "Search archived chats" : "Search chats"}
      hint={links().map((l) => statusWords(l.name)).find(Boolean) ?? (props.archived ? "No archived chats" : "No results")}
      left={(props.width - WIDTH) / 2}
      top={77}
      width={WIDTH}
      onClose={() => popup.set(null)}
    />
  );
}

function menu(l: Link, d: Dialog, at: { x: number; y: number }) {
  const w = S.here();
  const id = d.conversation.id;
  const unread = d.unreadCount > 0 || !!d.markedUnread;
  void NativeMenu.popup(
    [
      { label: "Open in a New Tab", onSelect: () => (popup.set(null), S.newTab(w, S.know(chatInfo(l, d)))) },
      { type: "separator" },
      { label: d.pinned ? "Unpin" : "Pin", onSelect: () => void l.mark(id, { pinned: d.pinned ? false : Date.now() }) },
      { label: unread ? "Mark as Read" : "Mark as Unread", onSelect: () => void l.mark(id, { unread: !unread }) },
      { type: "separator" },
      d.archived ? { label: "Unarchive", onSelect: () => void l.mark(id, { archived: false }) } : { label: "Archive", onSelect: () => C.archive(l, id) },
    ],
    at,
  );
}
