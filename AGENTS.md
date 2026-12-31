# Working on tau

For people and agents changing tau. What tau is and how to run it is in README.md.

```
iOS app  <-- WebSocket, docs/protocol.md -->  server/ (Node: pi-durable Harness + SQLite + coding tools)
```

Durable commits every step of an agent run to SQLite before showing it. If the server dies mid-answer, the run picks
up where it stopped after a restart. The server exposes that state as a sync protocol modelled on Telegram's:
immutable entries the phone caches by ID, plus small live documents streamed as JSON ops.

## Layout

| Path | What |
|---|---|
| `ios/` | The iOS app: Telegram-iOS's own UI code (themes, context menus, attachment menu) around ported chat screens (see ios/README.md) |
| `server/` | The server: `src/host.ts` (Harness setup), `src/connection.ts` (protocol), `src/rex-proxy.ts` (Rex on its port), `src/dialogs.ts` (chat list), `src/extensions/` (the server halves of extensions, among them `extensions/subagents`), `src/titles.ts` (automatic titles) |
| `client/` | The protocol client in TypeScript, no Node or DOM: the connection, a conversation's replica (cache, holes, ops), the chat list by version; the state machine the iOS app implements, shared by the web app and the server's tests |
| `server/src/client.ts` | That client on Node's `ws`, for the tests and the CLI |
| `web/` | The web client: Telegram Web A at the commit in `web/UPSTREAM`, edited only at `tau:` marks; tau's own code in `web/src/tau`, its end-to-end tests in `web/e2e` (docs/web.md) |
| `desktop/` | The client for Mac and Windows, in NSH (desktop/README.md): the core, which extensions are put into |
| `extensions/` | What the desktop client is made of, a folder for each; some have a server half |
| `extension-host/` | Checks, builds and sends the user's own extensions, in the server; `nsh/small.patch` cuts NSH down for it |
| `scripts/web/` | The web client's workflows: `dev.sh`, `test.sh`, `build.sh`, `upstream.ts` (import, update, diff of Web A), `parity.sh` (`web/PARITY.md`) |
| `relay/` | The push relay, a Cloudflare Worker that holds the APNs key, for servers without it (docs/notifications.md) |
| `vendor/pi` | pi at the commit in `PI_REVISION` (gitignored); the server links durable, pi-ai, and chord from it |
| `scripts/setup-nsh.sh` | Builds the NSH and TypeScript that extensions are made with, into `vendor/nsh` (docs/deploy.md) |
| `scripts/setup-pi.sh` | Clones and builds `vendor/pi`; `--latest` moves `PI_REVISION` to pi's main |
| `scripts/release.sh`, `build-release.sh`, `check-release.ts` | A release of tau, the server and the Mac app, published on GitHub (docs/release.md); the server's part is one bundle, checked |
| `CHANGES.md` | The notes of each release |
| `scripts/tau`, `install.sh` | The `tau` command a release ships (setup, upgrade, rollback) and the Linux installer |

## Docs

