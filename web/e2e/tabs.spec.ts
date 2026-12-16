// Several tabs (docs/web.md "Several tabs"): each is on its own, with its own socket and outbox, and none waits on
// another to be Web A's master tab; a chat opens and sends in any of them.
import type { Page } from '@playwright/test';

import { expect, test } from './fixtures.ts';

const row = '[data-tau-row="assistant"]:not([data-tau-draft])';
const field = '#editable-message-text';

async function openChat(page: Page, title: string) {
  await page.locator('.chat-list .fullName').getByText(title, { exact: true }).click();
  await expect(page.locator(field)).toBeVisible();
}

async function send(page: Page, text: string) {
  await page.locator(field).click();
  await page.keyboard.type(text);
  await page.keyboard.press('Enter');
  await expect(page.locator(row).filter({ hasText: `You said: ${text}` })).toBeVisible();
}

test('a second tab opens chats and sends, and so does the first, each over its own socket', async ({ app, api, server }) => {
  await api.chat('Tabs', ['hello']);
  await openChat(app, 'Tabs');
  await expect(app.locator(row).filter({ hasText: 'You said: hello' })).toBeVisible();

  const second = await app.context().newPage();
  const errors: string[] = [];
  second.on('pageerror', (error) => errors.push(error.message));
  await second.goto(`${server.origin}/`);
  await openChat(second, 'Tabs');
  await expect(second.locator(row).filter({ hasText: 'You said: hello' })).toBeVisible();
  await send(second, 'from the second tab');
  // The first has it too, from the server
  await expect(app.locator(row).filter({ hasText: 'You said: from the second tab' })).toBeVisible();

  await app.bringToFront();
  await send(app, 'from the first tab');
  await expect(second.locator(row).filter({ hasText: 'You said: from the first tab' })).toBeVisible();
  expect(errors).toEqual([]);
});
