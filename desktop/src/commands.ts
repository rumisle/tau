// Every command, with its default keys. Shortcuts, the palette, the menus, tooltips and settings all read this list.

import { keymap, signal, untracked } from "nsh";
import { Window } from "nsh/desktop";
import * as C from "./chat";
import type { FileRef } from "./files";
import { openFind } from "./find";
import { canonical, recorded } from "./keys";
import { chatOf, linkNamed, links } from "./server/link";
import { ends, moves } from "./reading";
import { openSettings, pickServer } from "./settings";
import * as R from "./recent";
import * as S from "./state";
import * as X from "./transcript";
import { toggleDark } from "./theme";
import { checkForUpdates } from "./updates";
import { stopRun, writing } from "./ui/chat/Field";
import { setZoom, zoomBy } from "./zoom";

export type Popup = "switcher" | "palette" | "chats" | "archived" | "activity" | "renameTab" | "renamePane" | "renameSession" | "renameServer";
/** `target` is the tab or pane being renamed. */
export const popup = signal<{ w: string; kind: Popup; target?: string; closing?: boolean } | null>(null);
export const popupIn = (w: string) => (popup()?.w === w ? popup()!.kind : null);
export const openPopup = (w: string, kind: Popup, target?: string) =>
  popup.set(popupIn(w) === kind && popup()?.target === target && !popup()?.closing ? null : { w, kind, target });

export const SWITCHER_FADE = 70;
export function closePopup() {
  const p = popup();
  if (p?.kind !== "switcher") {
    popup.set(null);
    return;
  }
  if (!p.closing) {
    const closing = { ...p, closing: true };
    popup.set(closing);
    setTimeout(() => popup() === closing && popup.set(null), SWITCHER_FADE);
  }
}

export const photo = signal<{ w: string; view: string; files: FileRef[]; at: number } | null>(null);
const CLOSES = new Set(["Close Pane", "Close Tab"]);
/** With a photo open, any command closes it first, and Close closes nothing else. */
export function runIn(c: Command, w: string) {
  const covered = untracked(photo)?.w === w;
  if (covered) photo.set(null);
  // Its key opens a tab while there is one session; the palette still makes a session.
  if (c.label === "New Session" && untracked(S.oneSession)) S.newTab(w);
  else if (!covered || !CLOSES.has(c.label)) c.run(w);
}

export const picking = signal<string | undefined>(undefined);

export const windowOrigin: Record<string, { x: number; y: number }> = {};

export interface Command {
  label: string;
  keys: string[];
  hidden?: true;
  run: (w: string) => void;
  can?: (w: string) => boolean;
  more?: boolean;
  /** Repeats while its key is held, and does nothing under a popup. */
  scrolls?: true;
  finds?: string;
  group?: "Pane";
}

const viewOf = (w: string) => S.tab(w).views[S.tab(w).focus] ?? "";
const chat = (w: string) => !!chatOf(viewOf(w));
const said = (w: string) => S.viewOf(S.tab(w), S.tab(w).focus)?.kind !== "new";
const panes = (w: string) => S.allPanes(S.tab(w)).length > 1;
const tabs = (w: string) => S.session(w).tabs.length > 1;

const dirs = ["left", "right", "up", "down"] as const;
const Dir = { left: "Left", right: "Right", up: "Up", down: "Down" };

