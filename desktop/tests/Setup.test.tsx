// The first launch.

import { expect, open, test } from "nsh/test";

test("the first launch connects, shows its steps once, and then a new tab", async () => {
  const app = await open("./App.fixture.tsx", { width: 1100, height: 720, platform: "macos", clock: {}, storage: { "extensions.off": '["blue-bubbles","broken-bubbles","duplicate-chat"]' } });
  await app.wait(300);
  expect(app.texts()).toContain("Welcome to tau");
  await app.type("id:address", "http://home:7878");
  await app.press("role:button[Connect]");
  await app.wait(300);
  expect(app.texts()).toContain("Enter the token for home:7878");
  await app.type("id:token", "right");
  await app.submit("id:token");
  await app.wait(500);
  expect(app.texts()).toContain("Tab Layout");
  await app.press("role:button[Continue]");
  await app.wait(300);
  if (app.texts().includes("Get notified when a chat finishes.")) await app.press("role:button[Skip]"), await app.wait(300);
  expect(app.texts()).toContain("Keyboard Shortcuts");
  expect(app.texts()).toContain("Archive");
  await app.press("role:button[Done]");
  await app.wait(300);
  expect(app.texts().some((t) => t.includes("Ask anything"))).toBe(true);
  expect(JSON.parse(app.storage()["setup.v1"])).toContain("keys");
  // Not again at the next one.
  const again = await open("./App.fixture.tsx", { width: 1100, height: 720, platform: "macos", clock: {}, storage: app.storage() });
  await again.wait(500);
  expect(again.texts().some((t) => t.includes("Ask anything"))).toBe(true);
});
