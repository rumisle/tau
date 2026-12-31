import { part } from "tau";
import type { Rect } from "tau/tree";

/** What a layout leaves to the panes. */
export interface Room {
  area: Rect;
  /** The window's upper left, as far as its own buttons take it: a header there moves in. */
  corner?: { w: number; h: number };
  /** The least width of the window, whatever its panes need. */
  least?: number;
}
/** The panes of the tab that the window shows. A layout places it over the whole window, and says where in it they go. */
export const Panes = part<Room>("panes.view");
