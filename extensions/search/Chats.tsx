// Search over all chats (⌘P): recent ones first, then by name, then by content (docs/search.md).

import { effect, signal, untracked } from "nsh";
import { currentWindow, Menu as NativeMenu } from "nsh/desktop";
import { closePopup, type Dragged, open, openPopup, read, server, trouble } from "tau";
import { isNamed, match } from "tau/match";
import { type Entry, Menu } from "tau/menu";
import { bare, fromMatch, searchChats } from "tau/search";
import { clock } from "tau/transcript";
import * as S from "tau/workspace";
import { actions, archived as inArchive, type Chat, chatInfo, chatPage, chats } from "extensions/chat";

type Item = Extract<Entry, { kind: "item" }>;
const LATEST = 50;
const NAMED = 20;
const SAID = 20;
const PAUSE = 120;
const WIDTH = 520;

const dragOf = (c: Chat) => ({ page: chatPage(c.id) }) satisfies Dragged;
const whence = (at?: number) => (at ? clock(at) : "");

export function Chats(props: { archived?: boolean }) {
  const w = currentWindow().id;
  const all = () => [...((props.archived ? read(inArchive) : read(chats)) ?? [])].sort((a, b) => (b.pinned ?? 0) - (a.pinned ?? 0) || b.at - a.at);
  const item = (c: Chat): Item => ({
    kind: "item",
    label: c.title,
    line: c.line,
    chat: { working: c.working, unread: !props.archived && c.unread },
    pinned: !!c.pinned,
    shortcut: whence(c.at),
    drag: dragOf(c),
    onMenu: (at) => menu(c, at),
    run: () => open(chatPage(c.id)),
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
      const [client, key] = untracked(() => [server()?.client(), server()?.key()]);
      const { found: all } = client ? await searchChats(client, q, 0, SAID).catch(() => ({ found: [] })) : { found: [] };
      if (asked() !== q) return;
      const chatOf = (conversation: number) => untracked(() => read(chatInfo)?.(`${key}/${conversation}`));
      const found = all.filter((f) => {
        const c = chatOf(f.conversation);
        // Skip chats already listed by name.
        return f.kind !== "title" || (c ? c.archived !== !!props.archived || !isNamed(c.title, q) : true);
      });
      said.set({
        query: q,
        items: found.map((f): Item => {
          const c = chatOf(f.conversation);
          return { kind: "item", label: c?.title ?? "Chat", archived: !!c?.archived && !props.archived, said: fromMatch(bare(f)), shortcut: whence(f.time), drag: c && dragOf(c), onMenu: c && ((at) => menu(c, at)), run: () => read(actions)?.openFound(`${key}/${f.conversation}`, f, q) };
        }),
      });
    }, PAUSE);
  };
  effect(() => () => clearTimeout(timer));
  const entries = (query: string): Entry[] => {
    if (/^tau:\/\/\S+$/i.test(query.trim())) return [{ kind: "item", label: "Open Link", icon: "chatTab", run: () => read(actions)?.openLink(query.trim()) }];
    const words = query.toLowerCase().split(/\s+/).filter(Boolean);
    const count = read(inArchive)?.length ?? 0;
    const archived = (): Item => ({ kind: "item", label: "Archived", icon: "archive", shortcut: `${count}`, more: true, run: () => openPopup(w, "search.archived") });
    if (!words.length) {
      const latest = all().slice(0, props.archived ? undefined : LATEST).map(item);
      return props.archived || !count ? latest : [...latest, { kind: "rule" }, archived()];
    }
    const named = all().filter((c) => isNamed(c.title, query)).slice(0, NAMED).map((c) => ({ ...item(c), hit: match(c.title, query)?.hit }));
    const more: Entry[] = !props.archived && "archived".startsWith(words.join(" ")) ? [archived()] : [];
    // Only the names were searched.
    const unasked = server()?.client() ? [] : [{ kind: "section" as const, label: `Can't search ${server()?.name() ?? "the server"} now` }];
    return [...named, ...more, ...unasked, ...(said().items.length ? [{ kind: "section" as const, label: "Messages" }, ...said().items] : [])];
  };
  return (
    <Menu
      entries={entries}
      onQuery={ask}
      placeholder={props.archived ? "Search archived chats" : "Search chats"}
      hint={trouble() ?? (props.archived ? "No archived chats" : "No results")}
      width={WIDTH}
      onClose={closePopup}
    />
  );
}

function menu(c: Chat, at: { x: number; y: number }) {
  const w = currentWindow().id;
  const act = read(actions);
  void NativeMenu.popup(
    [
      { label: "Open in a New Tab", onSelect: () => (closePopup(), S.newTab(w, chatPage(c.id))) },
      { type: "separator" },
      { label: c.pinned ? "Unpin" : "Pin", onSelect: () => act?.pin(c.id, !c.pinned) },
      { label: c.unread ? "Mark as Read" : "Mark as Unread", onSelect: () => act?.mark(c.id, !c.unread) },
      { type: "separator" },
      c.archived ? { label: "Unarchive", onSelect: () => act?.unarchive(c.id) } : { label: "Archive", onSelect: () => act?.archive(c.id) },
    ],
    at,
  );
}
