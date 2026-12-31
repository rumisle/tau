// Writing to the agent, against the server in fake-server.ts, whose agent says back what it hears.

import { expect, open, test } from "nsh/test";

const layout = (...pages: string[]) => ({
  "workspace.last": "7fa1b2c3",
  "workspace.7fa1b2c3": JSON.stringify({
    sessions: [{ id: "s1", name: "tau", active: "t1", tabs: pages.map((c, i) => ({ id: `t${i + 1}`, tree: { kind: "pane", id: `p${i + 1}` }, focus: `p${i + 1}`, zoom: null, pages: { [`p${i + 1}`]: c === "new" ? { kind: "new", key: "n1" } : { kind: "chat", key: `7fa1b2c3/${c}` } } })) }],
    windows: [{ id: "main", session: "s1", tab: "t1" }],
    next: 10,
  }),
});
const QUIET = ["blue-bubbles", "broken-bubbles", "duplicate-chat", "word-count", "message-times", "green-bubbles", "copy"];
const start = async (pages = ["1"], more: Record<string, string> = {}) => {
  const app = await open("./App.fixture.tsx", { width: 1100, height: 720, platform: "macos", clock: {}, storage: { "setup.v1": '["tabs","notify","keys"]', "extensions.off": JSON.stringify(QUIET), server: '{"origin":"http://home:7878","token":"right"}', ...layout(...pages), ...more } });
  await app.wait(200);
  return app;
};
type App = Awaited<ReturnType<typeof start>>;
const has = (app: App, words: string) => app.texts().some((t) => t.includes(words));
const write = async (app: App, words: string, field = "7fa1b2c3/1") => {
  await app.type(`id:composer:${field}`, words);
  await app.submit(`id:composer:${field}`);
  await app.wait(400);
};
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

test("what is sent is answered, and its row stays as it goes from here to the server", async () => {
  const app = await start();
  await write(app, "And on Sunday?");
  expect(has(app, "You said: And on Sunday?")).toBe(true);
  expect(app.texts().filter((t) => t === "And on Sunday?").length).toBe(1);
  expect(has(app, "Message Rain tomorrow")).toBe(true);
});

test("while the agent works a message waits for it, comes back to the field with Up, and Stop gives it back too", async () => {
  const app = await start();
  await write(app, "Please take your time");
  expect(has(app, "Steer Rain tomorrow")).toBe(true);
  await write(app, "One more thing");
  expect(app.texts()).toContain("at the next step");
  await app.keyboard.press("up");
  await app.wait(200);
  expect(app.texts()).not.toContain("at the next step");
  await app.submit("id:composer:7fa1b2c3/1");
  await app.wait(200);
  expect(app.texts()).toContain("at the next step");
  await app.keyboard.press("shift+escape");
  await app.wait(500);
  expect(app.texts()).not.toContain("at the next step");
  expect(has(app, "stopped after")).toBe(true);
  await app.press("label:Send");
  await app.wait(500);
  expect(has(app, "You said: One more thing")).toBe(true);
});

test("a new tab becomes the chat it begins, and the model is the server's until another is picked", async () => {
  const app = await start(["new"]);
  expect(app.texts()).toContain("Claude Opus 5");
  await app.press("id:model");
  await app.type("id:models", "gpt");
  await app.submit("id:models");
  expect(app.texts()).toContain("GPT-6");
  await write(app, "Plan a picnic", "7fa1b2c3/n1");
  expect(app.texts("role:tab").some((t) => t.includes("Plan a picnic"))).toBe(true);
  expect(has(app, "You said: Plan a picnic")).toBe(true);
  expect(app.texts()).toContain("GPT-6");
  // The model was picked for this one.
  await app.keyboard.press("mod+t");
  expect(app.texts()).toContain("Claude Opus 5");
});

test("an edit is another version, and the first can be shown again", async () => {
  const app = await start();
  await app.press("label:Edit >> nth=1");
  expect(app.texts()).toContain("Saves as a new version");
  await app.keyboard.press("mod+a");
  await app.type("id:edit", "And on Monday?");
  await app.submit("id:edit");
  await app.wait(400);
  expect(has(app, "You said: And on Monday?")).toBe(true);
  expect(has(app, "three degrees in the morning")).toBe(false);
  expect(app.texts()).toContain("2 of 2");
});

test("an edit that is not sent yet is there after another start, and Escape can be undone", async () => {
  const first = await start();
  await first.press("label:Edit >> nth=1");
  await first.keyboard.press("mod+a");
  await first.type("id:edit", "And on Monday, by train?");
  await first.wait(1000);
  const app = await open("./App.fixture.tsx", { width: 1100, height: 720, platform: "macos", clock: {}, storage: first.storage() });
  await app.wait(400);
  expect(has(app, "And on Monday, by train?")).toBe(true);
  expect(app.texts()).toContain("Saves as a new version");
  await app.keyboard.press("escape");
  await app.wait(100);
  expect(has(app, "And on Monday, by train?")).toBe(false);
  await app.press("text:Undo");
  await app.wait(100);
  expect(has(app, "And on Monday, by train?")).toBe(true);
  await app.submit("id:edit");
  await app.wait(400);
  expect(has(app, "You said: And on Monday, by train?")).toBe(true);
});

