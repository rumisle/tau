import { slot } from "tau";
import type { JSX } from "nsh";
import type { IconName } from "tau/ui";

/** A button of the bar over the window, or of the sidebar's top, before the one for a new tab. */
export interface BarButton {
  icon: IconName;
  label: string;
  /** What it does, by the command's name. */
  command: string;
  /** What it opened is open in that window. */
  lit?: (w: string) => boolean;
  /** There is something new behind it. */
  dot?: () => boolean;
}
export const barButtons = slot<BarButton>("tabs.buttons");
/** What stands before the buttons, or at the bottom of the sidebar, for as long as there is a reason. */
export const barNotes = slot<BarNote>("tabs.notes");
export interface BarNote {
  shown: () => boolean;
  /** `side`: at the bottom of the sidebar, as wide as that. */
  Draw: (props: { side: boolean }) => JSX.Element;
}
