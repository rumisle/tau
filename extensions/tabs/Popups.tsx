// The names of tabs and sessions, and the list of sessions.

import { keymap, signal } from "nsh";
import { currentWindow } from "nsh/desktop";
import { closePopup, hintFor, openSettings, popupIn, server } from "tau";
import { type Entry, filter, Menu, Rename } from "tau/menu";
import * as S from "tau/workspace";

const FADE = 70;

function Switcher() {
  const w = S.here();
  const closing = signal(false);
  const close = () => {
    if (closing()) return;
    closing.set(true);
    setTimeout(closePopup, FADE);
  };
  const entries = (): Entry[] => [
    { kind: "section", label: server()?.name() ?? "tau", icon: "server", act: S.oneSession() ? undefined : { label: "New Session", icon: "newSession", run: () => S.newSession(w, S.freshName()) } },
    ...S.workspace().sessions.map((s, i): Entry => ({
      kind: "item",
      label: s.name,
      checked: s.id === S.session(w).id,
      shortcut: i < 9 ? keymap.label(`mod+${i + 1}`) : undefined,
      run: () => S.selectSession(w, s.id),
    })),
    { kind: "rule" },
    { kind: "item", label: "New Session", icon: "newSession", shortcut: S.oneSession() ? undefined : hintFor("tabs/new-session"), run: () => S.newSession(w, S.freshName()) },
    { kind: "rule" },
    { kind: "item", label: "Server Settings…", icon: "globe", run: () => openSettings("server") },
  ];
  keymap.bind(Object.fromEntries(S.workspace().sessions.slice(0, 9).map((s, i) => [`mod+${i + 1}`, () => (close(), S.selectSession(w, s.id))])), { when: "always", overFocused: true });
  return (
    <Menu
      entries={(q) => {
        const found = filter(entries(), q);
        const name = q.trim();
        return found.length || !name ? found : [{ kind: "item", label: `New Session “${name}”`, icon: "newSession", run: () => S.newSession(w, name) }];
      }}
      placeholder="Filter or create"
      marks
      left={82}
      top={44}
      width={240}
      onClose={close}
      closing={closing}
      fade={FADE}
    />
  );
}

export function Popups() {
  const w = currentWindow().id;
  const tab = () => S.session(w).tabs.find((t) => t.id === popupIn(w, "tabs.rename")?.target);
  /** The page of a tab with nothing else in it: its name is the tab's, on every device. */
  const sole = (t: S.Tab) => (S.allPanes(t).length === 1 ? S.renamerOf(t.pages[t.focus]) : undefined);
  return (
    <>
      <If when={popupIn(w, "tabs.sessions")}><Switcher /></If>
      <If when={tab()}>
        {(t) => (
          <Rename
            current={() => S.tabTitle(t())}
            restore={t().title ? "Restore Default Title" : undefined}
            onRename={(name) => (name && sole(t()) ? sole(t())!(name) : S.renameTab(w, t().id, name))}
          />
        )}
      </If>
      <If when={popupIn(w, "tabs.session")}>
        <Rename current={() => S.session(w).name} hint="Session name" onRename={(name) => name && S.renameSession(w, name)} />
      </If>
    </>
  );
}
