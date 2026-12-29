// Shortcuts the user has recorded, by command name; "" means none. They are stored in one canonical form, such as
// "ctrl+alt+shift+mod+k".

import { platform, signal, Storage, untracked } from "nsh";

const KEY = "keys.v1";
export const recorded = signal<Record<string, string>>({});
void Storage.getItem(KEY).then((kept) => kept && recorded.set(JSON.parse(kept)));
const keep = (to: Record<string, string>) => {
  recorded.set(to);
  void Storage.setItem(KEY, JSON.stringify(to));
};

export function record(changes: Record<string, string | undefined>) {
  const all = { ...untracked(recorded), ...changes };
  keep(Object.fromEntries(Object.entries(all).filter((e): e is [string, string] => e[1] !== undefined)));
}
export const forgetRecorded = () => keep({});

const apple = platform.os === "macos" || platform.os === "ios";
const NAMES: Record<string, string> = { command: "cmd", meta: "cmd", super: "cmd", win: "cmd", cmdorctrl: "mod", control: "ctrl", option: "alt", opt: "alt", return: "enter", esc: "escape", del: "delete", "=": "plus", "-": "minus" };
const ORDER = ["ctrl", "alt", "shift", "mod", "cmd"];
export function canonical(keystroke: string): string {
  const parts = keystroke.toLowerCase().split("+").map((p) => NAMES[p] ?? p);
  const key = parts.pop() || "plus";
  const modifiers = parts.filter(Boolean).map((m) => (m === (apple ? "cmd" : "ctrl") ? "mod" : m));
  return [...ORDER.filter((m) => modifiers.includes(m)), key].join("+");
}

export function unfit(keystroke: string): string | undefined {
  const parts = canonical(keystroke).split("+");
  const key = parts.at(-1)!;
  if (/^(f\d+|pageup|pagedown|home|end)$/.test(key)) return undefined;
  if (key === "escape" && parts.length > 1) return undefined;
  if (!parts.includes("mod") && !parts.includes("ctrl")) return apple ? "A shortcut needs ⌘ or ⌃." : "A shortcut needs Ctrl.";
  if (parts.length === 2 && parts[0] === "mod" && "acvxz".includes(key)) return "Text fields use it to edit.";
  if (parts.length === 2 && parts[0] === "mod" && /^[1-9]$/.test(key)) return "It goes to a tab by its number.";
  return undefined;
}
