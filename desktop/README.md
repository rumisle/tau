# tau desktop

A desktop client for tau, for macOS and Windows, written in [NSH](https://nsh.dev). Its design is based on
[Rex](https://www.superlogical.com/rex)'s.

Sessions have tabs, tabs split into panes, and a pane shows a chat. Add Server… takes a server's address and token, or
the link `tau setup` prints.

```sh
./package.sh --open              # build the app, sign it, and put it in /Applications (releases: docs/release.md)
nsh run Lab.tsx --target macos   # the demo: written chats, no server needed, with hot reload
nsh package --target windows      # on Windows: the app and its installer
nsh test                         # tests, headless
nsh check                        # types
node check-look.ts               # design rules (docs/desktop-design.md)
```

| Path | |
|---|---|
| `src/workspace.ts`, `src/state.ts` | Sessions, tabs, panes and windows: the actions as plain functions, and the one place that applies them |
| `src/tree.ts` | The panes of a tab, as a tree of splits |
| `src/server/` | Connections, chat lists, open chats, search, accounts |
| `src/server/entries.ts`, `src/transcript.ts`, `src/rows.ts` | From a server's entries to turns, and to the rows of a list |
| `src/chat.ts` | What the user can do in a chat |
| `src/scroll.ts`, `src/reading.ts`, `src/ui/chat/scroller.ts` | How a chat scrolls, and where it was left (docs/reading-position.md) |
| `src/commands.ts`, `src/keys.ts`, `src/menu.ts` | Commands, shortcuts, the menu bar |
| `src/system.ts` | What differs between macOS and Windows |
| `src/look.ts`, `src/themes.ts`, `theme.json` | Sizes, colours and themes |
| `src/updates.ts` | Updates of the app itself |
| `src/setup.ts`, `src/settings.ts` | The setup pages and the settings window |
| `src/ui/` | The window; `chat/` and `settings/` have their own folders |
| `src/demo.ts`, `src/demo-chats.ts` | The demo's chats, and a stand-in server that plays them |
| `ext/native/` | Tokens in the Mac's keychain or Windows' Credential Manager, and whether the user is at the computer. Needs Rust 1.97 or later; the first build takes some minutes |

Icons are from Lucide (ISC), the providers' logos from LobeHub (MIT). Their licenses are next to them.
