// The app with a server of its own, and commands for what a test makes happen on it.

import { heard, server, widgetSays } from "./fake-server";
import "../App";
import * as samples from "./samples";
import { type JSX, signal, Text, View } from "nsh";
import { method, value } from "../core/contract";
import { install, load, read, replace, uninstall } from "../core/extensions/extension";
import { call } from "../core/extensions/remote";
import { ChatView } from "extensions/chat";
import { commands } from "../core/commands";
import { pages } from "../core/windows/page";
import { over, shells } from "../core/windows/window";

const items = value<string[]>("list.items");
const add = method<{ text: string }, number>("list.add");
const gone = method("list.gone");
const answered = signal("");

void load().then(() => install(...samples.ALL, {
  id: "tests",
  title: "Tests",
  about: "",
  start: (tau) => {
    const test = (title: string, run: () => void) => tau.add(commands, { id: title, title, run });
    test("Test: answer in the first chat", () => server.say(1, "It will be sunny after all."));
    test("Test: answer in the last chat", () => server.say(4, "Or patch it."));
    test("Test: the trains are found", server.done);
    test("Test: cut the connection", server.cut);
    test("Test: another device ticks the charger", () => void server.tick("charger"));
    test("Test: a second version of the widget", server.rewrite);
    tau.add(over, () => <Text style={{ position: "absolute", opacity: 0 }}>{`The widget:${widgetSays()}`}</Text>);
    test("Test: another chat list", () => replace({ id: "chat-list", title: "Another", about: "", shell: true, hash: "a", start: (tau) => tau.add(shells, { Draw: () => <Text>Another list</Text> }) }));
    for (const [hash, Draw] of [["1", () => <Text>Drawn by one</Text>], ["2", () => <Text>Drawn by two</Text>], ["bad", () => { throw new Error("Can't draw"); }]] as const)
      test(`Test: a chat of version ${hash}`, () => void replace({ id: "chat", title: "Chat", about: "", always: true, hash, start: (tau) => (tau.add(pages, { kind: "chat", title: () => "Chat", icon: () => "chatTab", Draw: Draw as () => JSX.Element }), tau.draw(ChatView, Draw as never)) }));
    test("Test: without it", () => void uninstall("chat-list"));
    test("Test: ask the server", async () => answered.set(`${await call(add, { text: "Bread" })} things, and ${await call(gone).catch((e) => e.message)}`));
    test("Test: turned off elsewhere", () => server.offer({ off: ["blue-bubbles", "broken-bubbles", "duplicate-chat", "word-count"], failed: { list: "No key" } }));
    test("Test: the user's own chat is off", () => server.offer({ off: ["chat"], aside: [{ id: "chat", title: "Chat", about: "Mine" }] }));
    test("Test: nothing on the server", () => server.offer({ extensions: [] }));
    // Pressed from any window.
    for (const [i, [name, press]] of [["the server goes", () => server.away(true)], ["the server is back", () => server.away(false)], ["the memory file is deleted", server.forget]].entries() as Iterable<[number, [string, () => void]]>)
      tau.add(over, () => <View role="button" accessibilityLabel={`do ${name}`} onPress={press} style={{ position: "absolute", right: 4 * i, bottom: 0, width: 3, height: 3 }} />);
    // A page that is no chat.
    tau.add(pages, { kind: "note", title: (key) => `Note ${key}`, icon: () => "file", Draw: () => <View onPress={() => {}} ref={(r) => setTimeout(() => r.focus(), 0)}><Text>A note</Text></View> });
    tau.add(over, () => <Text style={{ position: "absolute", opacity: 0 }}>{`On the server: ${read(items)?.join() ?? "nothing"}. ${answered()}`}</Text>);
    tau.add(over, () => <Text style={{ position: "absolute", opacity: 0 }}>{`Told of: ${heard()}`}</Text>);
  },
}));
