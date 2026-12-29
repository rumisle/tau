// The rules for how a chat scrolls (docs/reading-position.md). ui/chat/scroller.ts applies them to the list.

/** FOLLOW: how near the end still counts as being there. CONTEXT: how much of what was seen stays visible above
 * anything new. */
export const FOLLOW = 48;
export const CONTEXT = 64;

export interface Geometry {
  offset: number;
  height: number;
  content: number;
}
export interface Scroll extends Geometry {
  /** `opening`: restoring its position until the server has caught up. `going`: on the way to a search match. */
  mode: "opening" | "following" | "reading" | "going";
  /** There is something below that has not been on screen. */
  unseen: boolean;
  /** While the window is behind another, how far down it had been seen. It follows only as far as that stays visible. */
  seen?: number;
}

export const begins = (left: boolean): Scroll => ({ mode: left ? "opening" : "following", unseen: false, offset: 0, height: 0, content: 0 });

export const below = (s: Geometry) => s.content - s.offset - s.height;
export const atEnd = (s: Geometry) => below(s) <= FOLLOW;

/** `held`: the scroll is ours, not the user's. `foot`: empty space below the last line. */
export function scrolled(s: Scroll, to: Geometry, { held = false, behind = false, foot = 0 } = {}): Scroll {
  const up = to.offset < s.offset - 1;
  const now = { ...s, ...to };
  const end = atEnd(now);
  if (end && !held) now.unseen = false;
  if (s.mode === "following" && s.seen !== undefined && now.offset > s.seen - CONTEXT) return { ...now, mode: "reading", unseen: true };
  if (held || s.mode === "opening" || s.mode === "going") return now;
  if (end && s.seen === undefined) return { ...now, mode: "following", seen: behind ? now.offset + now.height - foot : undefined };
  return up && !end ? { ...now, mode: "reading" } : now;
}

/** The list follows small additions by itself, but not large ones such as a card or a picture. */
export const outgrew = (s: Scroll) => s.mode === "following" && s.seen === undefined && !!s.height && below(s) > FOLLOW;

export const settled = (s: Scroll): Scroll => (s.mode !== "opening" && s.height && atEnd(s) ? { ...s, mode: "following", unseen: false } : s);

export function behind(s: Scroll, is: boolean, foot: number): Scroll {
  if (!is) return s.mode === "reading" ? settled({ ...s, seen: undefined }) : { ...s, seen: undefined };
  return s.height && s.mode !== "opening" && atEnd(s) ? { ...s, seen: s.offset + s.height - foot } : s;
}

/** Empty space under the end that keeps a row where it is when what was under it closes. It only shrinks. */
export const spareOf = (s: Geometry, spare: number) => Math.min(spare, Math.max(0, Math.round(-below(s))));

export const came = (s: Scroll): Scroll => (s.mode === "reading" || s.mode === "going" ? { ...s, unseen: true } : s);