export const COMMANDS: Command[] = [
  { label: "Command Palette…", keys: ["mod+shift+p"], run: (w) => openPopup(w, "palette"), hidden: true },
  { label: "Search Chats…", keys: ["mod+p"], run: (w) => openPopup(w, "chats"), more: true },
  { label: "Change Session…", keys: ["mod+k"], run: (w) => openPopup(w, "switcher"), more: true },
  { label: "Show Activity", keys: ["mod+."], run: (w) => openPopup(w, "activity") },
  { label: "New Session", keys: ["mod+n"], run: (w) => S.newSession(w, S.freshName()) },
  { label: "Rename Session…", keys: [], run: (w) => openPopup(w, "renameSession"), more: true },
  { label: "Close Session", keys: [], can: (w) => !!w && S.workspace().sessions.length > 1, run: (w) => S.closeSession(w) },
  { label: "Rename Tab…", keys: [], run: (w) => openPopup(w, "renameTab", S.tab(w).id), more: true },
  { label: "Mute Tab", keys: [], run: (w) => S.toggleMute(w, S.tab(w).id) },
  { label: "Mark as Unread", keys: ["alt+mod+u"], can: said, run: (w) => C.toggleUnread(w, S.tab(w).id) },
  { label: "Mark All as Read", keys: [], run: () => links().forEach((l) => l.readAll()), finds: "Clear Unread" },
  { label: "Move Tab Left", keys: ["ctrl+shift+pageup"], can: tabs, run: (w) => S.moveTabBy(w, S.tab(w).id, -1) },
  { label: "Move Tab Right", keys: ["ctrl+shift+pagedown"], can: tabs, run: (w) => S.moveTabBy(w, S.tab(w).id, 1) },
  { label: "Rename Pane…", keys: [], run: (w) => openPopup(w, "renamePane", S.tab(w).focus), more: true, group: "Pane" },
  { label: "Add Server…", keys: [], run: () => openSettings("add") },
  { label: "Keyboard Shortcuts…", keys: [], run: () => openSettings("shortcuts"), finds: "Help Keys Hotkeys" },
  { label: "Settings…", keys: ["mod+,"], run: (w) => (pickServer(S.session(w).host), openSettings()), finds: "Preferences Theme Appearance" },
  { label: "Check for Updates…", keys: [], run: () => void checkForUpdates(), finds: "Upgrade Version Relaunch" },
  { label: "Rename Server…", keys: [], run: (w) => linkNamed(S.session(w).host) && openPopup(w, "renameServer", S.session(w).host), can: (w) => !!linkNamed(S.session(w).host), more: true },
  { label: "Remove Server…", keys: [], run: (w) => void C.removeHost(w, S.session(w).host), can: (w) => !!linkNamed(S.session(w).host), more: true },
  { label: "New Tab", keys: ["mod+t"], run: S.newTab, finds: "New Chat" },
  { label: "Close Tab", keys: ["alt+mod+w"], run: (w) => S.closeTab(w) },
  { label: "Close Other Tabs", keys: [], can: tabs, run: (w) => S.closeOtherTabs(w) },
  { label: "Pin Chat", keys: [], can: chat, run: (w) => C.togglePin(S.tab(w).views[S.tab(w).focus] ?? ""), finds: "Unpin Favorite Star", group: "Pane" },
  { label: "Archive Chat", keys: ["shift+mod+a"], can: chat, run: (w) => C.archiveTab(w, S.tab(w)), finds: "Delete Chat" },
  { label: "Copy Chat Link", keys: [], can: chat, run: (w) => C.copyLink(S.tab(w).views[S.tab(w).focus] ?? ""), group: "Pane" },
  { label: "Archived Chats…", keys: [], run: (w) => openPopup(w, "archived"), more: true },
  { label: "Change Model…", keys: ["shift+mod+m"], run: (w) => picking.set(S.tab(w).views[S.tab(w).focus]), more: true, group: "Pane", finds: "Thinking" },
  { label: "Compact Context", keys: [], can: said, run: (w) => C.compact(S.tab(w).views[S.tab(w).focus] ?? ""), group: "Pane" },
  { label: "Next Tab", keys: ["ctrl+tab"], can: tabs, run: (w) => R.stepTab(w, 1) },
  { label: "Previous Tab", keys: ["ctrl+shift+tab"], can: tabs, run: (w) => R.stepTab(w, -1) },
  { label: "New Window", keys: ["mod+shift+n"], run: (w) => S.newWindow(w, windowOrigin[w]) },
  { label: "Move Tab to New Window", keys: [], run: (w) => S.tabToWindow(w, undefined, { from: windowOrigin[w] }), can: (w) => S.session(w).tabs.length > 1 },
  { label: "Split Pane Right", keys: ["mod+d"], run: (w) => S.splitFocused(w, "right"), group: "Pane" },
  { label: "Split Pane Down", keys: ["mod+shift+d"], run: (w) => S.splitFocused(w, "down"), group: "Pane" },
  { label: "Split Pane Left", keys: ["mod+shift+left"], run: (w) => S.splitFocused(w, "left"), group: "Pane" },
  { label: "Split Pane Up", keys: ["mod+shift+up"], run: (w) => S.splitFocused(w, "up"), group: "Pane" },
  { label: "Split Pane Best Fit", keys: ["mod+enter"], run: (w) => S.splitFocused(w, "auto"), group: "Pane" },
  ...dirs.map((d) => ({ label: `Focus Pane ${Dir[d]}`, keys: [`alt+mod+${d}`], run: (w: string) => S.focusDir(w, d), can: panes, group: "Pane" as const })),
  { label: "Focus Next Pane", keys: ["mod+]"], can: panes, run: (w) => S.focusStep(w, 1), group: "Pane" },
  { label: "Focus Previous Pane", keys: ["mod+["], can: panes, run: (w) => S.focusStep(w, -1), group: "Pane" },
  ...dirs.map((d) => ({
    label: `Move Pane ${Dir[d]}`,
    keys: [`alt+shift+mod+${d}`],
    run: (w: string) => S.moveFocused(w, d),
    can: panes,
    group: "Pane" as const,
  })),
  { label: "Zoom Pane", keys: ["mod+shift+enter"], can: S.canZoom, run: S.toggleZoom, group: "Pane" },
  // A chord, so a stray key cannot end an hour's work.
  { label: "Stop", keys: ["shift+escape"], can: (w) => !!X.runningTurn(viewOf(w)), run: (w) => stopRun(S.tab(w).views[S.tab(w).focus] ?? ""), group: "Pane" },
  { label: "Show Every Step", keys: ["mod+shift+e"], can: said, run: (w) => X.toggleDetail(S.tab(w).focus), group: "Pane" },
  { label: "Find in Chat…", keys: ["mod+f"], can: (w) => X.isServer(viewOf(w)), run: (w) => X.isServer(S.tab(w).views[S.tab(w).focus] ?? "") && openFind(S.tab(w).focus), more: true, group: "Pane" },
  { label: "Previous Message", keys: ["mod+pageup"], can: said, run: (w) => moves.get(S.tab(w).focus)?.message(-1), scrolls: true, group: "Pane" },
  { label: "Next Message", keys: ["mod+pagedown"], can: said, run: (w) => moves.get(S.tab(w).focus)?.message(1), scrolls: true, group: "Pane" },
  { label: "Scroll Page Up", keys: ["pageup"], can: said, run: (w) => moves.get(S.tab(w).focus)?.page(-1), scrolls: true, group: "Pane" },
  { label: "Scroll Page Down", keys: ["pagedown"], can: said, run: (w) => moves.get(S.tab(w).focus)?.page(1), scrolls: true, group: "Pane" },
  { label: "Scroll to Top", keys: ["home"], can: said, run: (w) => moves.get(S.tab(w).focus)?.top(), scrolls: true, group: "Pane" },
  { label: "Scroll to Bottom", keys: ["end"], can: said, run: (w) => ends.get(S.tab(w).focus)?.(), scrolls: true, group: "Pane" },
  { label: "Move Pane to New Tab", keys: [], can: panes, run: S.paneToTab, group: "Pane" },
  { label: "Balance Panes", keys: [], can: panes, run: S.balance, group: "Pane" },
  { label: "Float Pane", keys: ["alt+mod+enter"], can: panes, run: S.toggleFloat, group: "Pane" },
  { label: "Close Pane", keys: ["mod+w"], run: (w) => (S.canClose(w) ? S.closeFocused(w) : Window.get(w)?.close()), group: "Pane" },
  { label: "Zoom In", keys: ["mod+plus", "mod+shift+plus"], run: () => zoomBy(1) },
  { label: "Zoom Out", keys: ["mod+minus"], run: () => zoomBy(-1) },
  { label: "Actual Size", keys: ["mod+0"], run: () => setZoom(1) },
  { label: "Undo Close", keys: ["mod+shift+t"], run: S.undoClose, finds: "Reopen Closed Tab" },
  { label: "Toggle Dark Mode", keys: [], run: toggleDark, finds: "Light Mode Appearance" },
  { label: "Toggle Vertical Tabs", keys: ["mod+shift+s"], run: S.toggleStyle },
  { label: "Toggle Sidebar", keys: ["mod+/"], run: S.toggleSidebar },
];

export const keysFor = (c: Command): string[] => {
  const mine = recorded()[c.label];
  return mine === undefined ? c.keys : mine ? [mine] : [];
};
export const keyOf = (label: string) => keysFor(COMMANDS.find((c) => c.label === label)!)[0] as string | undefined;
export const hintOf = (label: string) => {
  const key = keyOf(label);
  return key && keymap.label(key);
};
export const usedBy = (keystroke: string) => COMMANDS.find((c) => keysFor(c).some((k) => canonical(k) === canonical(keystroke)));
