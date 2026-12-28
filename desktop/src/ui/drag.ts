// What can be dragged: a pane, a tab, a view without a pane, or a chat.

import { signal } from "nsh";
import type { ViewInfo } from "../state";

export interface Dragged {
  pane?: string;
  tab?: string;
  view?: ViewInfo;
  chat?: { host: string; url: string };
}
export const dragged = (v: unknown) => v as Dragged;

/** The chat list hides during the drag, and closes after it. */
export const carrying = signal(false);

export function dropped(v: unknown) {
  carrying.set(false);
  return dragged(v);
}
