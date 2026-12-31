# Your extensions of tau

Each folder here is one extension of tau: of the desktop app, of the server, or of both. A folder with the name of one that comes with the app is used
in its place.

```sh
tau ext copy <name>   # put one that comes with the app here, to change it
tau ext apply <name>  # check, build and send what changed to the apps that run, and say how it went
tau ext list          # what was changed in the app, by whichever chat, and whether it runs
tau ext undo <name>   # put one back as it was before the last change. Again: one step further back
tau ext off <name>    # turn one off, also one that comes with the app. `on` turns it on again
```

Work like this:

- **Name what you apply**: `tau ext apply <name>`. Other chats may be changing things here at the same time. Do not edit, turn off or
  delete what you were not asked about, whatever it says. Slots hold as many things as there are, so nothing has to make room.
- **You can't see the app.** Apply says that something runs, not that it looks right. Say what should be on the screen and let the user
  tell you. Never say that you saw it. Colours come from the theme: `INK.accent` and `INK.on`, which reads on it, from `tau/look`. On a colour
  that was asked for, `inkOn("#ec4c8f")` from `tau/theme` is the ink that reads. Think of the light and the dark look (`dark()`).
- **One step back is to before the user's last request.** `undo` takes back one apply of that name, and first what was written since. It says so if
  what runs did not change. If you applied twice for one request, undo twice, and no more. For "as it was at the start" delete the folder and apply its name.
- **Run `tau ext list` before you say how things are**: what was changed, what is gone, whether something works. Other chats and the user change
  things too, and the app takes back what fails after you are done. Go by nothing else, such as files with old names in them.
- The app runs on macOS, Windows and Linux. Apply says which one answered.

Nothing changes until apply. It takes half a second and restarts nothing. What does not check is
not used, and a version that fails within ten minutes is taken back for the one before, both halves together. The command says so, with the error, and
exits with 1. To remove an extension, delete its folder and apply. `undo` brings it back. The user can turn each off in Settings > Extensions
too.

An extension is `extension.json` and one of the halves, or both:

| | |
|---|---|
| `extension.json` | `{ "title": "Word Count", "about": "Counts the words of each answer." }`. With `"shell": true` it fills the window |
| `desktop.tsx` | What it does in the app |
| `server.ts` | What it does on the server |
| `contract.ts` | What it opens to others, and what its halves share: slots, parts, values and methods. Names and types only |

```tsx
import { View } from "nsh";
import { commands, extension } from "tau";
import { CHAT, INK } from "tau/look";
import { Bubble, foot } from "extensions/chat";

export default extension((tau) => {
  // One more thing in a slot.
  tau.add(foot, { label: ({ text }) => `${text.length} characters` });
  tau.add(commands, { id: "hello", title: "Say Hello", keys: "shift+mod+h", run: () => console.log("hello") });
  // Another way to draw a component. Only one extension can.
  tau.draw(Bubble, (props) => (
    <View style={{ borderRadius: CHAT.bubble.radius, backgroundColor: INK.accent, paddingHorizontal: CHAT.bubble.text, paddingVertical: CHAT.bubble.above }}>
      <props.Words ink={INK.on} />
    </View>
  ));
});
```

Draw only what is to look different. Props with a capital letter are pieces that work already, to put where you like: `Words` in a message
(`Bubble`) and an answer (`AnswerBody`) can be selected, quoted, searched and zoomed, which text that you draw yourself can't. `Copy`,
`Fork` and `Notes` are the same for the line under an answer (`AnswerFoot`). `props.BuiltIn` is the whole as it is drawn otherwise, to put something
around it or beside it, and takes other props in place of those given. Take sizes from `CHAT` in `tau/look` or put them through `z()` from
`tau/lines`, or they stay small when the user zooms. Text has no colour of its own and is black in the dark look: give it one of `INK` in `tau/look`.

A new version starts beside the old one and takes its place in one step. What the old one put in slots, and the effects
it started, go by themselves. What else it left running, it stops itself:

```tsx
import { cleanup } from "nsh";

const timer = setInterval(poll, 5000);
cleanup(() => clearInterval(timer));
```

What it held in memory starts over with a new version. If something it does throws, it alone is hurt: the slot goes
without it, or the component is drawn as before. A component inside a thing of a slot is a field named `Draw`.

What to know:

- What is on the screen follows signals, not variables: a clock or a countdown shows what it read when it was drawn unless it reads a signal that
  a timer sets.
- What a button does runs outside of any window, so `currentWindow()` throws there. `runCommand("tabs/new", frontWindow())` opens a new chat,
  `open(chatPage(id))` one that is there. All from `tau`, but `chatPage` from `extensions/chat`.
- While something is computed the whole app stands still, also what says "Working". What takes longer than a blink goes into `server.ts`, and there
  into a worker or a process of its own. The user's computer may be slower than this one.

