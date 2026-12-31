// Finding chats, and keeping them in order.

import { expect, open, test } from "nsh/test";

const SIZE = { width: 1400, height: 800, platform: "macos" as const, clock: {} };
const tabOf = (n: number, ...chats: number[]) => ({
  id: `t${n}`,
  tree: chats.length > 1 ? { kind: "split", axis: "row", ratio: 0.5, a: { kind: "pane", id: `p${n}` }, b: { kind: "pane", id: `p${n}1` } } : { kind: "pane", id: `p${n}` },
  focus: `p${n}`,
  zoom: null,
  pages: Object.fromEntries(chats.map((c, i) => [`p${n}${i || ""}`, { kind: "chat", key: `7fa1b2c3/${c}` }])),
});
const start = async (tabs: object[], aside: object[] = []) => {
  const app = await open("./App.fixture.tsx", {
    ...SIZE,
    storage: {
      "setup.v1": '["tabs","notify","keys"]',
      "extensions.off": '["blue-bubbles","broken-bubbles","duplicate-chat","word-count","copy","message-times","green-bubbles"]',
      server: '{"origin":"http://home:7878","token":"right"}',
      "workspace.last": "7fa1b2c3",
      "workspace.7fa1b2c3": JSON.stringify({ sessions: [{ id: "s1", name: "work", active: "t1", tabs }, ...(aside.length ? [{ id: "s2", name: "home", active: "t8", tabs: aside }] : [])], windows: [{ id: "main", session: "s1", tab: "t1" }], next: 100 }),
    },
  });
  await app.wait(300);
  return app;
};
type App = Awaited<ReturnType<typeof start>>;
const has = (app: App, words: string) => app.texts().some((t) => t.includes(words));
const tabs = (app: App) => app.texts("role:tab");
const run = async (app: App, command: string) => {
  await app.keyboard.press("shift+mod+p");
  await app.type("text:Search commands and tabs", command);
  await app.submit(`text:${command}`);
  await app.wait(100);
};

test("⌘P finds a chat by its name, and by what was said in it, there", async () => {
  const app = await start([tabOf(1, 1)]);
  await app.keyboard.press("mod+p");
  expect(app.texts()).toContain("Weekend in Suzhou");
  await app.type("text:Search chats", "chestnut");
  await app.wait(300);
  expect(app.texts()).toContain("Messages");
  await app.submit("text:chestnut");
  await app.wait(400);
  expect(has(app, "Six people on Saturday")).toBe(true);
  expect(app.texts()).toContain("1 of 1");
  await app.keyboard.press("escape");
  expect(app.texts()).not.toContain("1 of 1");
});

test("⌘F finds in the chat, and goes from one match to the next", async () => {
  const app = await start([tabOf(1, 1)]);
  await app.keyboard.press("mod+f");
  await app.type("text:Find in chat", "coat");
  await app.wait(300);
  expect(app.texts()).toContain("1 of 1");
  await app.type("text:coat", "zebra");
  await app.wait(300);
  expect(app.texts()).toContain("None");
});

test("an archived chat closes, one undo brings both back, and it is found among the archived", async () => {
  const app = await start([tabOf(1, 1), tabOf(2, 4)]);
  await app.keyboard.press("mod+2");
  await app.keyboard.press("shift+mod+a");
  await app.wait(100);
  expect(tabs(app).join()).not.toContain("Bike tyre");
  await app.press("label:Undo");
  await app.wait(200);
  expect(tabs(app).join()).toContain("Bike tyre");
  await app.keyboard.press("shift+mod+a");
  await run(app, "archived chats");
  await app.type("text:Search archived chats", "bike");
  await app.submit("text:bike");
  await app.wait(300);
  expect(has(app, "archived")).toBe(true);
  expect(has(app, "hold the valve")).toBe(true);
});

test("a tab with one chat gives the chat its name; with two the name is the tab's", async () => {
  const app = await start([tabOf(1, 1), tabOf(2, 4, 3)]);
  await app.rightClick("id:tab:t1");
  await app.chooseMenuItem("Rename Tab…");
  await app.type("id:menu-search", "Umbrella");
  await app.submit("id:menu-search");
  await app.wait(200);
  // In the tab and in the pane.
  expect(app.texts().filter((t) => t === "Umbrella").length).toBe(2);
  await app.rightClick("id:tab:t2");
  await app.chooseMenuItem("Rename Tab…");
  await app.type("id:menu-search", "Later");
  await app.submit("id:menu-search");
  expect(tabs(app)[1]).toContain("Later");
  await app.rightClick("id:tab:t2");
  await app.chooseMenuItem("Rename Tab…");
  await app.press("role:menuitem[Restore Default Title]");
  expect(tabs(app)[1]).toContain("Bike tyre");
});

