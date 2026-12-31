import { View } from "nsh";
import { type Command, commands, extension, hintFor, listings, openPopup, over, server, settingsGroups, setupSteps, shells } from "tau";
import { Choose, Picture, Row, Sketch } from "tau/settings";
import * as S from "tau/workspace";
import { Layout } from "./Layout";
import { Popups } from "./Popups";
import { order, setOrder, stepTab } from "./recent";
import { Side } from "./Side";
import { atSide, setSide, toggleSidebar } from "./state";

const many = (w: string) => S.session(w).tabs.length > 1;

const COMMANDS: Command[] = [
  { id: "new", title: "New Tab", order: 21, keys: "mod+t", finds: "New Chat", run: (w) => S.newTab(w) },
  { id: "close", title: "Close Tab", order: 22, keys: "alt+mod+w", run: (w) => S.closeTab(w) },
  { id: "close-others", title: "Close Other Tabs", order: 23, can: many, run: (w) => S.closeOtherTabs(w) },
  { id: "next", title: "Next Tab", order: 30, keys: "ctrl+tab", can: many, run: (w) => stepTab(w, 1) },
  { id: "previous", title: "Previous Tab", order: 31, keys: "ctrl+shift+tab", can: many, run: (w) => stepTab(w, -1) },
  { id: "rename", title: "Rename Tab…", order: 8, more: true, run: (w) => openPopup(w, "tabs.rename", S.tab(w).id) },
  { id: "mute", title: "Mute Tab", order: 9, run: (w) => S.toggleMute(w, S.tab(w).id) },
  { id: "move-left", title: "Move Tab Left", order: 12, keys: "ctrl+shift+pageup", can: many, run: (w) => S.moveTabBy(w, S.tab(w).id, -1) },
  { id: "move-right", title: "Move Tab Right", order: 13, keys: "ctrl+shift+pagedown", can: many, run: (w) => S.moveTabBy(w, S.tab(w).id, 1) },
  ...Array.from({ length: 9 }, (_, i): Command => ({ id: `go-${i + 1}`, title: i < 8 ? `Go to Tab ${i + 1}` : "Go to Last Tab", keys: `mod+${i + 1}`, hidden: true, run: (w) => S.selectTab(w, i < 8 ? i : Number.POSITIVE_INFINITY) })),
  // While there is one session, the app does not speak of sessions: its key opens a tab.
  { id: "new-session", title: "New Session", order: 5, keys: "mod+n", run: (w) => S.newSession(w, S.freshName()), onKey: () => (S.oneSession() ? (w) => S.newTab(w) : undefined) },
  { id: "change-session", title: "Change Session…", order: 3, keys: "mod+k", more: true, run: (w) => openPopup(w, "tabs.sessions") },
  { id: "rename-session", title: "Rename Session…", order: 6, more: true, run: (w) => openPopup(w, "tabs.session") },
  { id: "close-session", title: "Close Session", order: 7, can: () => !S.oneSession(), run: (w) => S.closeSession(w) },
  { id: "new-window", title: "New Window", order: 32, keys: "mod+shift+n", run: (w) => S.newWindow(w, S.windowOrigin[w]) },
  { id: "to-window", title: "Move Tab to New Window", order: 33, can: many, run: (w) => S.tabToWindow(w, undefined, { from: S.windowOrigin[w] }) },
  { id: "side", title: "Toggle Vertical Tabs", order: 62, keys: "mod+shift+s", run: () => setSide(!atSide()) },
  { id: "sidebar", title: "Toggle Sidebar", order: 63, keys: "mod+/", can: atSide, run: toggleSidebar },
];

export default extension((tau) => {
  tau.add(shells, { Draw: () => <Layout /> });
  for (const c of COMMANDS) tau.add(commands, c);
  tau.add(over, () => <Popups />);
  tau.add(listings, {
    label: "Tabs",
    items: (w) => S.workspace().sessions.flatMap((s) => s.tabs.map((t) => ({ title: S.tabTitle(t), icon: S.iconOf(S.faceOf(t)), panes: S.allPanes(t).length, detail: S.oneSession() ? (server()?.name() ?? "") : s.name, checked: S.tab(w).id === t.id, run: (w: string) => S.show(w, s.id, t.id) }))),
  });
  tau.add(listings, { label: "Sessions", items: (w) => (S.oneSession() ? [] : S.workspace().sessions.map((s) => ({ title: s.name, icon: "server" as const, checked: S.session(w).id === s.id, run: (w: string) => S.selectSession(w, s.id) }))) });
  tau.add(setupSteps, { id: "tabs", order: 2, Draw: (props) => <Side focused={props.focused} onNext={props.onNext} /> });
  tau.add(settingsGroups, {
    page: "general",
    title: "Appearance",
    beside: "Tab layout",
    order: 1.1,
    finds: ["Tab Layout", "Vertical Tabs"],
    Draw: () => (
      <View style={{ gap: 4 }} class="flex-row">
        <Picture label="Top" on={!atSide()} onPress={() => setSide(false)}><Sketch tabs="tabs" /></Picture>
        <Picture label="Sidebar" on={atSide()} onPress={() => setSide(true)}><Sketch tabs="sidebar" /></Picture>
      </View>
    ),
  });
  tau.add(settingsGroups, {
    page: "general",
    title: "Tabs",
    order: 2,
    finds: ["Next Tab"],
    Draw: () => (
      <Row label={`${hintFor("tabs/next") ?? "Next Tab"} goes to`}>
        <Choose label="Next Tab goes to" of={[{ value: "bar" as const, label: "The next tab" }, { value: "used" as const, label: "The last used tab" }]} value={order()} onPick={setOrder} />
      </Row>
    ),
  });
});