| Doc | What |
|---|---|
| `docs/protocol.md` | The wire protocol: sync model, methods, pushes, op format |
| `docs/models.md` | Model catalogs: cached pi.dev overlays, background updates and search-miss refreshes |
| `docs/release.md` | Releases: what one holds, how to make one, the keys, and how the Mac app updates |
| `docs/deploy.md` | Deploying the server: one bundle with pi in it, `install.sh` on Linux, `tau upgrade` and `tau rollback` |
| `docs/notifications.md` | When the user hears about an answer: in-app banners, Apple's pushes, the relay, sealed pushes |
| `docs/live-activity.md` | The Live Activity and Dynamic Island (`ios/TauWidgets`): which chats, what they show, and what waits for APNs |
| `docs/network.md` | What goes over the connection, and when: one round trip to connect, a silent socket closed, what entries leave out, the chat list by version |
| `docs/sending.md` | How a message reaches the model: steer and follow-up, refusals, the client's outbox state machine, and what the user sees |
| `docs/chat-open.md` | Opening a chat at once: ready without the network, Telegram's spinner, the top of the list preloaded |
| `docs/streaming.md` | Reading while an answer streams: what moved, overlapped and blanked, and why it no longer does |
| `docs/compaction.md` | Compaction: durable's, started at 90% of the window (at most 700k tokens), with the summary asked for after the conversation's cached context, and its card in the chat |
| `docs/cache.md` | Prompt cache warming: refreshing a working run's cache before it expires, when that pays |
| `docs/codemode.md` | Code mode: the agent's scripts call the tools, one card with a line per call; what a script sends or starts as display entries |
| `docs/skills.md` | Skills: `.agents/skills` in the system prompt, as a section durable updates with a delta |
| `docs/media.md` | Images by reference: a photo or a tool's image laid out from its size, fetched when shown |
| `docs/files.md` | Files: kept beside the database, named to the model by path, sent back with `send_file`, shown as Telegram's documents |
| `docs/rex.md` | Rex on tau's port (`--rex`): a Rex client reaches the account's Rex server at `/rex/<token>/`, piped byte for byte; why the token is in the path |
| `docs/search.md` | Search: the index each server keeps as entries are written (`server/src/search`), matching and ranking, and the benchmark |
| `docs/history.md` | history_search and history_read: an agent searches and reads the server's chats by tau link, its own past compaction, its subagents', its owner's; tool calls and output in the index; the cards |
| `docs/channels.md` | Channels: IRC for agents and the user, a channel a conversation that runs no model; the `channel` tool, chats named by conversation ID, `@812` wakes, any other message waits in the context; cards and mentions in the web app |
| `docs/memory.md` | Memory: files under /memories the model keeps with one tool, the top in every memory chat's prompt, versions with who made them, optimistic concurrency, hidden review chats (dreaming); the server's switch and the chat's, fixed at its start |
| `docs/timers.md` | Timers: a chat's timer fires a message into it, once or on a schedule; title for the user, prompt for the model, `quiet` for a fire with nothing to say; a durable task that sleeps on time and a signal; Settings > Timers |
| `docs/later.md` | Laters (design, not built): something a conversation puts off, picked up on its own thread when its time comes, a short card in the original |
| `docs/time-sense.md` | How agents waste wall-clock time (blind sleeps, decorative timeouts), measured over past transcripts; the times the model reads; commands that outlive their call, reported to the conversation as they run and when they end (`server/src/bash.ts`), and reports as entries of their own kinds |
| `docs/command-isolation.md` | Design notes, not built: the agents' commands in systemd scopes under a slice, the server surviving their OOM kills, what the model reads, bgjob first, and the order of work |
| `docs/reading-position.md` | Where a chat opens (the scroll memory without its end case, unseen content revealed), seen as on screen, turns, the status bar to the previous turn, Telegram's return stack for the down button |
| `docs/links.md` | tau's links to chats and messages: copying, opening, the cards they show |
| `docs/quotes.md` | Quoting selected text into the field: `<tau:quote>`, how the field and the chat show it |
| `docs/share.md` | The share extension (`ios/TauShare`): sending to chats or a new one from any app |
| `docs/folders.md` | Chat folders: tabs by server or chat over the list, and Settings > Chat Folders |
| `docs/dictation.md` | Dictation in the composer: the field with the microphone in it and Send that morphs in; off until a provider is chosen in Settings |
| `docs/appearance.md` | Themes and accent colors, as Telegram's Appearance: each built-in theme with its own accent, the Live Activity in it |
| `docs/desktop-design.md` | The Mac client's design system: room, corners, lines, states, heights, what stands on one line, and how to choose |
| `docs/typography.md` | How answers are set: clreq's and Butterick's rules, what Core Text does and what tau adds, and iOS's text size |
| `docs/edits-and-forks.md` | Design, not built: an edit changes the chat (versions in one conversation, Versions in the message menu), a fork makes another with copies of its subagents; what edit forks did to two servers' lists, subagents and cost counters |
| `docs/web.md` | The web client: Telegram Web A vendored in `web/` with marked edits, a shared `client/` package, served by the server on its port; tests, workflows, M0 then a walk through tau's history (`web/PARITY.md`), risks |

## Run from the source

Requires Node 22.18+ (runs TypeScript directly). tau tracks durable on pi's main branch, not the npm release.

```bash
scripts/setup-pi.sh                         # once, and after changing PI_REVISION
cd server
npm start                                   # dev/echo model, data in ~/.local/share/tau, ws://127.0.0.1:7878
npm start -- --data ../data                 # data beside the code, as on a dev machine
npm start -- --model anthropic/claude-haiku-5-5   # the default model; chats start in ~
npm start -- --memory --dev-tps 20          # throwaway storage, slow streaming
npm start -- --host 0.0.0.0 --token-file ~/.config/tau/token  # reachable from the phone: clients need the token
npm test
npm run check
cd ../client && npm test && npm run check   # the shared client
scripts/web/dev.sh                          # the web client with hot reload, on a dev server (docs/web.md)
scripts/web/test.sh
```

A server reachable beyond loopback runs commands for anyone who reaches it, so it must have a token: `--token-file`
(only its owner may read it; by convention `~/.config/tau/token`), or `TAU_TOKEN`. Without one it refuses any `--host`
but loopback, unless `--no-auth`.

The data (the database and its search index) is in `--data`, by default `$XDG_DATA_HOME/tau` or `~/.local/share/tau`,
which the server makes only its owner may enter; `--db <file>` names a database instead, as the tests do. The code
stays apart, so a deploy replaces it freely. `server/contrib/tau-server.service` runs a source checkout under systemd.

## The dev model

`dev/echo` is free: it echoes, runs `$ <command>` through bash, starts a subagent for `& <name> [fork] [model=…]
[thinking=…]: <task>`, waits before answering `~<seconds> <text>`, fails as an overloaded provider `!overloaded <times>
<text>`, for good `!fatal <text>` or for good once `!flaky <text>` (a continue then answers), streams a long Markdown
answer for `!doc <sections>`, answers all at once as a buffering provider for `!burst <text>`, reads a file for `!read
<path>`, runs a code mode script for `!code <script>` or `!code @<path>`, writes a slow tool call for `!longcall <n>`,
calls any tool for `!tool <name> <JSON or key=value arguments>` (kinds=user,assistant a list), and writes a short
summary when asked to compact. `--dev-cache-ttl <seconds>` gives it a prompt cache and prices, to try cache warming.

## The app

Building, the UI tests and their launch arguments are in ios/README.md. The UI test scripts read this Mac's token, and
a second server's for the tests of several servers (`ios/Config/Local.example.env`).
