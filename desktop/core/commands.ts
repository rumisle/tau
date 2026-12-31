// What can be done, by name and by key. Whoever shows commands (the palette, a menu) reads them here.

import { computed, effect, keymap, signal, Storage, untracked } from "nsh";
import type { IconName } from "./ui/Icon";
import { slot } from "./contract";
import { closePopup, openPopup, popup } from "./ui/popup";
import { askToRemove, SERVER_NAME, server } from "./server/server";
import { openSettings } from "./settings/places";
import { all, extensions, guarded, inside, isOn, titleOf, turn } from "./extensions/extension";
import { chooseShell } from "./windows/window";
import { isList, isText, stored } from "./stored";

export interface Command {
  /** Its own within the extension, for good: a shortcut the user chose goes by it. */
  id: string;
  title: string;
  /** The shortcut it has until the user chooses one, such as "shift+mod+p"; `mod` is Command, or Ctrl on Windows. */
  keys?: string;
  /** `w`: the window it is run in. */
  run: (w: string) => void;
  /** Left out while it is not possible. */
  can?: (w: string) => boolean;
  /** Only a shortcut, as there are many of a kind. */
  hidden?: true;
  /** Its place where commands are listed: the lower come first, and those without one last, by extension. */
  order?: number;
  /** It is about the pane in use, and is listed with such. */
  pane?: true;
  /** Listed only when words find it. */
  quiet?: true;
  /** What its shortcut does now, if that is something else. */
  onKey?: (w: string) => ((w: string) => void) | undefined;
  /** It goes on while its key is held, as scrolling does, and does nothing under a popup. */
  repeats?: true;
  /** Other words that find it. */
  finds?: string;
  /** It opens something to choose in. */
  more?: true;
}
export const commands = slot<Command>("tau.commands");
/** What else the palette finds, under a heading, such as the tabs there are. */
export interface Listing {
  label: string;
  items: (w: string) => Listed[];
}
export interface Listed {
  title: string;
  icon?: IconName;
  /** A second line, such as where it is. */
  detail?: string;
  /** How many panes its icon shows. */
  panes?: number;
  checked?: boolean;
  run: (w: string) => void;
}
export const listings = slot<Listing>("tau.listings");

const OWN: Command[] = [
  { id: "settings", title: "Settings…", order: 17, keys: "mod+,", finds: "Preferences Theme Appearance", run: () => openSettings() },
  { id: "rename-server", title: "Rename Server…", order: 19, finds: "Server Name", more: true, can: () => !!server(), run: (w) => openPopup(w, SERVER_NAME) },
  { id: "remove-server", title: "Remove Server…", order: 20, finds: "Disconnect Server", more: true, can: () => !!server(), run: () => void askToRemove() },
  { id: "shortcuts", title: "Keyboard Shortcuts…", order: 16, finds: "Help Keys Hotkeys", run: () => openSettings("shortcuts") },
];

const NAMES: Record<string, string> = { cmd: "mod", command: "mod", meta: "mod", control: "ctrl", option: "alt" };
const ORDER = ["ctrl", "alt", "shift", "mod"];
/** One way to write each shortcut, so that two can be compared. */
function canonical(keys: string) {
  const parts = keys.toLowerCase().split("+").map((p) => NAMES[p] ?? p);
  const key = parts.pop()!;
  return [...ORDER.filter((m) => parts.includes(m)), key].join("+");
}

/** An extension may write one that is none, or that the system keeps for itself. */
function fit(keys: string) {
  try {
    keymap.bind(keys, () => {})();
    return true;
  } catch {
    return false;
  }
}

/** The shortcuts the user chose, by `extension/command`, the latest last. "" is none. */
const chosen = signal<[string, string][]>([]);
const KEY = "shortcuts";
export async function loadShortcuts() {
  chosen.set((await stored<[string, string][]>(KEY, isList((x) => isList(isText)(x) && (x as string[]).length === 2))) ?? []);
}
/** Those from the app before this one go by a command's title, until the commands are there to know their names. */
export function nameShortcuts() {
  if (!untracked(chosen).some(([n]) => n.startsWith("="))) return;
  chosen.set(untracked(chosen).flatMap(([n, keys]): [string, string][] => {
    const c = n.startsWith("=") ? untracked(known).find((c) => c.title === n.slice(1)) : undefined;
    return n.startsWith("=") ? (c ? [[c.name, keys && canonical(keys)]] : []) : [[n, keys]];
  }));
  void Storage.setItem(KEY, JSON.stringify(untracked(chosen)));
}
/** Without `keys`, back to the command's own. */
export function choose(name: string, keys?: string) {
  const rest = untracked(chosen).filter(([n]) => n !== name);
  chosen.set(keys === undefined ? rest : [...rest, [name, keys && canonical(keys)]]);
  void Storage.setItem(KEY, JSON.stringify(untracked(chosen)));
}

