// Sending (docs/sending.md): the composer's message goes through the outbox, with Telegram's clock until the server has
// it and its checks once it is in the transcript; while the agent works, Send steers and Stop ends the run.
import type { Page, WebSocketRoute } from '@playwright/test';

import { ConversationReplica } from '../../client/src/replica.ts';
import { type Api, expect, SMOKE, test } from './fixtures.ts';

// Answers, without the typing draft that streamed them
const row = '[data-tau-row="assistant"]:not([data-tau-draft])';
const field = '#editable-message-text';

async function openChat(app: Page, title: string) {
  await app.locator('.chat-list .fullName').getByText(title, { exact: true }).click();
  await expect(app.locator(field)).toBeVisible();
}

async function type(app: Page, text: string) {
  await app.locator(field).click();
  await app.keyboard.type(text);
  await app.keyboard.press('Enter');
}

const own = (app: Page, text: string) => app.locator('.Message.own').filter({ hasText: text });
// The messages waiting for the agent, above the field
const panel = (app: Page) => app.locator('.tau-queue-panel');

test('a message sent in an idle chat: the bubble, then two checks and the answer', SMOKE, async ({ app, api }) => {
  await api.chat('Send idle', ['hello']);
  await openChat(app, 'Send idle');
  await type(app, 'sent from the web');
  const bubble = own(app, 'sent from the web');
  await expect(bubble).toBeVisible();
  await expect(app.locator(row).filter({ hasText: 'You said: sent from the web' })).toBeVisible();
  await expect(bubble.locator('.icon-message-read')).toBeVisible();
  await expect(bubble).toHaveCount(1);
  await expect(app.locator(field)).toHaveText('');
  // In the transcript: after a reload it is the entry, once
  await app.reload();
  await openChat(app, 'Send idle');
  await expect(own(app, 'sent from the web')).toHaveCount(1);
  await expect(app.locator(row).filter({ hasText: 'You said: sent from the web' })).toHaveCount(1);
});

test('the field\'s Markdown reaches the model as written', async ({ app, api }) => {
  await api.chat('Send markdown', ['hello']);
  await openChat(app, 'Send markdown');
  await type(app, 'run `ls -la` and **bold**');
  const thinking = app.locator('[data-tau-part="thinking"]');
  await expect(thinking.filter({ hasText: 'The user said "run `ls -la` and **bold**"' }).last()).toBeVisible();
});

test('while the agent works, Send steers the run and Stop ends it', SMOKE, async ({ app, api }) => {
  await api.chat('Send busy', ['hello']);
  await openChat(app, 'Send busy');
  await type(app, '$ sleep 30');
  const stop = app.getByRole('button', { name: 'Stop', exact: true });
  await expect(stop).toBeVisible();
  await expect(app.locator('#MiddleColumn .placeholder-text').last()).toHaveText('Steer Dev echo');
  // With text in the field, the button sends; the message waits for the run's next step
  await app.locator(field).click();
  await app.keyboard.type('a steer');
  await expect(stop).toHaveCount(0);
  await app.keyboard.press('Enter');
  // Waiting above the field, not in the chat, with a check once the server holds it
  await expect(panel(app)).toContainText('Steer');
  await expect(panel(app)).toContainText('a steer');
  await expect(panel(app).locator('.icon-check')).toBeVisible();
  await expect(own(app, 'a steer')).toHaveCount(0);
  await expect(stop).toBeVisible();
  await stop.click();
  await expect(stop).toHaveCount(0);
  // Queued when the run stopped: back in the field
  await expect(app.locator(field)).toHaveText('a steer');
  await expect(panel(app)).toHaveCount(0);
  await expect(own(app, 'a steer')).toHaveCount(0);
});

test('a message waiting for the run outlives a reload: it shows again, once, and the run gets it', async ({ app, api }) => {
  await api.chat('Send reload', ['hello']);
  await openChat(app, 'Send reload');
  const gate = api.gate();
  await type(app, gate.command);
  await expect(app.getByRole('button', { name: 'Stop', exact: true })).toBeVisible();
  await type(app, 'kept over a reload');
  await expect(panel(app).locator('.icon-check')).toBeVisible();
  await app.reload();
  await openChat(app, 'Send reload');
  await expect(panel(app)).toContainText('kept over a reload');
  gate.open();
  await expect(app.locator('[data-tau-part="thinking"]').filter({ hasText: 'kept over a reload' }).last())
    .toBeVisible({ timeout: 15_000 });
  await expect(own(app, 'kept over a reload')).toHaveCount(1);
  await expect(own(app, 'kept over a reload').locator('.icon-message-read')).toBeVisible();
});

test('what is typed is sent as typed: no dash for `--`, no guillemets for `<<`', async ({ app, api }) => {
  await api.chat('Send as typed', ['hello']);
  await openChat(app, 'Send as typed');
  await app.locator(field).click();
  await app.keyboard.type('also check the `--fast` flag: git log --oneline << EOF');
  // Web A's placeholder fades out as the text comes (200 ms), never over it for good
  await expect(app.locator('.placeholder-text').last()).toHaveCSS('opacity', '0');
  await app.keyboard.press('Enter');
  // The bubble, and what the model got (the dev model's thinking quotes it)
  await expect(own(app, 'also check the `--fast` flag: git log --oneline << EOF')).toBeVisible();
  await expect(app.locator('[data-tau-part="thinking"]')
    .filter({ hasText: 'The user said "also check the `--fast` flag: git log --oneline << EOF"' }).last()).toBeVisible();
});

