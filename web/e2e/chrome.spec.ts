// The window's chrome, tau's (docs/web.md "The chat list's chrome", "The chat's header", "Settings"): the button at
// the top of the list folds it away and the chat's header brings it back, with New Chat there meanwhile; Accounts and
// Settings at the bottom of the list, as iOS's tabs; the chat's header has the context's ring, whose click shows the
// usage, and a title that opens nothing; Settings is tau's, not a Telegram account's.
import { expect, test } from './fixtures.ts';

const field = '#editable-message-text';

test('the list folds away and back; New Chat is in the chat\'s header meanwhile; the choice outlives a reload', async ({ app, api }) => {
  await api.chat('Chrome fold', ['hello']);
  await app.locator('.chat-list .fullName').getByText('Chrome fold', { exact: true }).click();
  await expect(app.locator(field)).toBeVisible();
  const header = app.locator('.MiddleHeader');
  await expect(header.getByRole('button', { name: 'New Chat' })).toHaveCount(0);
  await app.getByRole('button', { name: 'Hide Chat List' }).click();
  await expect(app.locator('#LeftColumn')).toBeHidden();
  await expect(header.getByRole('button', { name: 'New Chat' })).toBeVisible();
  // The chat takes the window
  const width = await app.locator('#MiddleColumn').evaluate((element) => element.getBoundingClientRect().width);
  expect(width).toBeGreaterThan(app.viewportSize()!.width - 40);
  await app.reload();
  await expect(app.locator('#LeftColumn')).toBeHidden();
  await app.getByRole('button', { name: 'Show Chat List' }).click();
  await expect(app.locator('.chat-list .fullName').getByText('Chrome fold', { exact: true })).toBeVisible();
  await expect(header.getByRole('button', { name: 'Show Chat List' })).toHaveCount(0);
});

test('the header: the context\'s ring shows the usage; the title opens nothing; no search button', async ({ app, api }) => {
  await api.chat('Chrome header', ['hello']);
  await app.locator('.chat-list .fullName').getByText('Chrome header', { exact: true }).click();
  await expect(app.locator(field)).toBeVisible();
  const header = app.locator('.MiddleHeader');
  await expect(header.locator('button[aria-label*="Search"]')).toHaveCount(0);
  const ring = header.getByRole('button', { name: /^Context \d+% full$/ });
  await expect(ring).toBeVisible();
  await ring.click();
  const menu = app.locator('.tau-usage-menu');
  await expect(menu.locator('.tau-usage-row').filter({ hasText: 'Context' })).toContainText(/\d+%, .* of 200k/);
  await expect(menu.locator('.tau-usage-row').filter({ hasText: 'Tokens' })).toContainText(/ in, .* out/);
  await expect(menu.locator('.tau-usage-row').filter({ hasText: 'Cost' })).toContainText('$');
  // (Again if a loaded machine had the key come before the menu's listeners)
  await expect(async () => {
    await app.keyboard.press('Escape');
    await expect(app.locator('.Menu > .backdrop')).toHaveCount(0, { timeout: 1000 });
  }).toPass();
  await header.locator('.chat-info-wrapper').click();
  await expect(app.locator('#RightColumn').getByText('User Info')).toHaveCount(0);
  await expect(header.locator('.chat-info-wrapper')).toHaveCSS('cursor', 'default');
});

