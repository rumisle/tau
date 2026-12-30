import { expect, open, test } from "nsh/test";

const desktop = { width: 1600, height: 900, platform: "macos" as const, clock: {} };

test("the palette filters its commands as one types, and runs the highlighted one", async () => {
  const app = await open("./Lab.tsx", desktop);
  await app.keyboard.press("mod+shift+p");
  expect(app.texts()).toContain("Split Pane Right");
  await app.type("text:Search commands and tabs", "split");
  expect(app.texts()).toContain("Split Pane Down");
  expect(app.texts()).not.toContain("New Tab");
  await app.submit("text:split");
  expect(app.texts()).not.toContain("Split Pane Down");
});

test("the arrows move the palette's highlight, which Return runs", async () => {
  const app = await open("./Lab.tsx", desktop);
  const mains = () => app.texts().filter((t) => t === "main agent").length;
  const before = mains();
  await app.keyboard.press("mod+shift+p");
  await app.type("text:Search commands and tabs", "new");
  await app.keyboard.press("down");
  await app.submit("text:new");
  expect(mains()).toBe(before + 1);
});

test("a search finds tabs and sessions too, in groups, and shows what matched", async () => {
  const app = await open("./Lab.tsx", desktop);
  await app.keyboard.press("mod+shift+p");
  await app.type("text:Search commands and tabs", "rel");
  expect(app.texts()).toContain("Tabs");
  expect(app.texts()).toContain("Sessions");
  expect(app.texts()).toContain("This Mac › release");
  await app.submit("text:rel");
  expect(app.texts()).toContain("Draft the release notes for 0.9 from the commits since 0.8.");
});

test("the switcher makes a session of a name it does not know", async () => {
  const app = await open("./Lab.tsx", desktop);
  await app.keyboard.press("mod+k");
  expect(app.texts()).toContain("release");
  await app.type("text:Filter or create", "lab-notes");
  await app.submit("text:lab-notes");
  expect(app.texts()).toContain("lab-notes");
});

test("a pane dragged onto another tab goes there, beside that tab's pane, and the window stays", async () => {
  const app = await open("./Lab.tsx", desktop);
  await app.keyboard.press("mod+d");
  await app.drag("id:header:p10", "id:tab:t2");
  expect(app.texts()).not.toContain("No messages yet");
  expect(app.texts()).toContain("chat 8");
  await app.keyboard.press("mod+2");
  expect(app.texts()).toContain("No messages yet");
  expect(app.texts()).toContain("How fast should a search in the notes feel?");
});

test("the sidebar lists every session's tabs by host, and a press shows one", async () => {
  const app = await open("./Lab.tsx", desktop);
  await app.keyboard.press("mod+shift+s");
  for (const t of ["This Mac", "Remote", "tau", "release", "server", "notes", "server log"]) {
    expect(app.texts()).toContain(t);
  }
  await app.press("label:server log");
  expect(app.texts()).toContain("Did the server restart last night?");
  await app.keyboard.press("mod+/");
  expect(app.texts()).not.toContain("Remote");
  await app.keyboard.press("mod+/");
  expect(app.texts()).toContain("Remote");
});

test("a tab moved to a window of its own comes back when that window closes; a new window shows the same session", async () => {
  const app = await open("./Lab.tsx", desktop);
  await app.keyboard.press("mod+2");
  await app.keyboard.press("mod+shift+p");
  await app.type("text:Search commands and tabs", "move tab to new window");
  await app.submit("text:move tab to new window");
  const [main, alone] = app.windowIds();
  expect(app.windowIds().length).toBe(2);
  expect(app.texts()).toContain("Why the search is slow");
  await app.window(alone).pressClose();
  expect(app.windowIds()).toEqual([main]);
  await app.keyboard.press("mod+shift+n");
  expect(app.windowIds().length).toBe(2);
});

test("the sidebar's filter keeps the tabs whose title or session holds the text, of the hosts picked", async () => {
  const app = await open("./Lab.tsx", desktop);
  await app.keyboard.press("mod+shift+s");
  await app.press("label:Filter");
  await app.type("text:Filter", "log");
  expect(app.texts()).toContain("server log");
  expect(app.texts()).not.toContain("notes");
  await app.clear("text:log");
  await app.press("label:Remote");
  expect(app.texts()).toContain("notes");
  expect(app.texts()).not.toContain("server log");
});

