# Changes

## 0.2.3

- There are twelve new themes, such as Celadon, Jellyfish and First Light. Each has a light and a dark version, and the
  window slowly changes from one color to another. Pick one in Settings > Themes.
- The tab bar and the space around the panes now take the theme's colors. Before, they were mostly gray.
- Your messages now have a pale background instead of the full color of the theme.
- The pictures in Settings > Themes show the whole window, so you can tell the themes apart.

## 0.2.2

- If you zoom a pane and then move to another one with the keyboard, the other pane now shows. Before, it stayed hidden
  and took what you typed.
- The lines between panes no longer show on top of a floating pane.
- A pane that you named keeps its name when you move it to another tab, and when you close it and undo that.
- In Settings > Extensions, the button for an extension that you never changed now says Remove, because that is what it
  does. For the others it says Undo Last Change. This needs the new server.
- An extension can now arrange the panes in its own way. There is an example in `extension-host/examples/columns` that
  puts them in columns that scroll sideways, like the niri window manager.

## 0.2.1

- A change to one of the agent's tools no longer makes your chats cost more. Before, after an upgrade or a new extension
  with a tool, each long chat was read again twice at the full price. This needs the new server.
- You can use Claude Opus 5.6, Claude Sonnet 5.6 and GPT-6.3 Astra.
- The Chat List and One Chat layouts are gone. If you used one of them, press Use Tabs when the app asks.
- The server changes the format of its database, and an older server can't open it any more. So `tau rollback` does not
  work after this upgrade. Copy `~/.local/share/tau` first if you want to be able to go back.

## 0.2.0

- You can ask the agent to change the app itself. For example, it can add a page or a button, and the change appears
  without restarting the app. If a change breaks something, tau goes back to the version before. Settings > Extensions has
  a switch for each part of the app. This needs the new server too, so run `tau upgrade` on it.
- The agent can make small web pages, such as a chart or a form. They open in the chat or in a pane, and the agent can read
  what you do in them.
- The app now connects to one server. If you had several, it keeps the one you used last. To switch to another one, remove
  the current server in Settings and pick from the list.
- Your messages now use the theme's color.
- Switching back to a chat is about twice as fast.
- The app no longer uses the GPU when nothing on the screen moves.
- The web client is gone. Use the desktop app or the iPhone app.

## 0.1.6

- While you use your computer, only the computer notifies, and the iPhone stays quiet. Leave it, and the iPhone gets what
  came since. An answer read on one device takes its notification away on the others. Update the server too, and the
  iPhone app for the last part.
- A chat whose subagents still work says so: "2 subagents working for 3m" in its header, and the three dots in the tabs,
  the sidebar and the chat list.
- With one session, the app no longer speaks of sessions: the server's name is at the top left, and ⌘N (Ctrl+N on
  Windows) opens a tab. The command palette still makes a session.
- The agent's steps with timers, memory, past chats and channels are shown in words: when a timer fires and what it asks,
  what changed in memory, line by line.

## 0.1.5

- An agent at work takes about half the GPU power it did: on a 4K screen at 120 Hz it took all of it, and the Mac got hot.
  What moves meanwhile now rests between its rounds, and times are in whole seconds.

## 0.1.4

- The Mac app starts on every Mac. Versions 0.1.0 to 0.1.3 needed a library that only the Mac they were built on had, and
  crashed on any other. Such a copy cannot update itself: download tau.dmg again.
- On Windows, the first pages show each shortcut a key at a time, not a letter.
- The check mark after a copy is in the accent colour.

## 0.1.3

- tau for Windows 11: `tau-setup.exe` on the release page. It updates itself as the Mac app does.
- Stop is ⇧Esc now, the same on every system. It was ⌃C.

## 0.1.2

- Photos: a click on one in the message field opens it, as in the chat. Copy (⌘C) and Save As… (⌘S) in the viewer, and in
  the right-click menu, which files have too. Wide ones are no longer cropped in the chat.
- Opening or closing a run of steps leaves its line under the pointer, also at the end of a chat, so a second click
  closes what the first one opened.
- A chat at work has three dots that light up in turn, so it no longer looks like an unread one.
- Links are no longer underlined, only coloured.
- Stop is in the accent colour, as Send is, and so is "working for" above a chat.

## 0.1.1

- ⌘Page Up and ⌘Page Down (fn⌘↑ and fn⌘↓) go to your previous and next message. They stop only at messages from you,
  also work with text in the field, and load older messages on the way. They were ⌘↑ and ⌘↓.
- Page Up, Page Down, Home and End scroll the chat while you type.
- The line under an answer names its model only when the chat uses another one now.

## 0.1.0

The first release with the Mac app.

- tau for Mac: chats in tabs, panes and windows, from any number of servers.
- The app updates itself.
- The server and the app are released together, with one version.