test('the list\'s header: fold, search, New Chat, Settings; no bar below; Settings is tau\'s, Accounts in it', async ({ app }) => {
  const header = app.locator('#LeftMainHeader');
  // In this order, left to right
  const xs = await Promise.all([
    header.getByRole('button', { name: 'Hide Chat List' }), header.locator('#telegram-search-input'),
    header.getByRole('button', { name: 'New Chat' }), header.getByRole('button', { name: 'Settings', exact: true }),
  ].map(async (each) => (await each.boundingBox())!.x));
  expect([...xs].sort((a, b) => a - b)).toEqual(xs);
  await expect(app.getByRole('button', { name: 'Accounts', exact: true })).toHaveCount(0);
  await expect(app.getByRole('button', { name: 'Open menu' })).toHaveCount(0);
  await header.getByRole('button', { name: 'Settings', exact: true }).click();
  const settings = app.locator('.settings-main-scroll');
  await expect(settings).toContainText('tau');
  await expect(settings.locator('.ListItem')).toHaveText([
    'Accounts', /^Servers127\.0\.0\.1:\d+$/, 'Appearance', 'Notifications', 'Usage', 'Data and Storage', 'About tau',
  ]);
  await expect(app.locator('.left-header.secondary').last()).toHaveText('Settings');
  // Accounts, and back to Settings
  await settings.locator('.ListItem').filter({ hasText: 'Accounts' }).click();
  await expect(app.locator('[data-tau-accounts]')).toBeVisible();
  await app.keyboard.press('Escape');
  await expect(settings).toBeVisible();

  await settings.locator('.ListItem').filter({ hasText: 'Appearance' }).click();
  await expect(app.locator('.left-header.secondary').last()).toContainText('Appearance');
  await expect(app.locator('.settings-content').last()).not.toContainText('Chat Wallpaper');
  await app.keyboard.press('Escape');
  await settings.locator('.ListItem').filter({ hasText: 'About tau' }).click();
  await expect(app.locator('.settings-content').last()).toContainText(/pi [0-9a-f]{7}/);
});

test('the accent where iOS has it: the user\'s bubble, "working" in the list, a call\'s spinner', async ({ app, api }) => {
  await api.chat('Accent other', ['hello']);
  const id = await api.chat('Accent busy', ['hello']);
  await app.locator('.chat-list .fullName').getByText('Accent other', { exact: true }).click();
  await expect(app.locator('.Message.own .message-content').last()).toHaveCSS('background-color', 'rgb(235, 108, 164)');
  await expect(app.locator('.Message.own .message-content').last()).toHaveCSS('color', 'rgb(255, 255, 255)');
  const gate = api.gate();
  await api.send(id, gate.command, { wait: false });
  const row = app.locator('.chat-list .ListItem').filter({ hasText: 'Accent busy' });
  await expect(row.locator('.typing-status')).toHaveCSS('color', 'rgb(235, 108, 164)');
  await row.click();
  const spinner = app.locator('[data-tau-part="tool"] .Spinner > *, [data-tau-part="tool"] [class*="spinner"] > *').first();
  await expect(spinner).toHaveCSS('background-color', 'rgb(235, 108, 164)');
  gate.open();
});

test('Cmd+K: New Chat first, then the chats newest first, no Saved Messages; typing filters; Enter opens', async ({ app, api }) => {
  await api.chat('Switch older', ['hello']);
  await api.chat('Switch newer', ['hello']);
  await expect(app.locator('.chat-list .fullName').getByText('Switch newer', { exact: true })).toBeVisible();
  const MOD = process.platform === 'darwin' ? 'Meta' : 'Control';
  await app.keyboard.press(`${MOD}+k`);
  const rows = app.locator('.ChatOrUserPicker .picker-list > *');
  await expect(rows.first()).toContainText('New Chat');
  const titles = await rows.allInnerTexts();
  const at = (title: string) => titles.findIndex((each) => each.includes(title));
  expect(at('Switch newer')).toBe(1);
  expect(at('Switch older')).toBeGreaterThan(1);
  expect(at('Saved Messages')).toBe(-1);
  // Down to the newest chat, Enter
  await app.keyboard.press('ArrowDown');
  await app.keyboard.press('Enter');
  await expect(app.locator('.MiddleHeader')).toContainText('Switch newer');
  // Typed: the matches only; Enter opens the first
  // (Once the last one has gone)
  await expect(app.locator('.ChatOrUserPicker')).toHaveCount(0);
  await app.keyboard.press(`${MOD}+k`);
  await expect(rows.first()).toContainText('New Chat');
  await app.keyboard.type('older');
  await expect(rows).toHaveCount(1);
  await expect(rows).toContainText('Switch older');
  await app.keyboard.press('Enter');
  await expect(app.locator('.MiddleHeader')).toContainText('Switch older');
  // Nothing typed, Enter: a new chat
  await expect(app.locator('.ChatOrUserPicker')).toHaveCount(0);
  await app.keyboard.press(`${MOD}+k`);
  await expect(rows.first()).toContainText('New Chat');
  await app.keyboard.press('Enter');
  await expect(app.locator('.MiddleHeader').getByText('New Chat')).toBeVisible();
});
