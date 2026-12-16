// Edits (docs/sending.md "Edits and drafts", docs/edits-and-forks.md), as iOS has them: Edit on the user's message
// (its right-click menu, or Up in an empty field) puts it in the field; sending makes a new version of the message in
// this chat, which goes on from the new text. The message and what followed it go at once, and come back with Versions
// in the message's menu, which also says "edited" by its time. A message older than the context's summary can't be
// edited in place: that edit forks the chat before it.
import type { Page, WebSocketRoute } from '@playwright/test';

import type { TauClient } from '../../client/src/connection.ts';
import type { Dialog } from '../../client/src/protocol.ts';

import { expect, test } from './fixtures.ts';

const field = '#editable-message-text';
const answers = '[data-tau-row="assistant"]:not([data-tau-draft])';
const own = (app: Page, text: string | RegExp) => app.locator('.Message.own').filter({ hasText: text });
// The original of a message the test edits to the same text and more after a comma
const exactly = (app: Page, text: string) => own(app, text).filter({ hasNotText: `${text},` });
const listItems = (app: Page, title: string) => app.locator('.chat-list .ListItem')
  .filter({ has: app.locator('.fullName').getByText(title, { exact: true }) });
const menuItems = (app: Page) => app.locator('.tau-message-menu .MenuItem:visible');

async function editTo(app: Page, from: string, to: string) {
  await own(app, from).click({ button: 'right' });
  await menuItems(app).filter({ hasText: 'Edit' }).click();
  await expect(app.locator(field)).toHaveText(from);
  // Typed, as a user does (Playwright's fill makes rich content Web A sends as a new message)
  await app.locator(field).click();
  await app.keyboard.press('ControlOrMeta+A');
  await app.keyboard.type(to);
  // Web A's composer has what was typed a frame after the field shows it
  await expect(app.locator(field)).toHaveText(to);
  await app.evaluate(() => new Promise((done) => {
    requestAnimationFrame(() => requestAnimationFrame(done));
  }));
  await app.keyboard.press('Enter');
}

async function dialogsTitled(api: { client: TauClient }, title: string) {
  const { dialogs } = await api.client.request('dialogs.subscribe', {});
  return (dialogs as Dialog[]).filter((dialog) => dialog.title === title);
}

test('Edit makes a new version in this chat; "edited", and Versions shows the other again', async ({ app, api }) => {
  await api.chat('Edit here', ['first question', 'second question', 'third question']);
  await listItems(app, 'Edit here').click();
  await editTo(app, 'second question', 'second question, rephrased');
  await expect(app.locator(answers).filter({ hasText: 'You said: second question, rephrased' })).toBeVisible();
  await expect(own(app, 'first question')).toBeVisible();
  await expect(own(app, 'third question')).toHaveCount(0);
  await expect(exactly(app, 'second question')).toHaveCount(0);
  await expect(app.locator(answers).filter({ hasText: 'You said: third question' })).toHaveCount(0);
  await expect(own(app, 'second question, rephrased').locator('.MessageMeta')).toContainText('edited');
  // The same chat, one in the list
  await expect(listItems(app, 'Edit here')).toHaveCount(1);
  expect(await dialogsTitled(api, 'Edit here')).toHaveLength(1);

  // Versions: each version's message and its answer's first line, the shown one checked
  await own(app, 'second question, rephrased').click({ button: 'right' });
  await menuItems(app).filter({ hasText: 'Versions' }).hover();
  await expect(menuItems(app).filter({ hasText: 'Versions' })).toContainText('2 of 2');
  const rows = app.locator('.tau-version-row:visible');
  await expect(rows).toHaveCount(2);
  await expect(rows.nth(0)).toContainText('second question');
  await expect(rows.nth(0)).toContainText('You said: third question');
  await expect(rows.nth(1)).toContainText('You said: second question, rephrased');
  await expect(rows.nth(1).locator('.icon-check')).toBeVisible();
  await rows.nth(0).click();
  // The first version, as it was, with what followed it
  await expect(own(app, 'third question')).toBeVisible();
  await expect(exactly(app, 'second question')).toBeVisible();
  await expect(own(app, 'second question, rephrased')).toHaveCount(0);
  await expect(exactly(app, 'second question').locator('.MessageMeta')).toContainText('edited');
});

