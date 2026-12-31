import { expect, test } from "nsh/test";
import { CARD, CHAT, CONTROL, MENU, RADIUS, SPACE, within } from "./look";

test("a round thing in a corner has its centre", () => {
  expect(MENU.highlightRadius).toBe(within(RADIUS.popup, MENU.panel.padding));
  expect(CARD.popup.borderRadius).toBe(RADIUS.popup);
  expect(CHAT.composer.inset + CHAT.composer.button / 2).toBe(CHAT.composer.radius);
  expect(Math.round((CHAT.line + 2 * CHAT.bubble.above) / 2 - CHAT.bubble.radius)).toBeLessThanOrEqual(1);
  expect([CHAT.bubble.text, CHAT.composer.text, CHAT.card.text]).toEqual([SPACE.text, SPACE.text, SPACE.text]);
  expect(MENU.row).toBe(CONTROL.medium.height);
});