test("a tab's menu renames it, and gives its name back; the middle button closes it", async () => {
  const app = await open("./Lab.tsx", desktop);
  // A second pane: in a tab with one chat, the chat itself would be renamed.
  await app.keyboard.press("mod+2");
  await app.keyboard.press("mod+d");
  await app.rightClick("id:tab:t2");
  await app.chooseMenuItem("Rename Tab…");
  await app.type("id:menu-search", "plans");
  await app.submit("id:menu-search");
  expect(app.texts()).toContain("plans");
  await app.rightClick("id:tab:t2");
  await app.chooseMenuItem("Rename Tab…");
  await app.press("text:Restore Default Title");
  expect(app.texts()).not.toContain("plans");
  expect(app.texts()).toContain("notes");
  await app.press("id:tab:t2", { button: "middle" });
  expect(app.texts()).not.toContain("notes");
});

test("the tab bar's menu closes the session, and the window comes to the one before it", async () => {
  const app = await open("./Lab.tsx", desktop);
  await app.keyboard.press("mod+k");
  await app.keyboard.press("mod+2");
  expect(app.texts()).toContain("release");
  await app.keyboard.press("mod+shift+p");
  await app.type("text:Search commands and tabs", "close session");
  await app.submit("text:close session");
  expect(app.texts()).toContain("main agent");
  await app.keyboard.press("mod+k");
  expect(app.texts()).not.toContain("release");
});

test("a message sent while the agent works waits at the end, saying when it goes in; its menu takes it back", async () => {
  const app = await open("./Lab.tsx", desktop);
  await app.type("id:composer:v1", "and then");
  await app.submit("id:composer:v1");
  expect(app.texts()).toContain("and then");
  expect(app.texts()).toContain("at the next step");
  await app.rightClick("text:and then");
  await app.chooseMenuItem("Delete");
  expect(app.texts()).not.toContain("and then");
});

test("a message sent while the agent is idle is a new turn", async () => {
  const app = await open("./Lab.tsx", desktop);
  await app.press("label:Stop");
  await app.type("id:composer:v1", "hello");
  await app.submit("id:composer:v1");
  expect(app.texts()).toContain("hello");
  expect(app.texts()).not.toContain("at the next step");
});

test("a new pane is a new chat, which says so", async () => {
  const app = await open("./Lab.tsx", desktop);
  await app.keyboard.press("mod+d");
  expect(app.texts()).toContain("No messages yet");
});

test("stop ends the run: what was running ends there, and says so", async () => {
  const app = await open("./Lab.tsx", desktop);
  await app.press("label:Stop");
  expect(app.texts().some((t) => t.startsWith("stopped after"))).toBe(true);
});

test("a run's line opens on its steps, and Show Every Step opens them all", async () => {
  const app = await open("./Lab.tsx", desktop);
  expect(app.texts()).not.toContain("src/db.ts:1-80");
  await app.press("label:Ran 2 commands, read 2 files");
  expect(app.texts()).toContain("src/db.ts:1-80");
  await app.press("label:Ran 2 commands, read 2 files");
  await app.keyboard.press("mod+shift+e");
  expect(app.texts()).toContain("src/db.ts:1-80");
});

test("a message is edited where it stands: the chat goes on from the new text, the old one a version away", async () => {
  const app = await open("./Lab.tsx", desktop);
  await app.press("label:Edit >> nth=0");
  expect(app.texts()).toContain("Saves as a new version");
  await app.type("id:edit", "Ask it another way");
  await app.keyboard.press("enter");
  expect(app.texts()).not.toContain("Saves as a new version");
  expect(app.texts().some((t) => t.startsWith("Ask it another way") || t.endsWith("Ask it another way"))).toBe(true);
  expect(app.texts()).not.toContain("Why the search is slow");
  expect(app.texts()).toContain("2 of 2");
  await app.press("label:Earlier Version");
  expect(app.texts()).toContain("1 of 2");
  expect(app.texts()).toContain("Why the search is slow");
});

