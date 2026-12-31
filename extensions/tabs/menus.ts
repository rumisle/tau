import { Menu, type MenuItem } from "nsh/desktop";
import { keysFor, openPopup, openSettings, runCommand } from "tau";
import * as S from "tau/workspace";
import { atSide, setSide } from "./state";

const rule: MenuItem = { type: "separator" };

export function tabMenu(w: string, id: string, at: { x: number; y: number }): Promise<void> {
  const t = S.session(w).tabs.find((x) => x.id === id);
  if (!t) return Promise.resolve();
  const tabs = S.session(w).tabs;
  const i = tabs.indexOf(t);
  const others = S.workspace().sessions.filter((s) => s.id !== S.session(w).id);
  const more = S.menuOf(S.allPanes(t).length === 1 ? t.pages[t.focus] : undefined, w);
  return Menu.popup(
    [
      { label: "Rename Tab…", onSelect: () => openPopup(w, "tabs.rename", id) },
      { label: t.muted ? "Unmute Tab" : "Mute Tab", onSelect: () => S.toggleMute(w, id) },
      rule,
      ...(more.length ? [...more, rule] : []),
      { label: "Move Tab Left", shortcut: keysFor("tabs/move-left"), disabled: i === 0, onSelect: () => S.moveTabBy(w, id, -1) },
      { label: "Move Tab Right", shortcut: keysFor("tabs/move-right"), disabled: i === tabs.length - 1, onSelect: () => S.moveTabBy(w, id, 1) },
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
      { label: "Move to New Window", disabled: tabs.length < 2, onSelect: () => S.tabToWindow(w, id, { from: S.windowOrigin[w] }) },
      rule,
      { label: "Close Tab", shortcut: keysFor("tabs/close"), disabled: tabs.length < 2 && !S.canClose(w), onSelect: () => S.closeTab(w, id) },
      { label: "Close Other Tabs", disabled: tabs.length < 2, onSelect: () => S.closeOtherTabs(w, id) },
    ],
    at,
  );
}

export const sessionMenu = (w: string, id: string, at: { x: number; y: number }) =>
  void Menu.popup(
    [
      { label: "New Tab", onSelect: () => S.newTabIn(w, id) },
      rule,
      { label: "Rename Session…", onSelect: () => (S.selectSession(w, id), openPopup(w, "tabs.session")) },
      { label: "Close Session", disabled: S.oneSession(), onSelect: () => S.closeSession(w, id) },
    ],
    at,
  );

export function barMenu(w: string, at: { x: number; y: number }) {
  void Menu.popup(
    [
      { label: "New Tab", shortcut: keysFor("tabs/new"), onSelect: () => S.newTab(w) },
      rule,
      ...(S.oneSession()
        ? []
        : [
            { label: "Rename Session…", onSelect: () => openPopup(w, "tabs.session") },
            { label: "Close Session", onSelect: () => S.closeSession(w) },
            rule,
            { label: "New Session", shortcut: keysFor("tabs/new-session"), onSelect: () => S.newSession(w, S.freshName()) },
          ]),
      { label: "Server Settings…", onSelect: () => openSettings("server") },
      { label: "Rename Server…", onSelect: () => runCommand("tau/rename-server", w) },
      { label: "Remove Server…", onSelect: () => runCommand("tau/remove-server", w) },
      rule,
      { label: "Customize View", submenu: [{ label: "Vertical Tabs", checked: atSide(), shortcut: keysFor("tabs/side"), onSelect: () => setSide(!atSide()) }] },
    ],
    at,
  );
}
