// The settings: the app's own, and what is kept on the server.

import { expect, open, test } from "nsh/test";

const start = async () => {
  const app = await open("./App.fixture.tsx", {
    width: 1100, height: 720, platform: "macos", clock: {},
    storage: {
      "setup.v1": '["tabs","notify","keys"]',
      "extensions.off": '["blue-bubbles","broken-bubbles","duplicate-chat","word-count","copy","message-times","green-bubbles"]',
      server: '{"origin":"http://home:7878","token":"right"}',
      "workspace.last": "7fa1b2c3",
      "workspace.7fa1b2c3": JSON.stringify({ sessions: [{ id: "s1", name: "tau", active: "t1", tabs: [{ id: "t1", tree: { kind: "pane", id: "p1" }, focus: "p1", zoom: null, pages: { p1: { kind: "chat", key: "7fa1b2c3/1" } } }] }], windows: [{ id: "main", session: "s1", tab: "t1" }], next: 10 }),
    },
  });
  await app.wait(200);
  await app.keyboard.press("mod+,");
  return app;
};
type App = Awaited<ReturnType<typeof start>>;
const page = async (app: App, name: string) => (await app.press(`role:tab[${name}]`), await app.wait(100));
const has = (app: App, words: string) => app.texts().some((t) => t.includes(words));

test("General has what each extension puts there", async () => {
  const app = await start();
  for (const t of ["Appearance", "Text size", "Tabs", "Notifications", "Tab layout"]) expect(app.texts()).toContain(t);
  await app.press("role:radio[Sidebar]");
  expect(app.count("label:Hide Sidebar")).toBe(1);
  await app.press("role:radio[Dark]");
  expect(JSON.parse(JSON.stringify(app.storage()))).toMatchObject({ "tabs.look": '{"side":true,"shown":true}' });
});

test("the server's page: its name, what new chats run on, and when they are compacted", async () => {
  const app = await start();
  await page(app, "home");
  for (const t of ["Connected", "New Chats", "Claude Opus 5", "Context", "Agents", "Time zone"]) expect(app.texts()).toContain(t);
  await app.press("role:button[Default model]");
  await app.type("text:Search models", "gpt");
  await app.submit("text:gpt");
  await app.wait(100);
  expect(app.texts()).toContain("GPT-6");
  expect(app.texts()).toContain("New Chats");
  await app.press("role:switch[Auto-compact]");
  await app.wait(50);
  expect(app.texts()).not.toContain("Compact at");
});

test("accounts show their limits, usage its models and chats", async () => {
  const app = await start();
  await page(app, "Accounts");
  for (const t of ["me@home.example", "42%", "91%"]) expect(app.texts()).toContain(t);
  await app.press("role:button[Add Account…]");
  expect(app.texts()).toContain("Sign In to a Provider");
  await page(app, "Usage");
  for (const t of ["$48.60", "+22%", "Weekend in Suzhou"]) expect(app.texts()).toContain(t);
});

test("a timer opens, is paused, and leads to its chat; Back goes back", async () => {
  const app = await start();
  await page(app, "Timers");
  await app.press("text:Umbrella");
  await app.wait(100);
  expect(has(app, "Look at the forecast")).toBe(true);
  await app.press("role:button[Pause]");
  await app.wait(100);
  expect(app.texts()).toContain("Paused");
  await app.press("role:button[Back]");
  expect(app.texts()).toContain("Umbrella");
});

test("a memory file is edited, and saved; one left unsaved says so", async () => {
  const app = await start();
  await page(app, "Memory");
  expect(app.texts()).toContain("Who the user is");
  await app.press("text:profile.md");
  await app.wait(100);
  await app.type("label:Text", "\n- Has a dog");
  await app.press("role:button[Back]");
  expect(app.texts()).toContain("Not saved");
  await app.press("text:profile.md");
  await app.wait(100);
  await app.press("role:button[Save]");
  await app.wait(100);
  await app.press("role:button[Back]");
  expect(app.texts()).not.toContain("Not saved");
});

test("the search finds a setting by its name, and goes to its page", async () => {
  const app = await start();
  await app.type("text:Search settings", "compact");
  expect(app.texts()).toContain("Auto-Compact");
  await app.submit("text:compact");
  expect(app.texts()).toContain("Auto-compact");
});

test("an edit of a memory file is still there after a restart, and is saved also if the file was deleted elsewhere", async () => {
  const before = await start();
  await page(before, "Memory");
  await before.press("text:profile.md");
  await before.wait(100);
  await before.type("label:Text", "\n- Has a dog");
  await before.wait(500);
  const app = await open("./App.fixture.tsx", { width: 1100, height: 720, platform: "macos", clock: {}, storage: before.storage() });
  await app.wait(200);
  await app.keyboard.press("mod+,");
  await page(app, "Memory");
  expect(app.texts()).toContain("Not saved");
  await app.press("text:profile.md");
  await app.wait(100);
  expect(app.value("label:Text")).toContain("Has a dog");
  await app.press("label:do the memory file is deleted");
  await app.press("role:button[Save]");
  await app.wait(100);
  expect(has(app, "deleted elsewhere")).toBe(true);
  await app.press("role:button[Save]");
  await app.wait(100);
  expect(has(app, "deleted elsewhere")).toBe(false);
  expect(app.value("label:Text")).toContain("Has a dog");
});

test("a page opened while the server is away is filled once it is back", async () => {
  const app = await start();
  await app.press("label:do the server goes");
  await app.wait(100);
  await page(app, "Timers");
  expect(app.texts()).toContain("The server can't be reached");
  await app.press("label:do the server is back");
  await app.wait(3000);
  expect(app.texts()).toContain("Umbrella");
});
