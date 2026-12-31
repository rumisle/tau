// The chats that work, and those with something unread.

import { currentWindow } from "nsh/desktop";
import { closePopup, open, read } from "tau";
import { SIDEBAR } from "tau/look";
import { type Entry, Menu } from "tau/menu";
import { clock } from "tau/transcript";
import * as S from "tau/workspace";
import { actions, type Chat, chatPage, chats } from "extensions/chat";

type Item = Extract<Entry, { kind: "item" }>;
/** Under its button, which is at the right of the window, or over the sidebar. */
const ACTIVITY = { width: 340, top: 44, right: 75, left: 126 };

export function Activity() {
  const w = currentWindow().id;
  const all = () => (read(chats) ?? []).toSorted((a, b) => b.at - a.at);
  const entries = (q: string): Entry[] => {
    const words = q.trim().toLowerCase();
    const group = (label: string, items: Item[], act?: { label: string; run: () => void }): Entry[] => {
      const found = items.filter((i) => i.label.toLowerCase().includes(words));
      return found.length ? [{ kind: "section", label, act }, ...found] : [];
    };
    const item = (c: Chat): Item => ({
      kind: "item",
      label: c.title,
      line: c.line,
      shortcut: c.at ? clock(c.at) : "",
      chat: { working: c.working, unread: c.unread },
      drag: { page: chatPage(c.id) },
      run: () => open(chatPage(c.id)),
    });
    const unread = all().filter((c) => !c.working && c.unread).map(item);
    return [
      ...group("Working", all().filter((c) => c.working).map(item)),
      ...group("Unread", unread, words || unread.length < 2 ? undefined : { label: "Mark All as Read", run: () => read(actions)?.readAll() }),
    ];
  };
  return (
    <Menu
      entries={entries}
      placeholder="Filter"
      hint="No activity"
      fieldBelow
      unlit
      left={(S.areas()[w]?.x ?? 0) >= SIDEBAR && !S.win(w).alone ? ACTIVITY.left : (S.windowSizes()[w]?.w ?? 1600) - ACTIVITY.right - ACTIVITY.width}
      top={ACTIVITY.top}
      width={ACTIVITY.width}
      onClose={closePopup}
    />
  );
}