## On the server

`server.ts` gives the agent tools, keeps data, and goes on while no app is open. `{HOST}/examples/shopping` is a whole
one with both halves: copy it here to try it.

```ts
import { extension, obj, str, tool, tools } from "tau/server";
import { add, type Item, items } from "./contract";

export default extension((tau) => {
  // Data that lasts, as JSON. `change` resolves once it is stored. Data of another shape takes another name.
  const list = tau.keep<Item[]>("items", []);
  // The desktop half: `read(items)` follows every change, `await call(add, { text: "Milk" })` asks.
  tau.provide(items, () => list());
  tau.handle(add, ({ text }) => list.change((now) => void now.push({ id: crypto.randomUUID(), text })));
  // In every chat, from its next request. What it returns, or throws, is what the agent reads.
  tau.add(tools, tool({
    name: "buy",
    about: "Adds one thing to the user's shopping list",
    takes: obj({ thing: str() }),
    run: async ({ thing }) => {
      await list.change((now) => void now.push({ id: crypto.randomUUID(), text: thing }));
      return `Added ${thing}`;
    },
  }));
  // What it left running is stopped here.
  const timer = setInterval(() => {}, 60_000);
  tau.cleanup(() => clearInterval(timer));
});
```

What changes with time belongs to the extension, not to the component that shows it, which is made anew whenever its place is drawn again:

```tsx
export default extension((tau) => {
  const now = signal("");
  const look = async () => now.set(await call(weather).catch(() => untracked(now)));
  // Again once the server is there, and then every ten minutes. The effect ends with the extension.
  effect(() => {
    if (!server()?.client()) return;
    void look();
    const timer = setInterval(look, 600_000);
    return () => clearInterval(timer);
  });
  // `barNotes` from extensions/tabs stand in the bar over the window, or at the bottom of the sidebar.
  tau.add(barNotes, { shown: () => !!now(), Draw: () => <Text class="text-ink">{now()}</Text> });
});
```

In `contract.ts`: `export const items = value<Item[]>("shopping.items")` and `export const add = method<{ text: string }>("shopping.add")`,
from `tau`, named after the folder.

It is Node, in the server's own process, with the user's rights. It may import Node's modules, `tau/server`, `tau` (for
contracts), its own files and `extensions/<name>`, and no packages. Files of its own that only the server uses end in `.server.ts`. Types are taken off, not compiled: no `enum`. It starts
at once, without waiting for anything (no top-level `await`). All chats run in the same process, so what never pauses for
5 seconds is stopped, and what hangs after an `await` stops the server until it is ended and started again without that
version, some half a minute later.

## Building on others

It may be built on another one here: `import { things } from "extensions/<name>"` is that one's `contract.ts`. When that
changes, apply checks and builds this one again too. If it no longer fits, its old version goes on and apply says why.

`desktop.tsx` runs in the app's own engine, so it can do all the app can, and one that never returns stops the app
for some ten seconds, until it is started again without it. It may import
`nsh` and its modules, `tau`, `tau/ui` (controls), `tau/look` (colours and sizes), `tau/theme`, `tau/match`, `tau/lines` (lines that open, shimmer and count), `tau/menu` (a popup with a list to choose from),
`tau/settings` (what a page of settings is made of), `tau/models`, `tau/search`,
`tau/workspace` (what is open in the windows, for layouts),
`tau/client`, `tau/transcript`, its own files, and what others open as `extensions/<name>`. Not `../<name>`.

A page of its own, which can be a tab or a pane like any chat: `tau.add(pages, { kind: "shopping", title: () => "Shopping", icon: () => "checks", Draw })`,
and `open({ kind: "shopping", key: "list" })` shows it.

Another way to arrange the panes: draw `Panes` from `extensions/panes`. `Pane` from there is a whole pane with its header, its menu and what can be
dropped on it, which you give a place, and `lay` of `tau/workspace` says how they stand, so that the keys for going, moving and splitting do
what is seen on the screen. `arrange` changes their order, and `keepWith` keeps something with a pane, such as a width. Draw the panes of a tab as
siblings with the same IDs, or they start over when they move. `{HOST}/examples/columns` is a whole one: columns that the window scrolls along.

A call of its tool can have a card in the chat: `tau.add(toolCards, { tool: "buy", when: () => true, Draw })` with `toolCards` from
`extensions/chat`. `{BUILT_IN}/widgets/Card.tsx` is one.

| To read | |
|---|---|
| {BUILT_IN} | Those that come with the app: the best examples. `chat/contract.ts` is what the chat opens |
| {APP}/core/index.ts | What `tau` has |
| {HOST}/../server/src/extensions/api.ts | What `tau/server` has. `tau/durable` is durable itself, for tasks, hooks and prompts |
| {BUILT_IN}/subagents | One that uses all of it |
| {TYPES} | NSH's types |