test("Activity lists what works and what is new, and marks all as read", async () => {
  const app = await start([tabOf(1, 1)]);
  await app.press("label:Show Activity");
  expect(app.texts()).toContain("Working");
  expect(app.texts()).toContain("Weekend in Suzhou");
  expect(app.texts()).toContain("Dinner for six");
  await app.keyboard.press("escape");
  await run(app, "mark all as read");
  await app.wait(200);
  await app.keyboard.press("mod+.");
  expect(app.texts()).not.toContain("Dinner for six");
});

test("a chat can be marked as unread, and a tab be muted", async () => {
  const app = await start([tabOf(1, 1), tabOf(2, 4)]);
  await app.rightClick("id:tab:t2");
  await app.chooseMenuItem("Mark as Unread");
  await app.wait(200);
  await app.keyboard.press("mod+.");
  expect(app.texts().filter((t) => t === "Bike tyre").length).toBe(2);
  await app.keyboard.press("escape");
  await app.rightClick("id:tab:t2");
  await app.chooseMenuItem("Mute Tab");
  await app.rightClick("id:tab:t2");
  await app.chooseMenuItem("Unmute Tab");
});

test("⌘K goes to a session, or makes one of a name it does not know", async () => {
  const app = await start([tabOf(1, 1)], [tabOf(8, 3)]);
  await app.keyboard.press("mod+k");
  await app.type("text:Filter or create", "home");
  await app.submit("text:home");
  await app.wait(300);
  expect(has(app, "arrives at 8:27")).toBe(true);
  await app.keyboard.press("mod+k");
  await app.type("text:Filter or create", "lab");
  await app.submit("text:lab");
  await app.wait(300);
  expect(app.texts()).toContain("lab");
});

test("the palette finds tabs too, and the sidebar's filter keeps those that fit", async () => {
  const app = await start([tabOf(1, 1), tabOf(2, 4), tabOf(3, 3)]);
  await run(app, "train");
  expect(has(app, "arrives at 8:27")).toBe(true);
  await app.keyboard.press("mod+shift+s");
  expect(tabs(app).length).toBe(3);
  await app.press("label:Filter");
  await app.type("text:Filter", "bike");
  expect(tabs(app).length).toBe(1);
});

test("a chat archived or renamed while the server is away is so at once, after a restart, and then on the server", async () => {
  const before = await start([tabOf(1, 1), tabOf(2, 4)]);
  await before.press("label:do the server goes");
  await before.keyboard.press("mod+2");
  await before.keyboard.press("shift+mod+a");
  await before.wait(100);
  expect(tabs(before).join()).not.toContain("Bike tyre");
  await run(before, "Rename Tab…");
  await before.type("text:Rain tomorrow", "Umbrella weather");
  await before.submit("text:Umbrella weather");
  await before.wait(200);
  expect(tabs(before).join()).toContain("Umbrella weather");
  const kept = before.storage();
  expect(JSON.parse(kept["outbox.7fa1b2c3"]).requests.map((r: { method: string }) => r.method)).toEqual(["conversation.mark", "conversation.rename"]);
  const app = await open("./App.fixture.tsx", { ...SIZE, storage: kept });
  await app.wait(500);
  expect(tabs(app).join()).toContain("Umbrella weather");
  expect(JSON.parse(app.storage()["outbox.7fa1b2c3"]).requests).toEqual([]);
  await run(app, "archived chats");
  await app.type("text:Search archived chats", "bike");
  expect(has(app, "Bike tyre")).toBe(true);
});

/** The views of the chats' lists, in any tab that is still made. */
const lists = (app: App) => {
  const found: { hidden: boolean }[] = [];
  const look = (n: ReturnType<App["layoutTree"]>[number]) => (n.testID === "transcript" && found.push({ hidden: n.hidden }), n.children.forEach(look));
  app.layoutTree().forEach(look);
  return found;
};

test("a chat left is kept as it was, out of sight, until something happens in it, which then is new", async () => {
  const app = await start([tabOf(1, 1), tabOf(2, 4)]);
  await app.keyboard.press("mod+2");
  await app.wait(500);
  expect(lists(app)).toEqual([{ hidden: true }, { hidden: false }]);
  expect(has(app, "Do I need an umbrella")).toBe(false);
  // The keyboard is in the chat to be seen.
  await app.keyboard.press("v");
  await app.keyboard.press("mod+1");
  await app.wait(300);
  expect(lists(app)).toEqual([{ hidden: false }, { hidden: true }]);
  expect(app.value("id:composer:7fa1b2c3/1")).toBe("");
  await app.keyboard.press("f");
  expect(app.value("id:composer:7fa1b2c3/1")).toBe("f");
  await run(app, "Test: answer in the last chat");
  await app.wait(300);
  expect(lists(app)).toEqual([{ hidden: false }]);
  await app.keyboard.press("mod+.");
  expect(app.texts().filter((t) => t === "Bike tyre").length).toBe(2);
  await app.keyboard.press("escape");
  await app.keyboard.press("mod+2");
  await app.wait(500);
  expect(has(app, "Or patch it.")).toBe(true);
  expect(app.value("id:composer:7fa1b2c3/4")).toBe("v");
});