test('Up in an empty field edits the last message', async ({ app, api }) => {
  await api.chat('Edit up', ['one', 'two']);
  await listItems(app, 'Edit up').click();
  await expect(own(app, 'two')).toBeVisible();
  await app.locator(field).click();
  await app.keyboard.press('ArrowUp');
  await expect(app.locator(field)).toHaveText('two');
  await expect(app.locator('.ComposerEmbeddedMessage')).toContainText('Edit message');
});

test('offline, the edited message and what follows go at once, and the new one waits with its clock', async ({ app, api }) => {
  let current: WebSocketRoute | undefined;
  let isAway = false;
  await app.routeWebSocket(/\/socket$/, (socket) => {
    if (isAway) {
      void socket.close();
      return;
    }
    current = socket;
    socket.connectToServer();
  });
  await api.chat('Edit away', ['alpha', 'beta']);
  await app.reload();
  await listItems(app, 'Edit away').click();
  await expect(own(app, 'beta')).toBeVisible();
  isAway = true;
  await current!.close();
  await expect(app.locator('.MiddleHeader')).toContainText('connecting');

  await editTo(app, 'beta', 'beta, edited');
  await expect(own(app, 'beta, edited').locator('.icon-message-pending')).toBeVisible();
  await expect(own(app, 'alpha')).toBeVisible();
  await expect(app.locator(answers).filter({ hasText: 'You said: alpha' })).toBeVisible();
  await expect(exactly(app, 'beta')).toHaveCount(0);
  await expect(app.locator(answers).filter({ hasText: 'You said: beta' })).toHaveCount(0);

  isAway = false;
  await expect(app.locator(answers).filter({ hasText: 'You said: beta, edited' })).toBeVisible({ timeout: 15_000 });
  await expect(own(app, 'beta, edited')).toHaveCount(1);
  await expect(exactly(app, 'beta')).toHaveCount(0);
  await expect(listItems(app, 'Edit away')).toHaveCount(1);
});

test('editing the first message keeps the chat and its model', async ({ app, api }) => {
  const id = await api.chat('Edit first', ['only message']);
  await api.client.request('conversation.configure', {
    conversationId: id, agent: { model: { provider: 'dev', modelId: 'parrot' } },
  });
  await listItems(app, 'Edit first').click();
  await editTo(app, 'only message', 'only message, edited');
  await expect(app.locator(answers).filter({ hasText: 'You said: only message, edited' })).toContainText('dev/parrot');
  await expect(exactly(app, 'only message')).toHaveCount(0);
  expect(await dialogsTitled(api, 'Edit first')).toHaveLength(1);
});

test('a message older than the summary is edited in a fork before it; the original stays', async ({ app, api }) => {
  // Long enough that the compaction keeps it out of the context (the dev model's keeps 200 tokens)
  const long = `four five six ${'and more words '.repeat(150).trim()}`;
  const id = await api.chat('Edit old', ['one two three', long, 'seven eight']);
  await listItems(app, 'Edit old').click();
  await app.getByRole('button', { name: 'More options' }).click();
  await app.locator('.HeaderMenuContainer .MenuItem').filter({ hasText: 'Compact Context' }).click();
  await expect(app.locator('[data-tau-part="compaction"]')).toContainText('Context compacted');
  await editTo(app, long, 'four, again');
  await expect(app.locator(answers).filter({ hasText: 'You said: four, again' })).toBeVisible();
  await expect(own(app, 'seven eight')).toHaveCount(0);
  await expect(listItems(app, 'Edit old')).toHaveCount(2);
  const forks = (await dialogsTitled(api, 'Edit old')).filter((dialog) => dialog.conversation.id !== id);
  expect(forks).toHaveLength(1);
});
