// The composer, tau's way (docs/web.md "The composer"): Markdown typed in the field is sent as typed and stays text
// there; what Telegram's entities cannot hold (a pasted heading, list or table) goes as the Markdown it stands for,
// never "rich" (no Telegram Premium, no large editor opening by itself, no preview to click); no AI button; a message
// as long as the server takes; the large editor, opened by its button, keeps its text inside the field.
import type { Page } from '@playwright/test';

import { expect, test } from './fixtures.ts';

const field = '#editable-message-text';

async function openChat(app: Page, title: string) {
  await app.locator('.chat-list .fullName').getByText(title, { exact: true }).click();
  await expect(app.locator(field)).toBeVisible();
}

const own = (app: Page) => app.locator('.Message.own').last();

test('Markdown typed in the field stays text and is sent as typed', async ({ app, api }) => {
  await api.chat('Compose typed', ['hello']);
  await openChat(app, 'Compose typed');
  await app.locator(field).click();
  for (const line of ['# Plan', '- first', '---', 'costs $5, $x$ and ==this== and ||that||']) {
    await app.keyboard.type(line, { delay: 5 });
    await app.keyboard.press('Shift+Enter');
  }
  await app.keyboard.type('**bold** and `code`', { delay: 5 });
  // Paragraphs of text: no heading, divider, formula or mark made of them
  await expect(app.locator(`${field} h1, ${field} h2, ${field} hr, ${field} ul`)).toHaveCount(0);
  await expect(app.locator('.rich-input-expanded')).toHaveCount(0);
  await app.keyboard.press('Enter');
  await expect(own(app)).toContainText('# Plan');
  await expect(app.locator('[data-tau-part="thinking"]').filter({
    hasText: 'The user said "# Plan\\n- first\\n---\\ncosts $5, $x$ and ==this== and ||that||\\n**bold** and `code`"',
  }).last()).toBeVisible();
});

test('a pasted heading, list and table go as Markdown: no Premium, no large editor, the field still a field', async ({ app, api }) => {
  await api.chat('Compose pasted', ['hello']);
  await openChat(app, 'Compose pasted');
  await app.locator(field).click();
  await app.evaluate(() => {
    const data = new DataTransfer();
    data.setData('text/html', '<h2>Steps</h2><ul><li>one <b>bold</b></li><li>two</li></ul>'
      + '<table><tr><td>a</td><td>b</td></tr><tr><td>1</td><td>2</td></tr></table><p>after</p>');
    data.setData('text/plain', 'Steps\none bold\ntwo\na b\n1 2\nafter');
    document.querySelector('#editable-message-text')!
      .dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
  });
  await expect(app.locator(field)).toContainText('after');
  await expect(app.locator('.rich-input-expanded')).toHaveCount(0);
  await expect(app.locator('.rich-only-preview')).toHaveCount(0);
  await expect(app.locator(field)).toHaveAttribute('contenteditable', 'true');
  await app.keyboard.press('Enter');
  await expect(own(app)).toContainText('## Steps');
  expect(await own(app).locator('.text-content').innerText()).toContain(
    '## Steps\n- one **bold**\n- two\n| a | b |\n| --- | --- |\n| 1 | 2 |\nafter',
  );
  await expect(app.getByText('Telegram Premium')).toHaveCount(0);
});

test('no AI button; a long message goes; the large editor keeps its text inside the field', async ({ app, api }) => {
  await api.chat('Compose long', ['hello']);
  await openChat(app, 'Compose long');
  await app.locator(field).click();
  // Past Telegram's 4096
  const long = `${'word '.repeat(1000)}end`;
  await app.evaluate((text) => {
    const data = new DataTransfer();
    data.setData('text/plain', text);
    document.querySelector('#editable-message-text')!
      .dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
  }, long);
  await expect(app.locator('.ai-composer-button:not(.ai-composer-button-hidden)')).toHaveCount(0);
  await app.locator('.rich-editor-button').click();
  await expect(app.locator('.rich-input-expanded')).toHaveCount(1);
  await app.keyboard.press('End');
  await app.keyboard.type(` ${'x'.repeat(200)}`);
  // The text's right edge within the field's
  const [text, pill] = await Promise.all([
    app.locator(field).boundingBox(), app.locator('.composer-wrapper').boundingBox(),
  ]);
  expect(text!.x + text!.width).toBeLessThanOrEqual(pill!.x + pill!.width);
  await expect(app.locator('.rich-editor-toolbar [aria-label="AI Editor"], .rich-editor-toolbar .icon-ai'))
    .toHaveCount(0);
  await app.locator('.rich-editor-button').click();
  await app.locator(field).click();
  await app.keyboard.press('Enter');
  await expect(own(app)).toContainText('word word', { timeout: 15_000 });
  await expect(app.locator('.Notification')).toHaveCount(0);
  await expect(app.locator('[data-tau-row="assistant"]').filter({ hasText: 'end' }).last()).toBeVisible();
  // Its run ended, not to answer into a later test
  await expect(app.getByRole('button', { name: 'Stop', exact: true })).toHaveCount(0, { timeout: 15_000 });
});
