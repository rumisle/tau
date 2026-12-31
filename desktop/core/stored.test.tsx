// What was kept on this computer and can't be read must not keep the app from starting.

import { expect, open, test } from "nsh/test";

const SERVER = '{"origin":"http://home:7878","token":"right"}';
const KEYS = ["extensions.off", "shortcuts", "setup.v1", "workspace.7fa1b2c3", "tabs.look", "drafts", "reading", "outbox.7fa1b2c3", "extensions.hang", "extensions.starting", "models.recent", "theme.v1", "appearance.v1", "chat.zoom", "tabs.next", "notify.v1"];

for (const bad of ['{"a":', "7", '{"a":1}', "[[1]]", '[null]', "null", '"tabs"'])
  test(`with ${bad} in every place the app starts, with its extensions`, async () => {
    const app = await open("../tests/App.fixture.tsx", { width: 1100, height: 720, platform: "macos", clock: {}, storage: { server: SERVER, "workspace.last": "7fa1b2c3", ...Object.fromEntries(KEYS.map((k) => [k, bad])) } });
    await app.wait(700);
    for (const b of ["Continue", "Skip", "Done"]) if (app.count(`role:button[${b}]`)) await app.press(`role:button[${b}]`), await app.wait(400);
    expect(app.texts().some((t) => t.includes("Ask anything"))).toBe(true);
    await app.keyboard.press("mod+p");
    await app.type("text:Search chats", "tyre");
    await app.wait(300);
    expect(app.texts().some((t) => t.includes("Bike tyre"))).toBe(true);
  });

test("what can't be read is put aside, and without a server the first page shows", async () => {
  const app = await open("../tests/App.fixture.tsx", { width: 1100, height: 720, platform: "macos", clock: {}, storage: { server: '{"origin":', drafts: '{"7fa1b2c3/1":{"text":"half a tho' } });
  await app.wait(500);
  expect(app.texts()).toContain("Welcome to tau");
  expect(app.storage()["server.unread"]).toBe('{"origin":');
});
