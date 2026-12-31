# tau desktop

A desktop client for tau, for macOS and Windows, written in [NSH](https://nsh.dev) (0.12). Its design is based on
[Rex](https://www.superlogical.com/rex)'s. It is made of small blocks: everything the user sees is an extension.

```sh
./package.sh --open         # build the app, sign it, and put it in /Applications (releases: docs/release.md)
nsh run App.tsx             # to try something
nsh test                    # tests, headless
nsh check && node check.mjs # types, and who may import what
node check-look.ts          # design rules (docs/desktop-design.md)
node list.mjs               # after adding an extension to ../extensions
```

| | |
|---|---|
| `base/` | What the core is made with, and knows nothing of it: sizes, colours and icons, reading a server's entries into turns and rows, the connection |
| `core/contract.ts` | What extensions share: slots and parts, as names with types |
| `core/extension.tsx` | Which extensions there are, which are on, and what is in the slots |
| `core/commands.ts` | What can be done, by name and by key |
| `core/server.ts`, `core/connect.tsx` | The connection to the server, over which extensions talk, and making one |
| `core/models.ts` | The models there are, which one each chat runs on, and the settings all clients share. As `tau/models` |
| `core/popup.ts`, `core/menu.tsx` | One popup at a time, and the one with a field and a list, as `tau/menu` |
| `core/notice.tsx`, `core/presence.ts` | `say("Archived")` at the bottom of a window, and whether the user is at the app |
| `core/setup.tsx` | The first launch, whose steps extensions add (`setupSteps`) |
| `core/secrets.ts`, `core/native.ts`, `ext/native` | The token in the system's keychain, with the app's own Rust. Needs Rust 1.97 or later; the first build takes some minutes |
| `core/updates.ts` | Updates of the app, before all else, so that a broken version finds its next |
| `core/delivered.ts`, `core/shared.ts` | Extensions that come from the server while the app runs, and the modules they share with it |
| `core/remote.ts` | The server halves: values read from there, and `call` |
| `core/watch.ts`, `watch/watch.sh` | Notices that the app hangs, and starts it again. The server uses the script too |
| `core/workspace.ts`, `core/state.ts` | What is open and where: windows, sessions, tabs, panes and their pages. As `tau/workspace` |
| `core/keep.ts` | Keeps that on this computer, for each server |
| `core/stored.ts`, `core/move.ts` | What else is kept here, and taking over what the app before 0.2 kept |
| `core/page.tsx` | The kinds of pages that extensions bring, and drawing one |
| `core/window.tsx` | The windows, which a shell fills, and what stands there when the shell breaks |
| `core/settings.tsx`, `core/pages.tsx`, `core/shortcuts.tsx` | The settings window: the core's pages, and those extensions add |
| `core/preferences.ts`, `core/places.ts`, `core/forms.tsx` | What such a page is made of, and going from one to another, as `tau/settings` |
| `core/client.ts`, `core/transcript.ts` | As `tau/client` and `tau/transcript`: `../client`, and reading entries into turns |
| `samples.ts`, `samples/` | Small extensions for the tests: what one can do, and go wrong at |
| `extensions-tests/` | Tests of extensions, such as scrolling |
| `core/ui.tsx`, `core/match.ts` | Controls and fuzzy search, as `tau/ui` and `tau/match`; `tau/look` is `base/look.ts` |
| `../extensions/<name>/` | One feature in one folder |
| `../extension-host/` | Checks, builds and sends the user's own extensions, on the server |
| `../server/src/extensions/` | Runs their server halves (`docs/extensions-server.md`) |

An extension's files, of which only the first and one of the halves are needed:

| | |
|---|---|
| `extension.json` | Title and one sentence, read without running it |
| `contract.ts` | What it opens to others, and what its halves share. Names and types only |
| `desktop.tsx` | Runs in the desktop app |
| `server.ts` | Runs on the server |

An extension does three things:

- `add(slot, thing)` puts one more thing into a slot, such as a command.
- `draw(part, way)` draws a component: its own, or another extension's in its place. Only one other can, and a second is
  not turned on and says who has it. So a contract opens a slot wherever there may be more than one.
- `provide(value, get)` gives others a value to `read(value)`, such as the answer on the screen. It is `undefined` while
  its extension is off.

Which are off is up to the server, for every app. The app keeps a copy, for its start.

What fails is left out, and says why in the list. Two commands may want one shortcut: the user's choice gets it, else
the extension installed first, and the other says so.

## What the app is made of

| | |
|---|---|
| `chat` | The chats: their list, what was said, the field, sending, versions, forks, files, and finding in one. Always on |
| `models`, `context` | In the composer: which model, and how full the chat is |
| `subagents`, `widgets` | Tools of the agent, with their cards. Both have a server half |
| `search`, `activity`, `palette` | ⌘P, ⌘. and ⇧⌘P |
| `panes`, `tabs` | The layout. `chat-list` and `one-chat` are others |
| `notifications`, `updates`, `menu-bar`, `appearance` | |
| `accounts`, `usage`, `memory`, `timers` | Pages of settings for what the server keeps |

Where the code is one file for all, such as the scroller, an extension draws parts of it: `chat/contract.ts` has them.

What one is about is one name: a chat is `7fa1b2c3/42`, the start of its server's ID and its number, and its page, its
draft, its place in the text and its model go by that. One that waits for the server is `7fa1b2c3/new-<request>`, and its
page becomes the chat's once that is there.

**Lean.** Only chats on screen are followed. The last 8 that were stay in memory, and the others are read from the copies on
disk (`chat/kept.ts`), of which one is written only when something in it stays: not with each word. The menu bar is made
anew only when a menu changes.

## Windows, tabs and panes

What is open is the core's, and how it looks is up to extensions. So another layout, a new version of one, or one that
breaks loses nothing.

- **A page** is `{ kind, key }`, such as a chat. An extension brings a kind with `add(pages, { kind, title, icon, Draw })`,
  and it can then be split, floated, dragged and kept like any other. While that extension is off, the pane says so and
  stays. The page of a new tab has the kind `new`, which gives way to what is picked in it.
- **`open(page)`** goes to where it is open, or into a tab; `open(page, "beside")` splits. What is dragged with
  `dragValue={{ page }}` can be dropped on any pane, tab or tab bar.
- **`tau/workspace`** is for layouts: what is open, everything that can be done with it, and `PageView`. The rules are
  plain functions (`core/workspace.ts`), tested with thousands of random actions, and with data that was damaged.
- **`panes`** draws the panes of a tab, for any layout to place. **`tabs`** is the layout, over the window or at its
  side; `chat-list` and `one-chat` are others.

The shell is an extension too, with `"shell": true` in its `extension.json`. One is in use, which can be changed for
another but not turned off, and the others do not run.

An extension with `"always": true` has no switch, as too much stands on it: the chat. Its components can still be drawn
by another.

An app has one `server()`, and looks as that server says: nothing of another is in it, so nothing can clash. A second one
is for a second app with a data folder of its own, like a Chrome profile (tried on a Mac with `open -n --env HOME=…`: it
works, there is nothing for it in the app yet). Its `client()` is another one after each reconnect, so an effect that
reads it asks again by itself. A chat's ID is the start of its server's ID and its number, as in a tau link.

The user's own extensions are in `~/.config/tau/extensions/` on the server, and one there is used in place of the one
with its name that comes with the app. How a change
gets to the screen, and what holds:

- **Applied, not saved.** `tau ext apply` in that folder takes what is there now. An app never gets half an edit.
- **One reading.** An extension is read once. Its types are checked, and its package built, from that copy. The version is
  the hash of it and of the contracts of others it uses, so one that builds on a changed contract is checked and built again.
- **Started beside the old one.** The old version goes on until the new one has started, and they change places in one
  step. If it does not start, the old one never knew.
- **On trial for ten minutes.** If anything of it throws in that time, the app goes back to the version before at once, and
  the server gives that one to every app. Later than that it did work, and the failure is only shown.
- **It hurts only itself.** What it adds is called behind a guard (`all`, `read`), its components are drawn in boundaries,
  and its effects live in one too. A failure is put down to the version it came from.
- **It leaves nothing.** A stopped version can add nothing more, and is let go. A test counts them.
- **One that never returns** stops the app, as all runs on one thread. While something is on trial, a small script beside the
  app asks it every two seconds (`watch/watch.sh`; on Windows a thread of the app's own, `Watch` in `ext/native`). After eight
  without an answer it ends the app and starts it again, and that launch leaves the version out, tells the server, and says it
  to the user.
- **Only what is its fault is.** A lost connection, an app too old for it, or one that has it turned off takes nothing back.

NSH runs only signed packages. Each server signs with a key of its own under a root that is public
(`extension-host/root`), so the signature proves nothing. What the app trusts is the server the user connected it to, as a
browser does with a page: code comes only from there, and only over https or a private network.

An extension built apart gets `tau` and its parts from the running app (`core/shared.ts`). When what they export changes
so that extensions break, the major version of `extensions.api` in `nsh.json` goes up.

The tests talk to `fake-server.ts`, which takes the place of the socket.

Slots, parts and values go by name, not by object: an extension built apart from tau carries its own copy of the
contracts it uses. A part's or a value's name starts with the extension it belongs to.

Icons are from Lucide (ISC), the providers' logos from LobeHub (MIT). Their licenses are next to them.
