// Context menus.

import { chatOf, linkNamed } from "../server/link";
import { Menu as NativeMenu, type MenuItem } from "nsh/desktop";
import { keyOf, openPopup, windowOrigin } from "../commands";
import * as C from "../chat";
import { openSettings } from "../settings";
import * as S from "../state";
import * as X from "../transcript";

const rule: MenuItem = { type: "separator" };

export function tabMenu(w: string, id: string, at: { x: number; y: number }): Promise<void> {
  const t = S.session(w).tabs.find((x) => x.id === id);
  if (!t) {
    return Promise.resolve();
  }
  const tabs = S.session(w).tabs;
  const i = tabs.indexOf(t);
  const chat = C.soleChat(t);
  const others = S.workspace().sessions.filter((s) => s.id !== S.session(w).id);
  return NativeMenu.popup(
    [
      { label: "Rename Tab…", onSelect: () => openPopup(w, "renameTab", id) },
      { label: t.muted ? "Unmute Tab" : "Mute Tab", onSelect: () => S.toggleMute(w, id) },
      { label: C.isMarked(t) ? "Mark as Read" : "Mark as Unread", shortcut: keyOf("Mark as Unread"), onSelect: () => C.toggleUnread(w, id) },
      rule,
      { label: "Move Tab Left", shortcut: keyOf("Move Tab Left"), disabled: i === 0, onSelect: () => S.moveTabBy(w, id, -1) },
      { label: "Move Tab Right", shortcut: keyOf("Move Tab Right"), disabled: i === tabs.length - 1, onSelect: () => S.moveTabBy(w, id, 1) },
      ...(S.oneSession()
        ? []
        : [
            {
              label: "Move to Session",
              disabled: !others.some((s) => S.mayMove(id, s.id)),
              submenu: others.filter((s) => S.mayMove(id, s.id)).map((s) => ({ label: s.name, onSelect: () => S.moveTabToSession(id, s.id) })),
            },
          ]),
      { label: "Move into Current Tab", disabled: id === S.tab(w).id, onSelect: () => S.mergeTab(w, id) },
      { label: "Move to New Window", disabled: tabs.length < 2, onSelect: () => S.tabToWindow(w, id, { from: windowOrigin[w] }) },
      rule,
      ...(chat ? [{ label: "Copy Chat Link", onSelect: () => C.copyLink(t.views[t.focus]) }, { label: C.isArchived(t.views[t.focus]) ? "Unarchive Chat" : "Archive Chat", shortcut: keyOf("Archive Chat"), onSelect: () => C.archiveTab(w, t) }] : []),
      { label: "Close Tab", shortcut: keyOf("Close Tab"), disabled: tabs.length < 2 && !S.canClose(w), onSelect: () => S.closeTab(w, id) },
      { label: "Close Other Tabs", disabled: tabs.length < 2, onSelect: () => S.closeOtherTabs(w, id) },
    ],
    at,
  );
}

export function paneMenu(w: string, pane: string, at: { x: number; y: number }) {
  const on = (f: () => void) => () => {
    S.focus(w, pane);
    f();
  };
  void NativeMenu.popup(
    [
      { label: "Rename Pane…", onSelect: on(() => openPopup(w, "renamePane", pane)) },
      rule,
      { label: "Split Right", shortcut: keyOf("Split Pane Right"), onSelect: on(() => S.splitFocused(w, "right")) },
      { label: "Split Down", shortcut: keyOf("Split Pane Down"), onSelect: on(() => S.splitFocused(w, "down")) },
      rule,
      { label: S.floatOf(S.tab(w), pane) ? "Dock Pane" : "Float Pane", shortcut: keyOf("Float Pane"), onSelect: on(() => S.toggleFloat(w)) },
      { label: "Move to New Tab", disabled: S.allPanes(S.tab(w)).length < 2, onSelect: on(() => S.paneToTab(w)) },
      { label: S.tab(w).zoom === pane ? "Unzoom Pane" : "Zoom Pane", shortcut: keyOf("Zoom Pane"), onSelect: on(() => S.toggleZoom(w)) },
      rule,
      { label: "Show Every Step", checked: X.detailOf(pane) === "every", shortcut: keyOf("Show Every Step"), onSelect: () => X.toggleDetail(pane) },
      ...(chatOf(S.tab(w).views[pane]) ? [{ label: "Copy Chat Link", onSelect: () => C.copyLink(S.tab(w).views[pane]) }, { label: "Archive Chat", shortcut: keyOf("Archive Chat"), onSelect: on(() => C.archiveTab(w, S.tab(w))) }] : []),
      rule,
      { label: S.allPanes(S.tab(w)).length > 1 ? "Close Pane" : "Close Tab", shortcut: keyOf("Close Pane"), disabled: !S.canClose(w), onSelect: on(() => S.closeFocused(w)) },
    ],
    at,
  );
}

const serverItems = (w: string, host: string) => [
  { label: host, disabled: true },
  { label: "Rename Server…", onSelect: () => openPopup(w, "renameServer", host) },
  { label: "Remove Server…", onSelect: () => C.removeHost(w, host) },
];
export const serverMenu = (w: string, host: string, at: { x: number; y: number }) => linkNamed(host) && void NativeMenu.popup(serverItems(w, host), at);

export const sessionMenu = (w: string, id: string, at: { x: number; y: number }) => {
  const s = S.workspace().sessions.find((x) => x.id === id);
  void NativeMenu.popup(
    [
      { label: "New Tab", onSelect: () => S.newTabIn(w, id) },
      rule,
      { label: "Rename Session…", onSelect: () => (S.selectSession(w, id), openPopup(w, "renameSession")) },
      { label: "Close Session", disabled: !s || S.workspace().sessions.length < 2, onSelect: () => S.closeSession(w, id) },
    ],
    at,
  );
};

export function barMenu(w: string, at: { x: number; y: number }) {
  void NativeMenu.popup(
    [
      { label: "New Tab", shortcut: keyOf("New Tab"), onSelect: () => S.newTab(w) },
      rule,
      ...(S.oneSession()
        ? []
        : [
            { label: "Rename Session…", onSelect: () => openPopup(w, "renameSession") },
            { label: "Close Session", onSelect: () => S.closeSession(w) },
            rule,
            { label: "New Session", shortcut: keyOf("New Session"), onSelect: () => S.newSession(w, S.freshName()) },
          ]),
      { label: "Add Server…", onSelect: () => openSettings("add") },
      ...(linkNamed(S.session(w).host) ? [rule, ...serverItems(w, S.session(w).host)] : []),
      rule,
      {
        label: "Customize View",
        submenu: [
          { label: "Vertical Tabs", checked: S.style() === "sidebar", shortcut: keyOf("Toggle Vertical Tabs"), onSelect: S.toggleStyle },
        ],
      },
    ],
    at,
  );
}