export const chosenAny = () => chosen().length > 0;
export function forgetChosen() {
  chosen.set([]);
  void Storage.setItem(KEY, "[]");
}
/** While a shortcut is recorded, the menu bar must not take its keys. */
export const recording = signal(false);

export interface Known extends Command {
  /** The shortcut it comes with. */
  own?: string;
  /** `extension/command` */
  name: string;
  by: string;
  isChosen: boolean;
  /** Another command that has the same shortcut, and gets it. */
  loses?: string;
}
/** Every command, with the shortcut it has now. Of two with the same one, the user's choice gets it, the latest first.
 * Without any, the extension installed first. */
const LAST = 10_000;
export const known = computed((): Known[] => {
  const mine = new Map(chosen());
  const here = [...inside(commands).map((x) => ({ by: x.by, thing: guarded(x) })), ...OWN.map((thing) => ({ by: "tau", thing }))].map((x): Known => {
    const name = `${x.by}/${x.thing.id}`;
    const keys = mine.get(name) ?? (x.thing.keys && fit(x.thing.keys) && canonical(x.thing.keys));
    return { ...x.thing, name, by: x.by, own: x.thing.keys, keys: keys || undefined, isChosen: mine.has(name) };
  });
  const rank = (c: Known) => (c.isChosen ? chosen().findIndex(([n]) => n === c.name) : -1);
  for (const c of here) {
    const winner = c.keys && here.filter((o) => o.keys === c.keys).reduce((a, b) => (rank(b) > rank(a) ? b : a));
    if (winner && winner !== c) c.loses = `${titleOf(winner.by)} has ${keymap.label(c.keys!)}`;
  }
  return here.sort((a, b) => (a.order ?? LAST) - (b.order ?? LAST));
});
const names = computed(() => new Map(known().map((c) => [c.name, c])));
/** One by its name, `extension/command`, if its extension is on. */
export const commandNamed = (name: string) => names().get(name);

/** The shortcut of a command, by `extension/command`: as a menu takes it, and in the system's signs. */
export const keysFor = (name: string) => {
  const c = commandNamed(name);
  return c?.loses ? undefined : c?.keys;
};
export const hintFor = (name: string) => {
  const keys = keysFor(name);
  return keys && keymap.label(keys);
};
/** What covers the window for a while, such as a photo, hears of a command first. It says whether it took it. */
export const covers = slot<(command: string, w: string) => boolean>("tau.covers");
function instead(name: string, w: string, byKey?: true) {
  const c = untracked(names).get(name);
  if (c && !untracked(() => all(covers).some((f) => f(name, w)))) ((byKey && untracked(() => c.onKey?.(w))) || c.run)(w);
}
/** Runs one, if it is there. */
export function runCommand(name: string, w: string) {
  const c = untracked(names).get(name);
  if (c && (!c.can || c.can(w))) instead(name, w);
}

/** All that can be done now in this window, and turning each extension on or off. */
export const listed = (w: string): Omit<Command, "id">[] => [
  ...known().filter((c) => !c.hidden && (!c.can || c.can(w))).map((c) => ({ ...c, keys: c.loses || c.onKey?.(w) ? undefined : c.keys, run: (w: string) => instead(c.name, w) })),
  ...extensions()
    .filter((x) => !x.always && !(x.shell && isOn(x.id)))
    .map((x) => (x.shell ? { title: `Use ${x.title}`, quiet: true as const, run: () => chooseShell(x.id) } : { title: `Turn ${isOn(x.id) ? "Off" : "On"} ${x.title}`, quiet: true as const, run: () => turn(x.id, !isOn(x.id)) })),
];

/** Called once per window. */
export function bindKeys(w: string) {
  effect(() => {
    const all = known().filter((c) => c.keys && !c.loses);
    // NSH gives a text field every key that could edit text. Only selecting to the end of a line or of the text is left
    // to it.
    const run = (c: Known) => () => {
      const under = untracked(popup);
      if ((under && c.repeats) || (c.can && !untracked(() => c.can!(w)))) return;
      instead(c.name, w, true);
      if (under && untracked(popup) === under) closePopup();
    };
    const drops = all.map((c) => keymap.bind(c.keys!, run(c), /^shift\+mod\+(left|right|up|down)$/.test(c.keys!) ? {} : { when: "always", overFocused: true, repeat: !!c.repeats }));
    return () => drops.forEach((f) => f());
  });
}
export const hasCommand = (name: string) => names().has(name);
