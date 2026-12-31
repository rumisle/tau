// What belongs to the tabs and not to what is open in them.

import { signal, Storage, untracked } from "nsh";
import { isObject, server, stored } from "tau";
import * as S from "tau/workspace";

/** The server's name, and that it is away. */
export const serverWords = () => `${server()?.name() ?? "tau"}${["offline", "refused"].includes(server()?.status() ?? "") ? ", offline" : ""}`;

/** What a tab is called, and the quiet word after it, which a name of the user's has none of. */
export const titleOf = (t: S.Tab) => ({ title: S.tabTitle(t), kind: t.title ? "" : S.whatOf(S.faceOf(t)) });
/** What goes on in any of its panes. */
export function doing(t: S.Tab) {
  const all = Object.values(t.pages).map(S.stateOf);
  return { working: all.some((x) => x.working), unread: all.some((x) => x.unread), marked: !!S.stateOf(t.pages[t.focus]).marked };
}

// --- Over the window, or at its side

const KEY = "tabs.look";
const look = signal<{ side: boolean; shown: boolean }>({ side: false, shown: true });
void stored<{ side: boolean; shown: boolean }>(KEY, isObject).then((kept) => kept && look.set({ side: !!kept.side, shown: kept.shown !== false }));
function setLook(to: { side: boolean; shown: boolean }) {
  look.set(to);
  void Storage.setItem(KEY, JSON.stringify(to));
}
export const atSide = () => look().side;
export const sidebarShown = () => look().side && look().shown;
export const setSide = (side: boolean) => setLook({ side, shown: true });
export const toggleSidebar = () => untracked(look).side && S.moving(() => setLook({ side: true, shown: !untracked(look).shown }));

/** Command is being held, so the window's tabs show their numbers. `on` is false while they fade out. */
export const commandHeld = signal<{ w: string; on: boolean } | null>(null);

/** A tab being dragged out of the tab bar. */
export interface Tear {
  w: string;
  tab: string;
  x: number;
  y: number;
  from: { x: number; y: number };
  grab: { x: number; y: number };
  /** It has left the bar. */
  off: boolean;
}
export const tearing = signal<Tear | null>(null);
let tearCard = () => {};
export function onTearCardChange(f: () => void) {
  tearCard = f;
}
export const tearCardWillChange = () => tearCard();
