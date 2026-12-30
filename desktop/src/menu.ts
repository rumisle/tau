// The menu bar. Commands act on the window last in front.

import { effect, openUrl, signal, untracked } from "nsh";
import { Menu, type MenuItem, Window } from "nsh/desktop";
import { type Command, COMMANDS, keysFor, photo, runIn } from "./commands";
import * as C from "./chat";
import { findOf, step } from "./find";
import { focusedWindows } from "./server/link";
import { openSettings } from "./settings";
import * as S from "./state";
import { dark } from "./theme";
import { copyPhoto } from "./taking";
import { ready, relaunch } from "./updates";

const SITE = "https://github.com/rumisle/tau";

let lately = "main";
function front() {
  lately = focusedWindows().at(-1) ?? lately;
  return S.workspace().windows.find((x) => x.id === lately)?.id ?? S.workspace().windows[0].id;
}

/** While a shortcut is being recorded, the menu must not take its keys. */
export const recording = signal(false);

const LINE: MenuItem = { type: "separator" };
/** Text fields need these keys, and showing them in the menu would take them away. */
const SELECTS = /^(mod\+shift|shift\+mod)\+(left|right|up|down)$/;
/** In the menu, these would also scroll the chat from another window's field. */
const BARE = /^(pageup|pagedown|home|end)$/;

const shown = () => S.tab(front()).views[S.tab(front()).focus] ?? "";
const at = (label: string): Command => {
  const c = COMMANDS.find((c) => c.label === label);
  if (!c) throw new Error(`No command ${label}`);
  return c;
};
function item(label: string, more: Extract<MenuItem, { label?: string }> = {}): MenuItem {
  const c = at(label);
  const key = keysFor(c)[0];
  return {
    label,
    disabled: c.can && !c.can(front()),
    shortcut: key && !recording() && !SELECTS.test(key) && !BARE.test(key) ? key : undefined,
    onSelect: () => {
      const w = front();
      S.toFront(w);
      runIn(c, w);
    },
    ...more,
  };
}

const PANE = ["Split Pane Right", "Split Pane Down", "Split Pane Left", "Split Pane Up", "Split Pane Best Fit"];
const DIRS = ["Left", "Right", "Up", "Down"];

export function menuBar(): MenuItem[] {
  const w = front();
  const several = S.allPanes(S.tab(w)).length > 1;
  const settingsInFront = () => !!Window.get("settings")?.state()?.focused;
  return [
    {
      label: "tau",
      submenu: [{ role: "about" }, item("Check for Updates…", ready() ? { label: "Relaunch to Update", onSelect: relaunch } : {}), LINE, item("Settings…"), LINE, { role: "hide" }, { role: "hideOthers" }, { role: "showAll" }, LINE, { role: "quit" }],
    },
    {
      label: "File",
      submenu: [
        item("New Tab"),
        item("New Window"),
        ...(S.oneSession() ? [] : [item("New Session")]),
        LINE,
        item("Search Chats…"),
        item("Command Palette…"),
        LINE,
        // With the settings in front, Close closes them.
        item("Close Pane", { label: several ? "Close Pane" : "Close", onSelect: () => (untracked(settingsInFront) ? Window.get("settings")?.close() : runIn(at("Close Pane"), front())) }),
        item("Close Tab"),
        item("Close Other Tabs", { disabled: S.session(w).tabs.length < 2 }),
        ...(S.oneSession() ? [] : [item("Close Session")]),
        item("Undo Close"),
        LINE,
        item("Add Server…"),
        item("Rename Server…"),
        item("Remove Server…"),
      ],
    },
    {
      label: "Edit",
      submenu: [
        { role: "undo" },
        { role: "redo" },
        LINE,
        { role: "cut" },
        photo() ? { label: "Copy", shortcut: "mod+c", onSelect: () => copyPhoto(photo()!.files[photo()!.at], photo()!.view) } : { role: "copy" },
        { role: "paste" },
        { role: "selectAll" },
        LINE,
        item("Find in Chat…"),
        { label: "Find Next", disabled: !findOf(S.tab(front()).focus), shortcut: recording() ? undefined : "mod+g", onSelect: () => step(S.tab(front()).focus, 1) },
        { label: "Find Previous", disabled: !findOf(S.tab(front()).focus), shortcut: recording() ? undefined : "mod+shift+g", onSelect: () => step(S.tab(front()).focus, -1) },
      ],
    },
    {
      label: "View",
      submenu: [
        item("Toggle Vertical Tabs", { label: "Vertical Tabs", checked: S.style() === "sidebar" }),
        item("Toggle Sidebar", { label: S.sidebarShown() ? "Hide Sidebar" : "Show Sidebar", disabled: S.style() !== "sidebar" }),
        item("Show Activity"),
        item("Toggle Dark Mode", { label: "Dark Mode", checked: dark() }),
        LINE,
        item("Zoom In"),
        item("Zoom Out"),
        item("Actual Size"),
        LINE,
        { role: "toggleFullScreen" },
      ],
    },
    {
      label: "Chat",
      submenu: [item("Previous Message"), item("Next Message"), item("Scroll Page Up"), item("Scroll Page Down"), item("Scroll to Top"), item("Scroll to Bottom"), LINE, item("Show Every Step"), LINE, item("Pin Chat", { label: C.isPinned(shown()) ? "Unpin Chat" : "Pin Chat" }), item("Mark as Unread", { label: C.isMarked(S.tab(front())) ? "Mark as Read" : "Mark as Unread" }), item("Mark All as Read"), item("Copy Chat Link"), item("Archive Chat"), item("Archived Chats…"), LINE, item("Change Model…"), item("Compact Context"), item("Stop")],
    },
    {
      label: "Tab",
      submenu: [
        item("Next Tab"),
        item("Previous Tab"),
        LINE,
        item("Rename Tab…"),
        item("Mute Tab", { label: S.tab(w).muted ? "Unmute Tab" : "Mute Tab" }),
        LINE,
        item("Move Tab Left"),
        item("Move Tab Right"),
        item("Move Tab to New Window"),
        ...(S.oneSession() ? [] : [LINE, item("Change Session…"), item("Rename Session…")]),
      ],
    },
    {
      label: "Pane",
      submenu: [
        ...PANE.map((l) => item(l)),
        LINE,
        ...DIRS.map((d) => item(`Focus Pane ${d}`, { disabled: !several })),
        item("Focus Next Pane", { disabled: !several }),
        item("Focus Previous Pane", { disabled: !several }),
        LINE,
        ...DIRS.map((d) => item(`Move Pane ${d}`, { disabled: !several })),
        item("Move Pane to New Tab", { disabled: !several }),
        LINE,
        item("Rename Pane…"),
        item("Zoom Pane", { disabled: !several }),
        item("Float Pane", { disabled: !several }),
        item("Balance Panes", { disabled: !several }),
      ],
    },
    { label: "Window", submenu: [{ role: "minimize" }, { role: "zoom" }] },
    {
      label: "Help",
      submenu: [
        item("Keyboard Shortcuts…"),
        LINE,
        { label: "tau on GitHub", onSelect: () => void openUrl(SITE) },
        { label: "Report an Issue", onSelect: () => void openUrl(`${SITE}/issues/new`) },
      ],
    },
  ];
}

export function keepMenu() {
  effect(() => Menu.setApplicationMenu(menuBar()));
  effect(() => Menu.setDockMenu([item("New Tab"), item("New Window")]));
}
