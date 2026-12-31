// The menu bar. Commands act on the window last in front, and those of an extension that is off are left out. What is in
// no menu here is at the end of its own.

import { computed, openUrl, untracked } from "nsh";
import { type MenuItem, Window } from "nsh/desktop";
import { commandNamed, current, frontWindow, keysFor, known, openSettings, read, recording, runCommand } from "tau";
import { dark } from "tau/theme";
import * as S from "tau/workspace";
import { chatIn, chatInfo } from "extensions/chat";

const SITE = "https://github.com/rumisle/tau";
const LINE: MenuItem = { type: "separator" };
/** Text fields need these keys, and showing them in the menu would take them away. */
const SELECTS = /^(mod\+shift|shift\+mod)\+(left|right|up|down)$/;
/** In the menu, these would also scroll the chat from another window's field. */
const BARE = /^(pageup|pagedown|home|end)$/;

/** By command: whether it is possible now. It asks what changes with each word of an answer, which must not make the
 * menus anew each time. */
const cans = new Map<string, () => boolean>();
function can(name: string) {
  let it = cans.get(name);
  if (!it) cans.set(name, (it = computed(() => commandNamed(name)?.can?.(frontWindow()) !== false)));
  return it();
}
/** Those with a place. The first are shown only while there are several sessions. */
const placed = new Set(["tabs/new-session", "tabs/close-session", "tabs/change-session", "tabs/rename-session"]);
type Item = Extract<MenuItem, { label?: string }>;
function item(name: string, more: Item = {}): MenuItem[] {
  placed.add(name);
  const c = commandNamed(name);
  if (!c) return [];
  const key = keysFor(name);
  return [{
    label: c.title,
    disabled: !can(name),
    shortcut: key && !recording() && !SELECTS.test(key) && !BARE.test(key) ? key : undefined,
    onSelect: () => {
      const w = untracked(frontWindow);
      S.toFront(w);
      runCommand(name, w);
    },
    ...more,
  }];
}
/** Without the lines that would be first, last, or twice. */
const tidy = (items: MenuItem[]) => items.filter((it, i) => it !== LINE || (i > 0 && items[i - 1] !== LINE && items.slice(i).some((x) => x !== LINE)));
const DIRS = ["left", "right", "up", "down"];

