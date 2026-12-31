// One popup at a time: the palette, the search, a name to give. Who has it open draws it in the slot `over`, and what
// takes the keyboard by itself waits while there is one.

import { signal, untracked } from "nsh";

/** `kind`: whose, as `palette.commands`. `target`: what it is about, such as the tab to name. */
export interface Popup {
  w: string;
  kind: string;
  target?: string;
}
export const popup = signal<Popup | null>(null);
/** Whether it is this one that is open in the window, and what it is about. */
export const popupIn = (w: string, kind: string) => (popup()?.w === w && popup()?.kind === kind ? popup()! : null);
/** Opens it, or closes it if it is open. */
export function openPopup(w: string, kind: string, target?: string) {
  const now = untracked(popup);
  popup.set(now?.w === w && now.kind === kind && now.target === target ? null : { w, kind, ...(target === undefined ? {} : { target }) });
}
/** A page is dragged out of it: it hides meanwhile, and closes after. */
export const carrying = signal(false);
export const closePopup = () => popup.set(null);