test("a streaming answer changes its own text, and makes nothing else anew", async () => {
  const app = await open("./Lab.tsx", desktop);
  await app.press("label:Stop");
  await app.type("id:composer:v1", "hello");
  await app.keyboard.press("enter");
  await app.wait(6500);
  const before = app.workCounts().ops;
  await app.wait(1000);
  expect(app.workCounts().ops - before).toBeLessThan(1500);
});

test("a pane takes the focus wherever it is pressed: its title, a button, a row", async () => {
  const app = await open("./Lab.tsx", desktop);
  await app.keyboard.press("mod+d");
  const focus = () => app.texts()[2];
  expect(focus()).toBe("chat 8");
  await app.press("id:header:p1");
  expect(focus()).toBe("main agent");
  await app.press("id:header:p10");
  await app.press("label:Ran 2 commands, read 2 files");
  expect(focus()).toBe("main agent");
});

test("a subagent's card opens its chat beside, or on the side of the pane it is dropped at", async () => {
  const app = await open("./Lab.tsx", desktop);
  await app.press("id:subagent:research");
  expect(app.texts()).toContain("research subagent");
});

test("Cmd-plus draws the chat larger, Cmd-0 at its size again; the window around it stays", async () => {
  const app = await open("./Lab.tsx", desktop);
  const height = () => app.layout("label:Ran 2 commands, read 2 files")!.height;
  const bar = app.layout("id:tab:t1")!.height;
  await app.keyboard.press("mod+plus");
  expect(height()).toBeCloseTo(28 * 1.1, 0);
  expect(app.layout("id:tab:t1")!.height).toBe(bar);
  await app.keyboard.press("mod+0");
  expect(height()).toBe(28);
});

test("the model is picked by typing its name; the thinking stays where the model has it", async () => {
  const app = await open("./Lab.tsx", desktop);
  await app.press("id:model");
  expect(app.texts()).toContain("Recent");
  await app.type("id:models", "gemini");
  await app.submit("id:models");
  expect(app.texts()).toContain("Gemini 3 Pro");
  expect(app.texts()).not.toContain("Recent");
});

test("a run that ended without an answer says why, and Retry goes on", async () => {
  const app = await open("./Lab.tsx", desktop);
  await app.keyboard.press("mod+k");
  await app.type("text:Filter or create", "release");
  await app.submit("text:release");
  expect(app.texts()).toContain("The provider is over its limit");
  await app.press("label:Retry");
  expect(app.texts()).not.toContain("The provider is over its limit");
});

test("Cmd-A in a field, then more typing and a quote's menu: the app goes on", async () => {
  const app = await open("./Lab.tsx", desktop);
  await app.press("label:Edit >> nth=1");
  await app.keyboard.press("mod+a");
  await app.type("id:edit", "all of it anew");
  await app.keyboard.press("mod+a");
  await app.keyboard.press("backspace");
  await app.keyboard.press("escape");
  expect(app.texts()).not.toContain("Saves as a new version");
});

test("the time of what runs goes on, a second at a time", async () => {
  const app = await open("./Lab.tsx", desktop);
  await app.wait(1500);
  const shown = () => Number(app.texts().map((t) => /working for (\d+)s$/.exec(t)?.[1]).find(Boolean));
  const first = shown();
  await app.wait(2000);
  expect(shown() - first).toBe(2);
});

test("Escape alone never stops a run, with Shift it does, and what waited comes back to the field", async () => {
  const app = await open("./Lab.tsx", desktop);
  const working = () => app.texts().some((t) => t.includes("Steer "));
  await app.type("id:composer:v1", "and then");
  await app.submit("id:composer:v1");
  await app.keyboard.press("escape");
  await app.keyboard.press("escape");
  expect(working()).toBe(true);
  await app.keyboard.press("shift+escape");
  await app.wait(200);
  expect(app.texts()).not.toContain("at the next step");
  await app.press("label:Send");
  expect(app.texts()).toContain("and then");
});

