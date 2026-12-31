// The window grows when its panes need more room, and shrinks back once they don't, unless the user has resized it since.

import { type Bounds, effect, untracked } from "nsh";
import { currentWindow, displays } from "nsh/desktop";
import * as T from "tau/tree";
import * as S from "tau/workspace";
import type { Room } from "./contract";

/** What the panes need, and what stands around them. */
function leastSize(w: string, room: Room): { width: number; height: number } | undefined {
  const window = S.windowSizes()[w];
  if (!window || room.area.w <= 0) return undefined;
  const most = (axis: "row" | "column") => T.least(S.tab(w).tree, axis);
  return { width: Math.max(room.least ?? 0, window.w - room.area.w + most("row")), height: window.h - room.area.h + most("column") };
}

export function growWindow(w: string, room: Room) {
  const win = currentWindow();
  let shown = untracked(() => S.tab(w).id);
  let grown: { from: Bounds; to: { width: number; height: number } } | undefined;
  let last = "";
  effect(() => {
    const need = leastSize(w, room);
    const same = shown === S.tab(w).id;
    // Not again while the window is being resized, which changes nothing of this.
    const now = JSON.stringify([need, S.tab(w).id]);
    if (!need || now === last) return;
    last = now;
    shown = S.tab(w).id;
    untracked(() => fit(need, same));
  });
  function fit(need: { width: number; height: number }, same: boolean) {
    const now = win.state()?.bounds;
    const screen = screenOf(now);
    const least = screen ? { width: Math.min(need.width, screen.size.width), height: Math.min(need.height, screen.size.height) } : need;
    if (now && !same && !grown) return win.set({ minSize: { width: Math.min(least.width, now.size.width), height: Math.min(least.height, now.size.height) } });
    win.set({ minSize: least });
    if (!now) return;
    const alike = (a: { width: number; height: number }, b: { width: number; height: number }) => Math.abs(a.width - b.width) < 2 && Math.abs(a.height - b.height) < 2;
    if (grown && !alike(now.size, grown.to)) grown = undefined;
    const base = grown?.from ?? now;
    const size = { width: Math.max(base.size.width, least.width), height: Math.max(base.size.height, least.height) };
    if (alike(size, now.size)) return;
    grown = alike(size, base.size) ? undefined : { from: base, to: size };
    const within = (at: number, length: number, from: number, room: number) => Math.max(from, Math.min(at, from + room - length));
    const origin = screen ? { x: within(base.origin.x, size.width, screen.origin.x, screen.size.width), y: within(base.origin.y, size.height, screen.origin.y, screen.size.height) } : base.origin;
    win.setBounds({ origin, size });
  }
}

function screenOf(at: Bounds | undefined): Bounds | undefined {
  const middle = at && { x: at.origin.x + at.size.width / 2, y: at.origin.y + at.size.height / 2 };
  const all = displays();
  const holds = ({ origin: o, size: s }: Bounds) => !!middle && middle.x >= o.x && middle.x < o.x + s.width && middle.y >= o.y && middle.y < o.y + s.height;
  return (all.find((d) => holds(d.bounds)) ?? all[0])?.visibleBounds;
}
