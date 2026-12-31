import { expect, open, test } from "nsh/test";

const QUIET = ["blue-bubbles", "broken-bubbles", "duplicate-chat"];
/** One chat in a tab, and more in tabs of their own. */
const layout = (...chats: string[]) => ({
  "workspace.last": "7fa1b2c3",
  "workspace.7fa1b2c3": JSON.stringify({
    sessions: [{ id: "s1", name: "tau", active: "t1", tabs: chats.map((c, i) => ({ id: `t${i + 1}`, tree: { kind: "pane", id: `p${i + 1}` }, focus: `p${i + 1}`, zoom: null, pages: { [`p${i + 1}`]: c === "new" ? { kind: "new", key: "n1" } : { kind: "chat", key: `7fa1b2c3/${c}` } } })) }],
    windows: [{ id: "main", session: "s1", tab: "t1" }],
    next: 10,
  }),
});
const start = (off = QUIET, more: Record<string, string> = {}) => open("./App.fixture.tsx", { width: 1100, height: 720, platform: "macos", clock: {}, storage: { "setup.v1": '["tabs","notify","keys"]', "extensions.off": JSON.stringify(off), server: '{"origin":"http://home:7878","token":"right"}', shell: "chat-list", ...layout("1"), ...more } });
type App = Awaited<ReturnType<typeof start>>;
const settings = async (app: App, page = "Extensions") => {
  await app.keyboard.press("mod+,");
  await app.press(`role:tab[${page}]`);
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
const has = (app: App, words: string) => app.texts().some((t) => t.includes(words));

test("switches change the chat at once, and a broken one leaves the built-in bubble", async () => {
  const app = await start(["green-bubbles", ...QUIET]);
  expect(app.texts()).toContain("22 words");
  await settings(app);
  await app.press("role:switch[Word Count]");
  expect(app.texts()).not.toContain("22 words");
  await app.press("role:switch[Broken Bubbles]");
  expect(app.texts()).toContain("Do I need an umbrella tomorrow?");
  expect(app.texts()).toContain("Not working: This one never works");
  await app.press("role:switch[Broken Bubbles]");
  expect(app.texts()).not.toContain("Not working: This one never works");
});

test("a second extension that draws the same component is turned away, and says by whom", async () => {
  const app = await start();
  const says = "Green Bubbles changes the same thing. Turn it off first.";
  await settings(app);
  await app.press("role:switch[Blue Bubbles]");
  expect(app.texts()).toContain(says);
  await app.press("role:switch[Green Bubbles]");
  await app.press("role:switch[Blue Bubbles]");
  expect(app.texts()).not.toContain(says);
});

test("a message drawn in another colour is still a message: it can be selected, and keeps its menu", async () => {
  const app = await start(["broken-bubbles", "duplicate-chat"]);
  await app.rightClick("text:Do I need an umbrella tomorrow?");
  expect(JSON.stringify(app.menu())).toContain("Fork from Here");
  await app.closeMenu();
});

test("a photo opens large with a click, and goes with Escape", async () => {
  const app = await start(QUIET, { shell: "tabs" });
  await app.press("label:cat.png");
  expect(app.count("label:Photo")).toBe(1);
  await app.keyboard.press("escape");
  expect(app.count("label:Photo")).toBe(0);
  await app.press("label:cat.png");
  expect(app.count("label:Photo")).toBe(1);
  await app.keyboard.press("escape");
  await app.wait(100);
  await app.keyboard.press("a");
  expect(has(app, "a")).toBe(true);
});

test("the chat has no switch, as everything stands on it", async () => {
  const app = await start();
  await settings(app);
  expect(app.count("role:switch[Chat]")).toBe(0);
  expect(app.count("role:switch[Copy]")).toBe(1);
});

test("the palette finds a command by its letters and runs it, and Escape closes it", async () => {
  const app = await start();
  await app.keyboard.press("shift+mod+p");
  expect(app.texts()).toContain("Toggle Dark Mode");
  await app.type("text:Search commands and tabs", "off green");
  await app.submit("text:off green");
  expect(app.texts()).not.toContain("Run");
  await app.keyboard.press("shift+mod+p");
  await app.type("text:Search commands and tabs", "green");
  expect(app.texts().join("")).toContain("Turn On Green Bubbles");
  await app.keyboard.press("escape");
  expect(app.texts()).not.toContain("Run");
});

const both = "Duplicate Chat has ⇧⌘P. Choose another to use it here.";

test("two commands may want one shortcut: the first gets it, and the other says so", async () => {
  const app = await start();
  await settings(app);
  await app.press("role:switch[Duplicate Chat]");
  await app.press("role:tab[Shortcuts]");
  expect(app.texts()).toContain(both);
  await app.press("role:tab[Extensions]");
  await app.press("role:switch[Duplicate Chat]");
  await app.press("role:tab[Shortcuts]");
  expect(app.texts()).not.toContain(both);
});

test("a shortcut the user chose is kept, and goes before any other", async () => {
  const app = await start(QUIET.slice(0, 2), { shortcuts: '[["palette/open","shift+mod+p"]]' });
  await settings(app, "Shortcuts");
  expect(app.texts()).toContain("Command Palette has ⇧⌘P. Choose another to use it here.");
  expect(app.texts()).not.toContain(both);
});

test("a list opened by the keyboard starts at its first row, wherever the mouse rests", async () => {
  const app = await start();
  await app.keyboard.press("shift+mod+p");
  const row = "text:Toggle Dark Mode";
  await app.hover(row);
  const lit = () => {
    const all: boolean[] = [];
    const walk = (n: ReturnType<App["accessibility"]>) => n && (n.role === "menuitem" && all.push(!!n.selected), n.children.forEach(walk));
    walk(app.accessibility());
    return all.indexOf(true);
  };
  const there = lit();
  await app.keyboard.press("escape");
  await app.keyboard.press("shift+mod+p");
  // What Windows says as the list comes to lie under the mouse.
  await app.hover(row);
  expect([there > 0, lit()]).toEqual([true, 0]);
});

test("one shortcut is recorded at a time: the next key is no shortcut any more", async () => {
  const app = await start();
  await settings(app, "Shortcuts");
  await app.press("label:Command Palette Shortcut");
  await app.keyboard.press("ctrl+alt+y");
  await app.keyboard.press("f9");
  expect(JSON.parse(app.storage()["shortcuts"])).toEqual([["palette/open", "ctrl+alt+y"]]);
});

test("an extension reads what another provides, and its command is there only with an answer", async () => {
  const app = await start(QUIET, { ...layout("99") });
  const inPalette = async () => {
    await app.keyboard.press("shift+mod+p");
    await app.type("text:Search commands and tabs", "copy answer");
    const there = !app.texts().includes("No results");
    await app.keyboard.press("escape");
    return there;
  };
  expect(await inPalette()).toBe(false);
  await app.press("role:tab[Bike tyre]");
  expect(await inPalette()).toBe(true);
});

test("the shell shows chats, by click and by command", async () => {
  const app = await start();
  await app.press("role:tab[Dinner for six]");
  await app.waitUntil(() => has(app, "mushroom and chestnut"));
  await app.keyboard.press("shift+mod+]");
  await app.waitUntil(() => has(app, "Which train"));
});

test("another shell takes the window, and only its own commands are there", async () => {
  const app = await start(QUIET, { shell: "one-chat" });
  expect(app.texts()).not.toContain("Bike tyre");
  await run(app, "go to bike");
  expect(app.texts()).toContain("Bike tyre");
  await app.keyboard.press("shift+mod+p");
  await app.type("text:Search commands and tabs", "next chat");
  expect(app.texts()).toContain("No results");
});

test("a shell that breaks leaves a way back, and one that is gone too", async () => {
  for (const [shell, why] of [["broken-shell", "This one never works."], ["not-there", "It isn't installed."]]) {
    const app = await start(QUIET, { shell });
    expect(app.texts()).toContain(why);
    await app.press("role:button[Open Settings]");
    expect(app.windowIds()).toContain("settings");
    await app.press("role:button[Use Tabs]");
    expect(has(app, "can't be shown")).toBe(false);
    expect(app.count("role:tab[Rain tomorrow]")).toBe(1);
  }
});

test("only the chat on screen is followed, and what comes into it shows at once", async () => {
  const app = await start();
  expect(app.texts()).toContain("Told of: 1");
  await run(app, "answer in the first");
  expect(app.texts().filter((t) => t.includes("sunny after all")).length).toBe(2);
  await app.press("role:tab[Bike tyre]");
  expect(app.texts()).toContain("Told of: 4");
  await run(app, "answer in the first");
  // Only in the list.
  expect(app.texts().filter((t) => t.includes("sunny after all")).length).toBe(1);
});

test("after a lost connection the chat goes on from where it was", async () => {
  const app = await start(QUIET, { ...layout("4") });
  await run(app, "cut the connection");
  expect(has(app, "hold the valve")).toBe(true);
  await run(app, "answer in the last");
  await app.waitUntil(() => app.texts().includes("Told of: 4"));
  expect(app.texts().filter((t) => t.includes("Or patch it")).length).toBe(2);
  expect(has(app, "Connecting")).toBe(false);
});

test("the chat used last is there again, in whichever shell", async () => {
  const app = await start(QUIET, { ...layout("2") });
  expect(app.texts()).toContain("Told of: 2");
  await run(app, "use one chat");
  expect(app.texts()).toContain("Dinner for six");
  expect(app.texts()).toContain("Told of: 2");
});

test("with nothing open there is a new page, to write a first message on", async () => {
  for (const shell of ["one-chat", "chat-list", "tabs"]) {
    const app = await start(QUIET, { shell, ...layout("new") });
    expect(app.texts()).toContain("Told of: ");
    expect(app.count("id:composer:7fa1b2c3/n1")).toBe(1);
    await run(app, "go to bike");
    expect(app.texts()).toContain("Told of: 4");
    expect(app.count("id:composer:7fa1b2c3/n1")).toBe(0);
  }
});

test("a window with one chat says why there is none", async () => {
  const app = await start(QUIET, { shell: "one-chat", server: '{"origin":"http://home:7878","token":"wrong"}' });
  await app.waitUntil(() => has(app, "home:7878 doesn't accept the token any more"));
});

test("a chat that is gone says so", async () => {
  const app = await start(QUIET, { shell: "one-chat", ...layout("99") });
  expect(app.texts()).toContain("This chat isn't on the server any more");
});

test("without a server the window asks for one, and says what is wrong", async () => {
  const app = await start(QUIET, { server: "null" });
  const field = "text:Paste a setup link or enter an address";
  await app.type(field, "http://home:7878");
  await app.press("role:button[Connect]");
  expect(has(app, "Enter the token for home")).toBe(true);
  await app.type("text:Token", "wrong");
  await app.press("role:button[Connect]");
  expect(app.texts()).toContain("Incorrect token");
  await app.clear("text:wrong");
  await app.type("text:Token", "right");
  await app.press("role:button[Connect]");
  expect(app.texts()).toContain("Bike tyre");
  expect(JSON.parse(app.storage().server)).toEqual({ origin: "http://home:7878", token: "right", machine: "home", key: "7fa1b2c3" });
});

test("a setup link connects at once", async () => {
  const app = await start(QUIET, { server: "null" });
  await app.paste("id:address", { text: "http://home:7878/#token=right" });
  expect(app.texts()).toContain("Bike tyre");
});

test("a new version of the shell in use is drawn at once, and the one before comes back", async () => {
  const app = await start();
  await run(app, "another chat list");
  expect(app.texts()).toContain("Another list");
  expect(app.texts()).not.toContain("Bike tyre");
  await run(app, "without it");
  expect(app.texts()).toContain("Bike tyre");
});

test("a new version of an extension draws its own components anew, and one that can't goes back", async () => {
  const app = await start();
  await run(app, "a chat of version 1");
  await app.waitUntil(() => has(app, "Drawn by one"));
  await run(app, "a chat of version 2");
  await app.waitUntil(() => has(app, "Drawn by two"));
  expect(app.texts()).not.toContain("Drawn by one");
  await run(app, "a chat of version bad");
  await settings(app);
  await app.waitUntil(() => has(app, "The last change was undone: Can't draw"));
  expect(app.texts()).toContain("Drawn by two");
  // Nobody else is blamed.
  expect(has(app, "Not working")).toBe(false);
});

test("disconnecting takes the chats away, and another server can be connected to", async () => {
  const app = await start();
  app.onDialog(() => "Remove");
  await settings(app, "home");
  await app.press("role:button[Remove…]");
  expect(has(app, "Bike tyre")).toBe(false);
  expect(has(app, "Welcome to tau")).toBe(true);
  expect(app.storage().server).toBe("null");
  await app.keyboard.press("mod+w");
  await app.paste("id:address", { text: "http://home:7878/#token=right" });
  expect(app.texts()).toContain("Bike tyre");
});

test("from the app before this one: the server used last, its shortcuts by the commands' titles, and the other servers to choose", async () => {
  const servers = [{ origin: "http://home:7878", token: "right" }, { origin: "http://away:7878", token: "x", machine: "away" }];
  const app = await open("./App.fixture.tsx", {
    width: 1100, height: 720, platform: "macos", clock: {},
    storage: { "setup.v1": '["tabs","notify","keys"]', "servers.v1": JSON.stringify(servers), "keys.v1": '{"New Tab":"mod+b","Gone":"mod+g"}', "workspace.v3": '{"sessions":[{"id":"s1","host":"home:7878","tabs":[]}],"windows":[{"id":"main","session":"s1"}]}' },
  });
  await app.wait(500);
  expect(app.storage().shortcuts).toBe('[["tabs/new","mod+b"]]');
  app.onDialog(() => "Remove");
  await settings(app, "home");
  await app.press("role:button[Remove…]");
  await app.keyboard.press("mod+w");
  expect(app.texts()).toContain("away");
  // It is not there, and says so.
  await app.press("role:button[away]");
  await app.wait(20_000);
  expect(has(app, "Welcome to tau")).toBe(true);
});

test("a server half is read and asked as if it were here", async () => {
  const app = await start();
  expect(has(app, "On the server: Milk.")).toBe(true);
  await run(app, "Test: ask the server");
  expect(has(app, "On the server: Milk,Bread. 2 things, and Nobody answers list.gone")).toBe(true);
  await run(app, "Test: cut the connection");
  expect(has(app, "On the server: Milk,Bread.")).toBe(true);
  app.onDialog(() => "Remove");
  await settings(app, "home");
  await app.press("role:button[Remove…]");
  expect(has(app, "On the server: nothing.")).toBe(true);
});

test("what is off is off in every app, and one that is only on the server has its switch here", async () => {
  const app = await start();
  // The server did not know yet what was off here.
  await settings(app);
  expect(app.texts()).toContain("Only on the server.");
  await app.press("role:switch[List]");
  expect(JSON.parse(app.storage()["extensions.off"])).toEqual([...QUIET, "list"]);
  await app.keyboard.press("mod+w");
  await run(app, "Test: turned off elsewhere");
  await settings(app);
  expect(app.texts()).not.toContain("22 words");
  expect(app.texts()).toContain("Not working: No key");
  expect(JSON.parse(app.storage()["extensions.off"])).toEqual([...QUIET, "word-count"]);
  await app.keyboard.press("mod+w");
  await run(app, "Test: nothing on the server");
  await settings(app);
  expect(app.texts()).not.toContain("Only on the server.");
});

const WEEKEND = layout("5");
test("the user's own version of the chat has a switch, and says that the app's own runs while it is off", async () => {
  const app = await start();
  await run(app, "test: a chat of version 1");
  await app.wait(100);
  expect(app.texts()).toContain("Drawn by one");
  await settings(app);
  expect(app.count("role:switch[Chat]")).toBe(1);
  expect(app.texts().some((t) => t.startsWith("Your changed version."))).toBe(true);
  await run(app, "test: the user's own chat is off");
  await app.wait(200);
  expect(app.texts().some((t) => t.startsWith("Your own version is off."))).toBe(true);
});

test("a subagent has a card, which tells what it does until it is done, and opens its chat beside", async () => {
  const app = await start(QUIET, WEEKEND);
  expect(app.count("id:subagent:hotels")).toBe(1);
  expect(has(app, "Find quiet hotels. …")).toBe(true);
  expect(has(app, "The Pingjiang Lodge has a garden.")).toBe(true);
  expect(has(app, "Looking at the timetable")).toBe(true);
  expect(has(app, "trains working for ")).toBe(true);
  await app.press("id:subagent:trains");
  expect(app.count("id:header:p10")).toBe(1);
  expect(app.texts()).toContain("trains: Which trains leave before nine? subagent");
  // Not twice.
  await app.press("id:subagent:trains");
  expect(app.texts().filter((t) => t.startsWith("trains: Which")).length).toBe(1);
  await run(app, "Test: the trains are found");
  expect(has(app, "trains working")).toBe(false);
  expect(has(app, "The 8:02 from Hongqiao.")).toBe(true);
  // Its chat is not in the list, and its pane is there again with the chat it was opened from.
  expect(app.count("role:tab[trains: Which trains leave before nine?]")).toBe(0);
  await app.press("role:tab[Bike tyre]");
  expect(app.count("id:header:p10")).toBe(0);
  await app.press("role:tab[Weekend in Suzhou]");
  await app.press("id:subagent:trains");
  await app.keyboard.press("mod+w");
  expect(app.count("id:header:p10")).toBe(0);
});

test("what a subagent said is a line that opens, and so is what the agent asked of them", async () => {
  const app = await start(QUIET, WEEKEND);
  await app.press("role:button[hotels answered]");
  expect(has(app, "Pingjiang Lodge")).toBe(true);
  await app.press("role:button[Check Subagents ]");
  expect(has(app, "trains: working (running bash for 1m)")).toBe(true);
});

test("how deep subagents go is a setting of the server's half", async () => {
  const app = await start();
  await settings(app, "home");
  expect(app.texts()).toContain("2 levels");
});

test("in a window of one chat a subagent's takes its place, with a way back", async () => {
  const app = await start(QUIET, { ...WEEKEND, shell: "one-chat" });
  await app.press("id:subagent:trains");
  expect(has(app, "Which trains leave before nine?")).toBe(true);
  expect(app.count("id:subagent:trains")).toBe(0);
  await app.press("label:Back to Weekend in Suzhou");
  expect(app.count("id:subagent:trains")).toBe(1);
});

test("without the extension a subagent is still a line", async () => {
  const app = await start([...QUIET, "subagents"], WEEKEND);
  expect(app.count("id:subagent:trains")).toBe(0);
  expect(has(app, "trains  Looking at the timetable")).toBe(true);
  expect(has(app, "trains working")).toBe(false);
});