test("a menu that closes gives the keyboard back to the field", async () => {
  const app = await open("./Lab.tsx", desktop);
  await app.press("label:Stop");
  await app.keyboard.press("mod+k");
  await app.keyboard.press("escape");
  await app.wait(200);
  for (const k of "zq") await app.keyboard.press(k);
  await app.keyboard.press("enter");
  expect(app.texts()).toContain("zq");
});

test("the app itself opens on its first page, which says what is wrong with an address", async () => {
  const app = await open("./App.tsx", desktop);
  await app.waitFor("text:Welcome to tau");
  expect(app.texts()).not.toContain("This Mac");
  await app.type("id:address", "two words");
  await app.submit("id:address");
  expect(app.texts()).toContain("Invalid address");
});

test("in the sidebar a tab is dragged to another session of its server, and not to another server's", async () => {
  const app = await open("./Lab.tsx", desktop);
  await app.keyboard.press("mod+shift+s");
  const order = () => app.texts().filter((t) => ["notes", "release notes", "server log", "release", "server"].includes(t));
  expect(order()).toEqual(["notes", "release", "release notes", "server", "server log"]);
  await app.drag("label:notes", "label:release notes");
  expect(order().slice(0, 3)).toEqual(["release", "notes", "release notes"]);
  await app.drag("label:notes", "label:server log");
  expect(order().slice(0, 3)).toEqual(["release", "notes", "release notes"]);
});

test("the sidebar's filter closes its servers on a press outside, and keeps its text", async () => {
  const app = await open("./Lab.tsx", desktop);
  await app.keyboard.press("mod+shift+s");
  await app.press("label:Filter");
  await app.type("text:Filter", "log");
  expect(app.texts()).toContain("All Servers");
  await app.press("id:header:p1");
  expect(app.texts()).not.toContain("All Servers");
  expect(app.texts()).not.toContain("notes");
});

test("a recorded shortcut runs its command, and the one it had does no more", async () => {
  const app = await open("./Lab.tsx", { ...desktop, storage: { "keys.v1": JSON.stringify({ "Undo Close": "mod+j" }) } });
  const tabs = () => app.texts().filter((t) => t === "main agent").length;
  const after = async (key: string) => (await app.keyboard.press(key), await app.wait(50), tabs());
  const all = await after("mod+t");
  const closed = await after("alt+mod+w");
  expect(closed).toBeLessThan(all);
  expect(await after("mod+shift+t")).toBe(closed);
  expect(await after("mod+j")).toBe(all);
});

test("the send button follows the field of a chat that left the window and came back", async () => {
  const app = await open("./Lab.tsx", desktop);
  await app.press("label:Stop");
  await app.keyboard.press("mod+2");
  await app.keyboard.press("mod+1");
  await app.type("id:composer:v1", "hello again");
  await app.press("label:Send");
  expect(app.texts().filter((t) => t.includes("Steer main agent"))).toHaveLength(1);
});

test("on the first page a tab with two panes is not closed into nothing", async () => {
  const app = await open("./App.tsx", desktop);
  await app.waitFor("text:Welcome to tau");
  await app.keyboard.press("mod+d");
  await app.keyboard.press("alt+mod+w");
  expect(app.texts().join()).toContain("Welcome to tau");
});

test("with one session the app does not speak of sessions, and ⌘N opens a tab", async () => {
  const app = await open("./Lab.tsx", desktop);
  const palette = async (what: string) => {
    await app.keyboard.press("mod+shift+p");
    await app.type("text:Search commands and tabs", what);
    await app.submit(`text:${what}`);
  };
  await app.keyboard.press("mod+shift+s");
  expect(app.texts()).toContain("release");
  await app.keyboard.press("mod+k");
  await app.keyboard.press("mod+3");
  await palette("close session");
  await palette("close session");
  expect(app.texts()).not.toContain("release");
  const tabs = () => app.texts().filter((t) => t === "release notes").length;
  const before = tabs();
  await app.keyboard.press("mod+n");
  expect(tabs()).toBe(before + 1);
  await palette("new session");
  await app.keyboard.press("mod+k");
  expect(app.texts()).toContain("New Session");
});
