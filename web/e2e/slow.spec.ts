// Over a slow network (the server's frames held back, in order): the τ is always the chat's last row, once, as iOS's
// (docs/web.md "The τ while the agent works"). It showed above the user's message, and the answer streamed above it,
// when the τ was made before the rows it should follow had come.
import type { Page } from '@playwright/test';

import { expect, test } from './fixtures.ts';

const DELAY_MS = 300;
const field = '#editable-message-text';

// Every frame the τ shows: whether a row follows it, or another τ shows
const WATCH = () => {
  const wrong: string[] = [];
  (window as any).tauWrong = wrong;
  const look = () => {
    const rows = [...document.querySelectorAll('.MessageList .Message.own, .MessageList [data-tau-row]')];
    const waiting = rows.filter((row) => row.querySelector('[data-tau-part="waiting"]'));
    if (waiting.length > 1) wrong.push('two τ');
    if (waiting.length && rows.indexOf(waiting[0]) !== rows.length - 1) {
      wrong.push(`after the τ: ${rows.slice(rows.indexOf(waiting[0]) + 1).map((row) => row.textContent?.slice(0, 30))}`);
    }
    requestAnimationFrame(look);
  };
  requestAnimationFrame(look);
};

async function slowDown(app: Page) {
  await app.routeWebSocket(/\/socket$/, (socket) => {
    const server = socket.connectToServer();
    let last = 0;
    server.onMessage((message) => {
      const at = Math.max(Date.now() + DELAY_MS, last);
      last = at;
      setTimeout(() => socket.send(message), at - Date.now());
    });
  });
  await app.addInitScript(WATCH);
  await app.reload();
}

async function openChat(app: Page, title: string) {
  await app.locator('.chat-list .fullName').getByText(title, { exact: true }).click();
  await expect(app.locator(field)).toBeVisible();
}

test('slow network: the τ is the last row, below the message sent and above its answer', async ({ app, api }) => {
  await api.chat('Slow send', ['one']);
  const id = await api.chat('Slow open', ['one']);
  await slowDown(app);

  await openChat(app, 'Slow send');
  await app.locator(field).click();
  await app.keyboard.type('!burst*300 slow answer');
  await app.keyboard.press('Enter');
  await expect(app.locator('[data-tau-part="waiting"]')).toBeVisible();
  await expect(app.locator('[data-tau-row="assistant"]:not([data-tau-draft])')
    .filter({ hasText: 'slow answer' })).toBeVisible();

  // A chat opened while its agent works: its newest entries come after the τ is first made
  await api.send(id, '!burst*300 sent elsewhere', { wait: false });
  await openChat(app, 'Slow open');
  await expect(app.locator('.Message.own').filter({ hasText: 'sent elsewhere' })).toBeVisible();
  await expect(app.locator('[data-tau-row="assistant"]:not([data-tau-draft])')
    .filter({ hasText: 'sent elsewhere' })).toBeVisible();

  expect(await app.evaluate(() => (window as any).tauWrong)).toEqual([]);
});
