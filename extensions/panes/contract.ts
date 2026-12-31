import type { AnimatedNode } from "nsh";
import { part } from "tau";
import type { Rect } from "tau/tree";
import type { Tab } from "tau/workspace";

/** What a layout leaves to the panes. */
export interface Room {
  area: Rect;
  /** The window's upper left, as far as its own buttons take it: a header there moves in. */
  corner?: { w: number; h: number };
  /** The least width of the window, whatever its panes need. */
  least?: number;
}
/** The panes of the tab that the window shows. A layout places it over the whole window, and says where in it they go.
 * Whoever draws it says how they stand with `lay` of tau/workspace. */
export const Panes = part<Room>("panes.view");

/** A pane, with its header, its page, and what can be dropped on it: a layout only says where. Draw all of a tab as
 * siblings, by their IDs, so that they keep what they hold wherever they move. */
export interface Placed {
  id: string;
  /** The one it is in. It is out of sight while the window shows another. */
  tab: Tab;
  rect: Rect;
  /** How far its header must move in to clear the window's buttons. */
  under?: number;
  /** It makes way for a zoomed one, and can't be seen. All others do, unless a layout says so. */
  covered?: boolean;
  /** Moves it sideways without laying it out again. */
  shift?: AnimatedNode;
  /** Something is dragged over it, so far from its left. Undefined once it is not. */
  onDragOver?: (x: number | undefined) => void;
}
export const Pane = part<Placed>("panes.pane");
/** Left behind for a moment where a pane was that floats now (`ghost` of tau/workspace). */
export const Ghost = part<{ id: string; rect: Rect }>("panes.ghost");
