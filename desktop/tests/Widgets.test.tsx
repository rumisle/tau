// Widgets. What is in the page needs a real web view: `nsh test Widgets.test.tsx --target macos --headless` on a Mac.

import { expect, open, test } from "nsh/test";

const start = () =>
  open("./App.fixture.tsx", {
    width: 1300,
    height: 800,
    platform: "macos",
    storage: {
      server: '{"origin":"http://home:7878","token":"right"}',
      "setup.v1": '["tabs","notify","keys"]',
      "extensions.off": '["blue-bubbles","broken-bubbles","duplicate-chat"]',
      "workspace.last": "7fa1b2c3",
      "workspace.7fa1b2c3": JSON.stringify({ sessions: [{ id: "s1", name: "tau", active: "t1", tabs: [{ id: "t1", tree: { kind: "pane", id: "p1" }, focus: "p1", zoom: null, pages: { p1: { kind: "chat", key: "7fa1b2c3/8" } } }] }], windows: [{ id: "main", session: "s1", tab: "t1" }], next: 100 }),
    },
  });
type App = Awaited<ReturnType<typeof start>>;
const run = async (app: App, command: string) => {
  const to = /^go to (.*)$/.exec(command)?.[1];
  if (to) {
    await app.keyboard.press("mod+p");
    await app.type("text:Search chats", to);
    return app.submit(`text:${to}`);
  }
  await app.keyboard.press("shift+mod+p");
  await app.type("text:Search commands and tabs", command);
  await app.submit(`text:${command}`);
};

test("a widget has a card in its chat, which opens it beside, once, and the palette finds it", async () => {
  const app = await start();
  expect(app.texts()).toContain("Packing");
  await app.press("id:widget-card:1");
  expect(app.count("id:widget:1")).toBe(1);
  await app.press("id:widget-card:1");
  await run(app, "packing");
  expect(app.count("id:widget:1")).toBe(1);
  await run(app, "Test: a second version");
  await app.waitFor("text:2 of 2");
  await app.press("role:button[Older Version]");
  expect(app.texts()).toContain("1 of 2");
});

test("a widget goes on while another tab is shown, and a pane comes in only once", async () => {
  const app = await start();
  await app.press("id:widget-card:1");
  const comes = () => app.viewStyle("id:header:p100")!.effectiveOpacity;
  await app.wait(600);
  expect(comes()).toBe(1);
  await app.keyboard.press("mod+t");
  await app.wait(100);
  expect(app.shows("id:widget:1")).toBe(false);
  await app.keyboard.press("mod+1");
  expect([app.shows("id:widget:1"), comes()]).toEqual([true, 1]);
  // It was asked for once.
  expect(app.texts().find((t) => t.startsWith("The widget:"))).toBe("The widget: source 1");
});
