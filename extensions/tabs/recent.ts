// Next Tab and Previous Tab, by position or by last use. By last use, repeated presses with the modifiers held go
// further back, and releasing them settles on a tab.

import { signal, Storage, untracked } from "nsh";
import * as S from "tau/workspace";

export type Order = "bar" | "used";
const KEY = "tabs.next";
export const order = signal<Order>("bar");
void Storage.getItem(KEY).then((kept) => kept === "used" && order.set(kept));
export function setOrder(to: Order) {
  order.set(to);
  void Storage.setItem(KEY, to);
}

const used = new Map<string, string[]>();
let way: { w: string; tabs: string[]; at: number } | undefined;
export function usedTab(w: string, tab: string) {
  if (way?.w === w) return;
  used.set(w, [tab, ...(used.get(w) ?? []).filter((t) => t !== tab)]);
}

/** `held`: a modifier is down, and releasing it ends the walk. */
export function stepTab(w: string, step: 1 | -1, held = modifiers.size > 0) {
  if (untracked(order) === "bar") return S.stepTab(w, step);
  if (way?.w !== w) {
    endWay();
    const [now, all] = [S.tab(w).id, S.session(w).tabs.map((t) => t.id)];
    const before = (used.get(w) ?? []).filter((t) => t !== now && all.includes(t));
    way = { w, tabs: [now, ...before, ...all.filter((t) => t !== now && !before.includes(t))], at: 0 };
  }
  way.at = (way.at + step + way.tabs.length) % way.tabs.length;
  S.selectTab(w, S.session(w).tabs.findIndex((t) => t.id === way!.tabs[way!.at]));
  if (!held) endWay();
}

function endWay() {
  if (!way) return;
  const { w, tabs, at } = way;
  way = undefined;
  usedTab(w, tabs[at]);
}

const modifiers = new Set<string>();
export function modifier(key: string, down: boolean) {
  if (!["Control", "Meta", "Alt"].includes(key)) return;
  if (down) modifiers.add(key);
  else modifiers.delete(key);
  if (!modifiers.size) endWay();
}
export function leave() {
  modifiers.clear();
  endWay();
}
