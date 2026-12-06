// The end of the chat (docs/reading-position.md, as iOS has it): a message sent goes to the end, the τ and the answer
// below it, and the view follows the answer as it streams while it is at the end; scrolled back, however little, it
// stays where the user is. A message from another device comes in as any row. A chat opened while it works opens at
// its end.
import type { Page } from '@playwright/test';

import { expect, test } from './fixtures.ts';

const field = '#editable-message-text';
const answer = '[data-tau-row="assistant"]:not([data-tau-draft])';

async function openChat(app: Page, title: string) {
  await app.locator('.chat-list .fullName').getByText(title, { exact: true }).click();
  await expect(app.locator(field)).toBeVisible();
}

async function type(app: Page, text: string) {
  await app.locator(field).click();
  await app.keyboard.type(text);
  await app.keyboard.press('Enter');
}

/** How far the view is from the end of the list */
const gap = (app: Page) => app.evaluate(() => {
  const list = document.querySelector('.MessageList')!;
  return Math.round(list.scrollHeight - list.scrollTop - list.clientHeight);
});

/**
 * The gap, sampled after each frame is painted for a while: what the user saw as the answer streamed (in a frame's
 * callback it would be before the list follows, which it does after layout and before the paint)
 */
const gaps = (app: Page, ms: number) => app.evaluate((duration) => new Promise<number[]>((done) => {
  const list = document.querySelector('.MessageList')!;
  const seen: number[] = [];
  const started = performance.now();
  const tick = () => {
    seen.push(Math.round(list.scrollHeight - list.scrollTop - list.clientHeight));
    if (performance.now() - started < duration) requestAnimationFrame(() => setTimeout(tick)); else done(seen);
  };
  tick();
}), ms);

/** A chat with a few turns, so its messages fill more than the view */
async function longChat(api: { chat(title: string, messages: string[]): Promise<number> }, title: string) {
  return api.chat(title, ['one', 'two', 'three', 'four']);
}

test('a message sent goes to the end, the τ and the answer below it, no room left under them', async ({ app, api }) => {
  await longChat(api, 'End plain');
  await openChat(app, 'End plain');
  await type(app, '~2 a pause first');
  await expect(app.locator('[data-tau-part="waiting"]')).toHaveCount(1);
  await expect.poll(() => gap(app)).toBeLessThan(4);
  await expect(app.locator(answer).filter({ hasText: 'a pause first' })).toBeVisible();
  await expect.poll(() => gap(app)).toBeLessThan(4);
});

test('a long answer is followed to its end as it streams', async ({ app, api }) => {
  await longChat(api, 'End stream');
  await openChat(app, 'End stream');
  await type(app, '!doc 12');
  await expect(app.locator('[data-tau-row="assistant"]').filter({ hasText: 'Section 2' })).toBeVisible();
  // While it streams, the view keeps at the end: never more than a frame's growth behind
  const seen = await gaps(app, 800);
  expect(Math.max(...seen)).toBeLessThan(4);
  await expect(app.locator(answer).filter({ hasText: 'Section 12' }).locator('[data-tau-part="footer"]'))
    .toHaveCount(1);
  await expect.poll(() => gap(app)).toBeLessThan(4);
});

test('scrolled back a step of the wheel while it streams, the view stays where the user is', async ({ app, api }) => {
  await longChat(api, 'End scrolled');
  await openChat(app, 'End scrolled');
  await type(app, '!doc 12');
  await expect(app.locator('[data-tau-row="assistant"]').filter({ hasText: 'Section 3' })).toBeVisible();
  // A step of a wheel that scrolls at once (headless Chromium's smooth one is not a hand's)
  await app.evaluate(() => {
    const list = document.querySelector('.MessageList')!;
    list.dispatchEvent(new WheelEvent('wheel', { deltaY: -100, bubbles: true }));
    list.scrollTop -= 100;
  });
  const scrollTop = () => app.evaluate(() => document.querySelector('.MessageList')!.scrollTop);
  const top = await scrollTop();
  await expect.poll(() => gap(app)).toBeGreaterThan(60);
  await expect(app.locator(answer).filter({ hasText: 'Section 12' })).toHaveCount(1);
  expect(Math.abs(await app.evaluate(() => document.querySelector('.MessageList')!.scrollTop) - top)).toBeLessThan(2);
  // Sending goes to the end again
  await type(app, 'the next one');
  await expect(app.locator(answer).filter({ hasText: 'the next one' })).toBeVisible();
  await expect.poll(() => gap(app)).toBeLessThan(4);
});

test('a message from another device comes in at the end, followed while the chat is there', async ({ app, api }) => {
  const id = await longChat(api, 'End remote');
  await openChat(app, 'End remote');
  await api.send(id, '~1 from the phone', { wait: false });
  await expect(app.locator(answer).filter({ hasText: 'from the phone' })).toBeVisible();
  await expect.poll(() => gap(app)).toBeLessThan(4);
});

test('a chat opened while it works opens at its end, its last message at the bottom', async ({ app, api }) => {
  const id = await longChat(api, 'End opened');
  await api.chat('End elsewhere', ['hello']);
  const gate = api.gate();
  await api.send(id, gate.command, { wait: false });
  await openChat(app, 'End opened');
  await expect(app.locator('[data-tau-part="tool"]').last()).toBeVisible();
  await expect.poll(() => gap(app)).toBeLessThan(4);
  gate.open();
  await expect(app.getByRole('button', { name: 'Stop', exact: true })).toHaveCount(0);
  await expect.poll(() => gap(app)).toBeLessThan(4);
});