export function menuBar(): MenuItem[] {
  const w = frontWindow();
  const several = S.allPanes(S.tab(w)).length > 1;
  const settingsInFront = () => !!Window.get("settings")?.state()?.focused;
  const chat = read(chatInfo)?.(chatIn(current(w)) ?? "");
  const menus: { label: string; submenu: MenuItem[]; by?: string[] }[] = [
    { label: "tau", by: ["tau", "updates"], submenu: [{ role: "about" }, ...item("updates/check"), LINE, ...item("tau/settings"), LINE, { role: "hide" }, { role: "hideOthers" }, { role: "showAll" }, LINE, { role: "quit" }] },
    {
      label: "File",
      by: ["search"],
      submenu: [
        ...item("tabs/new"), ...item("tabs/new-window"), ...(S.oneSession() ? [] : item("tabs/new-session")), LINE,
        ...item("search/chats"), ...item("palette/open"), LINE,
        // With the settings in front, Close closes them.
        ...item("panes/close", { label: several ? "Close Pane" : "Close", onSelect: () => (untracked(settingsInFront) ? Window.get("settings")?.close() : runCommand("panes/close", untracked(frontWindow))) }),
        ...item("tabs/close"), ...item("tabs/close-others"), ...(S.oneSession() ? [] : item("tabs/close-session")), ...item("panes/undo"), LINE,
        { label: "Server Settings…", onSelect: () => openSettings("server") }, ...item("tau/rename-server"), ...item("tau/remove-server"),
      ],
    },
    {
      label: "Edit",
      submenu: [{ role: "undo" }, { role: "redo" }, LINE, { role: "cut" }, can("chat/copy-photo") && commandNamed("chat/copy-photo") ? { label: "Copy", shortcut: "mod+c", onSelect: () => runCommand("chat/copy-photo", untracked(frontWindow)) } : { role: "copy" }, { role: "paste" }, { role: "selectAll" }, LINE, ...item("chat/find"), ...item("chat/find-next"), ...item("chat/find-previous")],
    },
    {
      label: "View",
      by: ["appearance", "activity", "palette"],
      submenu: [
        ...item("tabs/side"), ...item("tabs/sidebar"), ...item("activity/show"), ...item("appearance/toggle", { label: "Dark Mode", checked: dark() }), LINE,
        ...item("chat/zoom-in"), ...item("chat/zoom-out"), ...item("chat/zoom-off"), LINE, { role: "toggleFullScreen" },
      ],
    },
    {
      label: "Chat",
      by: ["chat", "models", "context"],
      submenu: [
        ...["previous-message", "next-message", "page-up", "page-down", "top", "bottom"].flatMap((c) => item(`chat/${c}`)), LINE, ...item("chat/every-step"), LINE,
        ...item("chat/pin", { label: chat?.pinned ? "Unpin Chat" : "Pin Chat" }), ...item("chat/unread", { label: chat?.unread ? "Mark as Read" : "Mark as Unread" }), ...item("chat/read-all"), ...item("chat/copy-link"), ...item("chat/archive"), ...item("search/archived"), LINE,
        ...item("models/change"), ...item("context/compact"), ...item("chat/stop"),
      ],
    },
    {
      label: "Tab",
      by: ["tabs", "chat-list", "one-chat"],
      submenu: [
        ...item("tabs/next"), ...item("tabs/previous"), LINE, ...item("tabs/rename"), ...item("tabs/mute", { label: S.tab(w).muted ? "Unmute Tab" : "Mute Tab" }), LINE,
        ...item("tabs/move-left"), ...item("tabs/move-right"), ...item("tabs/to-window"),
        ...(S.oneSession() ? [] : [LINE, ...item("tabs/change-session"), ...item("tabs/rename-session")]),
      ],
    },
    {
      label: "Pane",
      by: ["panes"],
      submenu: [
        ...["split-right", "split-down", "split-left", "split-up", "split"].flatMap((c) => item(`panes/${c}`)), LINE,
        ...DIRS.flatMap((d) => item(`panes/focus-${d}`)), ...item("panes/next"), ...item("panes/previous"), LINE,
        ...DIRS.flatMap((d) => item(`panes/move-${d}`)), ...item("panes/to-tab"), LINE,
        ...item("panes/rename"), ...item("panes/zoom"), ...item("panes/float"), ...item("panes/balance"),
      ],
    },
    { label: "Window", submenu: [{ role: "minimize" }, { role: "zoom" }] },
    { label: "Help", submenu: [...item("tau/shortcuts"), LINE, { label: "tau on GitHub", onSelect: () => open(SITE) }, { label: "Report an Issue", onSelect: () => open(`${SITE}/issues/new`) }] },
  ];
  // An extension's own commands, which have no place above.
  const others = known().filter((c) => !c.hidden && !placed.has(c.name));
  const rest = others.filter((c) => !menus.some((m) => m.by?.includes(c.by)));
  return [
    ...menus.slice(0, 7).map((m) => ({ label: m.label, submenu: tidy([...m.submenu, ...(m.label === "tau" ? [] : [LINE, ...others.filter((c) => m.by?.includes(c.by)).flatMap((c) => item(c.name))])]) })),
    ...(rest.length ? [{ label: "Extensions", submenu: rest.flatMap((c) => item(c.name)) }] : []),
    ...menus.slice(7).map(({ label, submenu }) => ({ label, submenu: tidy(submenu) })),
  ];
}
const open = (url: string) => void openUrl(url).catch(() => {});
export const dockMenu = (): MenuItem[] => [...item("tabs/new"), ...item("tabs/new-window")];