test("Change Model works on a new tab, and what new chats run on outlives a lost connection", async () => {
  const app = await start(["new"]);
  await app.keyboard.press("shift+mod+m");
  await app.wait(100);
  await app.type("id:models", "gpt");
  await app.submit("id:models");
  await write(app, "Plan a picnic", "7fa1b2c3/n1");
  await run(app, "test: cut");
  await app.wait(3000);
  await app.keyboard.press("mod+t");
  await app.wait(200);
  expect(app.texts()).toContain("Claude Opus 5");
});

test("a fork opens beside, with what was said until there", async () => {
  const app = await start();
  await app.press("label:Fork from Here >> nth=0");
  await app.wait(300);
  expect(has(app, "Rain tomorrow (fork)")).toBe(true);
  expect(app.texts().filter((t) => t === "Do I need an umbrella tomorrow?").length).toBe(2);
  expect(app.texts().filter((t) => t === "And on Friday?").length).toBe(1);
});

test("what was written stays in its chat, also after another start", async () => {
  const app = await start(["1", "4"]);
  await app.type("id:composer:7fa1b2c3/1", "half a thought");
  await app.keyboard.press("mod+2");
  await app.keyboard.press("mod+1");
  await app.wait(700);
  const again = await open("./App.fixture.tsx", { width: 1100, height: 720, platform: "macos", clock: {}, storage: app.storage() });
  await again.wait(300);
  await again.submit("id:composer:7fa1b2c3/1");
  await again.wait(400);
  expect(has(again, "You said: half a thought")).toBe(true);
});

test("written while the server is away, it goes when that is back", async () => {
  const app = await start();
  await run(app, "test: cut");
  await write(app, "Are you there?");
  await app.wait(2000);
  expect(has(app, "You said: Are you there?")).toBe(true);
});

test("⌘-plus draws the chat larger, and ⌘0 as it was", async () => {
  const app = await start();
  const height = () => app.layout("label:Ran 2 commands")!.height;
  await app.keyboard.press("mod+plus");
  expect(height()).toBeCloseTo(28 * 1.1, 0);
  await app.keyboard.press("mod+0");
  expect(height()).toBe(28);
});

test("Escape alone never stops a run", async () => {
  const app = await start();
  await write(app, "Please take your time");
  await app.keyboard.press("escape");
  await app.keyboard.press("escape");
  expect(has(app, "Steer Rain tomorrow")).toBe(true);
});

test("a menu that closes gives the keyboard back to the field", async () => {
  const app = await start();
  for (const menu of ["mod+k", "mod+p", "shift+mod+p"]) {
    await app.keyboard.press(menu);
    await app.keyboard.press("escape");
    await app.wait(200);
  }
  for (const k of ["z", "q", "enter"]) await app.keyboard.press(k);
  await app.wait(400);
  expect(has(app, "You said: zq")).toBe(true);
});

test("⌘A in a field, then more typing: the app goes on", async () => {
  const app = await start();
  await app.press("label:Edit >> nth=1");
  await app.keyboard.press("mod+a");
  await app.type("id:edit", "all of it anew");
  await app.keyboard.press("mod+a");
  await app.keyboard.press("backspace");
  await app.keyboard.press("escape");
  expect(app.texts()).not.toContain("Saves as a new version");
});

test("the time of what runs goes on, a second at a time, and little else is drawn for it", async () => {
  const app = await start();
  await write(app, "Please take your time");
  await app.wait(1500);
  const shown = () => Number(app.texts().map((t) => /working for (\d+)s$/.exec(t)?.[1]).find(Boolean));
  const [first, ops] = [shown(), app.workCounts().ops];
  await app.wait(2000);
  expect(shown() - first).toBe(2);
  expect(app.workCounts().ops - ops).toBeLessThan(300);
});

test("the send button follows the field of a chat that left the window and came back", async () => {
  const app = await start(["1", "4"]);
  await app.keyboard.press("mod+2");
  await app.keyboard.press("mod+1");
  await app.type("id:composer:7fa1b2c3/1", "hello again");
  await app.press("label:Send");
  await app.wait(400);
  expect(has(app, "You said: hello again")).toBe(true);
});

test("a pane takes the focus wherever it is pressed", async () => {
  const app = await start();
  await app.keyboard.press("mod+d");
  await app.press("label:Ran 2 commands");
  await app.keyboard.press("mod+w");
  await app.wait(200);
  expect(has(app, "three degrees in the morning")).toBe(false);
});

test("a long message wraps in a narrow pane, also beside what an extension puts there", async () => {
  for (const off of [QUIET, QUIET.filter((x) => x !== "message-times")]) {
    const app = await start(["2"], { "extensions.off": JSON.stringify(off) });
    await app.keyboard.press("mod+d");
    await app.wait(300);
    const words = app.layout("text:Six people on Saturday, one of them eats no meat. What can I cook that is mostly done the day before?")!;
    expect(words.x).toBeGreaterThan(20);
    expect(words.height).toBeGreaterThan(30);
  }
});
