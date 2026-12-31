import { Menu, type MenuItem } from "nsh/desktop";
import { keysFor, openPopup } from "tau";
import * as S from "tau/workspace";

const rule: MenuItem = { type: "separator" };

export function paneMenu(w: string, pane: string, at: { x: number; y: number }) {
  const on = (f: () => void) => () => {
    S.focus(w, pane);
    f();
  };
  const more = S.menuOf(S.tab(w).pages[pane], w, pane);
  void Menu.popup(
    [
      { label: "Rename Pane…", onSelect: on(() => openPopup(w, "panes.rename", pane)) },
      rule,
      { label: "Split Right", shortcut: keysFor("panes/split-right"), onSelect: on(() => S.splitFocused(w, "right")) },
      { label: "Split Down", shortcut: keysFor("panes/split-down"), onSelect: on(() => S.splitFocused(w, "down")) },
      rule,
      { label: S.floatOf(S.tab(w), pane) ? "Dock Pane" : "Float Pane", shortcut: keysFor("panes/float"), onSelect: on(() => S.toggleFloat(w)) },
      { label: "Move to New Tab", disabled: S.allPanes(S.tab(w)).length < 2, onSelect: on(() => S.paneToTab(w)) },
      { label: S.tab(w).zoom === pane ? "Unzoom Pane" : "Zoom Pane", shortcut: keysFor("panes/zoom"), onSelect: on(() => S.toggleZoom(w)) },
      rule,
      ...(more.length ? [...more, rule] : []),
      { label: S.allPanes(S.tab(w)).length > 1 ? "Close Pane" : "Close Tab", shortcut: keysFor("panes/close"), disabled: !S.canClose(w), onSelect: on(() => S.closeFocused(w)) },
    ],
    at,
  );
}