test('what is typed right after Enter goes into the next message, whole', async ({ app, api }) => {
  await api.chat('Typed fast', ['hello']);
  await openChat(app, 'Typed fast');
  await app.locator(field).click();
  // As fast as keys come: no pause between Enter and the next message's first key
  for (const text of ['!quiet first one', '!quiet second two', '!quiet third three']) {
    await app.keyboard.type(text);
    await app.keyboard.press('Enter');
  }
  await expect(app.locator('.Message.own .text-content')).toContainText([
    'hello', '!quiet first one', '!quiet second two', '!quiet third three',
  ]);
  await expect(app.locator('.Message.own')).toHaveCount(4);
  await expect(app.locator(field)).toHaveText('');
});

test('while the agent works and has written nothing, the τ is where its answer will be; the answer takes its place', async ({ app, api }) => {
  const id = await api.chat('Waiting', ['hello']);
  const replica = new ConversationReplica(id);
  await replica.sync(api.client);
  await openChat(app, 'Waiting');
  const waiting = app.locator('[data-tau-part="waiting"]');
  // The dev model waits two seconds before it answers
  await type(app, '~2 after a pause');
  await expect(waiting).toHaveCount(1);
  // Still one once the model's generation started, before it wrote anything
  await expect.poll(() => (replica.docs['pi.live'] as { generation?: unknown } | undefined)?.generation).toBeTruthy();
  await expect(app.locator('[data-tau-draft]')).toHaveCount(1);
  await expect(waiting).toHaveCount(1);
  // In the draft the answer then streams in, and gone with it
  await expect(app.locator(row).filter({ hasText: 'after a pause' })).toBeVisible();
  await expect(waiting).toHaveCount(0);
  // A call that runs has its own spinner: no τ beside it
  const gate = api.gate();
  await type(app, gate.command);
  await expect(app.locator('[data-tau-part="tool"]').last()).toContainText('until');
  await expect(waiting).toHaveCount(0);
  gate.open();
  await expect(app.getByRole('button', { name: 'Stop', exact: true })).toHaveCount(0);
  await expect(waiting).toHaveCount(0);
  replica.detach();
});

/**
 * A chat the page lost the server's answers of just as it sent something, then its connection, while more than a
 * subscribe's page of entries came: what it sent is behind the gap once it is back.
 */
async function awayAfter(app: Page, api: Api, title: string, act: () => Promise<void>, sent: string) {
  let isDeaf = false;
  let current: WebSocketRoute | undefined;
  await app.routeWebSocket(/\/socket$/, (socket) => {
    current = socket;
    const server = socket.connectToServer();
    server.onMessage((message) => {
      if (!isDeaf) socket.send(message);
    });
  });
  const id = await api.chat(title, ['alpha', 'beta']);
  await app.reload();
  await app.locator('.chat-list .ListItem').filter({ hasText: title }).click();
  await expect(own(app, 'beta')).toBeVisible();
  isDeaf = true;
  await act();
  await expect.poll(async () => {
    const { entries } = await api.client.request<{ entries: unknown[] }>('conversation.history', { conversationId: id });
    return JSON.stringify(entries);
  }).toContain(sent);
  for (let n = 1; n <= 55; n++) await api.send(id, `filler ${n}`);
  isDeaf = false;
  await current!.close();
  // Of the page a subscribe brings, some show at once
  await expect(own(app, 'filler').first()).toBeVisible({ timeout: 15_000 });
}

test('a message placed behind the gap of a reconnect leaves no bubble on its way', async ({ app, api }) => {
  await awayAfter(app, api, 'Left behind', async () => {
    await app.locator(field).fill('left behind');
    await app.keyboard.press('Enter');
    await expect(own(app, 'left behind')).toBeVisible();
  }, 'left behind');
  await expect(own(app, 'left behind')).toHaveCount(0);
});

test('an edit placed behind the gap of a reconnect does not hide what came after it', async ({ app, api }) => {
  await awayAfter(app, api, 'Edited behind', async () => {
    await own(app, 'beta').click({ button: 'right' });
    await app.locator('.tau-message-menu .MenuItem:visible').filter({ hasText: 'Edit' }).click();
    await expect(app.locator(field)).toHaveText('beta');
    await app.locator(field).click();
    await app.keyboard.press('ControlOrMeta+A');
    await app.keyboard.type('beta again');
    // Web A's composer has what was typed a frame after the field shows it
    await expect(app.locator(field)).toHaveText('beta again');
    await app.evaluate(() => new Promise((done) => {
      requestAnimationFrame(() => requestAnimationFrame(done));
    }));
    await app.keyboard.press('Enter');
    await expect(own(app, 'beta again')).toBeVisible();
  }, 'beta again');
  await expect(own(app, 'beta again')).toHaveCount(0);
});
