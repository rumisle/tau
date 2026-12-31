# The server half of an extension

`--extensions <dir>` turns the user's own on (`server/src/extensions`); `tau serve` does, with `~/.config/tau/extensions`. How
to write one is in `extension-host/README.md`, and
`extension-host/examples/shopping` is a whole one.

An extension has up to three files of code: `contract.ts` (names and types), `desktop.tsx`, and `server.ts`, which runs in
the tau server. With it an extension gives the agent tools, keeps data, works while no app is open, and talks to its
desktop half.

## What there is

| | |
|---|---|
| `tau.add(tools, tool({ … }))` | What the agent can do, in every chat from its next request |
| `tau.keep(name, initial)` | Data that lasts, as JSON. All of one extension's is one durable document (`x.<name>`) |
| `tau.provide(value, get)`, `read(value)` | A value of the server half's, read in the app as if it were there. It is told of from the first time an app reads it, when what the extension keeps changes |
| `tau.handle(method, f)`, `call(method, args)` | The desktop half asks, the server half answers |
| `tau.cleanup(f)` | When it is turned off (`f(true)`), another version is there, or the server stops |
| `tau.ready` | Once all have started and the chats go on. Nothing may be sent to one before |
| `tau.harness` | Durable's, with all chats |
| `durableExtensions` | A slot for what `tools` is not enough for: durable's own extension, with tasks, hooks and prompts, under the name by which chats choose it. Made with `tau/durable` |
| `forked`, `subagentsOf` | Slots the server asks: what a fork takes along, and the chats a chat started |

Settings need nothing of their own: they are kept data with a page in the settings slot.

The halves start before the chats go on (`Harness.resume`), as a run that ends may need one. Those that come with tau start in
every server, also in a release, which has them in its bundle (`built-in.ts`). `--extensions` adds the user's own.

Node runs the TypeScript as it is, from the folder where that version is kept, so there is nothing to bundle and an error
names the right line. `tau`, `tau/server` and `tau/durable` are the server's own modules, given by a hook (`halves.ts`), so they
are the same ones in a release, where the server is one file.

## Where it runs

In the tau server's process, as Pi Roam's `server.ts` does ("trusted code"). Subagents, timers and memory change a chat
and their own data in one commit, and carry on after a crash because their tasks are durable's. Neither works through a
wall between processes. (Pi Roam has a third place, a worker process per session, for the agent's tools. tau's chats share
one harness and one database, so that would be another server.)

The cost: what hangs or crashes there takes all chats with it. Three layers against that:

1. **Before it is used**: its types are checked, and it starts beside the version in use. If it does not start, nothing
   changed. Whenever its code is called, `vm.Script`'s `timeout` stops it after 5 seconds without a pause, also in a regular
   expression.
2. **While it is used**: a tool or a method that throws is an error for who called it. What throws elsewhere, in a timer or
   after an `await`, is put down to its extension (`AsyncLocalStorage` knows whose it is) and does not end the server. In the
   first ten minutes the version before takes its place, in the apps too.
3. **If it hangs after an `await`**: in those ten minutes a watcher, the desktop's script, asks the server every two seconds.
   After ten without an answer it ends it, systemd or launchd starts it again, and it leaves that version out. Without one
   of those, nobody watches. Chats go on where they were, but commands the agents were running are lost
   (`docs/time-sense.md`, "Restarts"). Pi Roam has nothing for this: only its workers have a heartbeat.

## What was tried

`~/work/tau-bench/server-half/swap.ts`, against tau's own server code with the dev model:

| | |
|---|---|
| Installed while the server runs, into a chat from before | the next request has the tool |
| Replaced while its tool runs | that call ends in the old version, the next is the new one's |
| Replaced while a long task runs | the task goes on in the new version from its next step |
| Taken away while a task runs | the task ends in the old version; a call after says that the tool is not available |
| The server restarted without it | its data is kept, its tasks wait, and go on once it is back |
| A tool that throws | an error for the agent, nothing else |
| `timeout.mjs`: an endless loop, a bad regular expression at the start | stopped after 1 s; 0.04 ms per guarded call. What runs after an `await` is not covered |

Another set of tools does not cost the prompt cache on Claude's models of the last generations, which take a change of tools
in the middle of a chat (`supportsMidConvoToolChanges`; durable writes it as an entry). Not checked for others.

## On and off

Kept on the server, as a tool that is off must be off for every app (`extensions.turn`). An app that knew better before the
server did tells it.

## Subagents

`extensions/subagents`: `subagent.server.ts` is what `server/src/subagent.ts` was, `server.ts` puts it into the slots, and
`desktop.tsx` has the card, the name and icon of the tool, what they do beside a chat's title, and the depth in the settings.
Files only for the server end in `.server.ts`, so that the desktop's type check leaves them out.

- **Nothing changed for the model or the apps.** Its documents, entries and tasks have the names they had, and a chat's
  tools their order (`defaultExtensions`). `~/work/tau-bench/server-half/record.ts` takes a server through all that
  subagents do, on the dev model, and writes down every chat, prompt, tool and document. The records of `main` and of
  this branch are the same but for one line: a fork of a subagent's chat no longer names `subagent` as an extension to add,
  as every chat has it.
- **The depth** is the extension's data now. The protocol's `subagentDepth` still works, for the apps that have it among the
  server's settings, and what was set before is taken over (`Halves.adopt`).
- **Off** is new: the agent has no subagent tool, those at work go on, and what they answered meanwhile is told once it is
  on again.

Still in the server's code, as lists, search and pushes read them: the kinds `tau.subagent` and `tau.subagent-report`.

## Widgets

`extensions/widgets`: web pages the agent writes with its `widget` tool, shown in panes. Built after Pi Roam's HTML widgets.

- **The page** runs in a web view with nothing of tau in it: no token, no chats, no network but scripts, styles, fonts and
  images from https. It has an address that leads nowhere, `widget-<id>.tau.invalid`, as WebKit tells a page without one only
  "Script error." for whatever goes wrong in it. `bridge.ts` stands before it: the look, and `tau`.
- **`tau.state`** is one JSON object per widget, kept across versions. A change goes to the server as a JSON Merge Patch (RFC
  7386), so two devices that change different keys keep both changes. The page shows its own at once and takes it back if the
  server refuses it. The agent reads and changes the same object.
- **`tau.send`** puts a message of the user's into the widget's chat, only from a click or a key.
- **Errors** of the newest version are kept for the agent, which reads them with the state. It can't see the page.
- Everything is in the extension's own document. 200 widgets with 5 versions of 20 KB each: 0.6 ms for a change of state,
  and nothing to notice when the server starts.

Two things came of it for all extensions: a value may have a key (`value<T, string>`, `read(state, "3")`), and a call of a
tool may have a card of its own in the chat (`toolCards`).

## Order

1. Done: tools, `keep`, `provide`, `handle`, swapped and taken back as the desktop half is, on a test server.
2. Done: subagents, on the same server.
3. Done: widgets, on the same server. The iPhone shows only the call for now.
4. The user's server gets it, when they say so: one restart. Then `extension-host/serve.ts`, which stands before a server without extensions, goes.
