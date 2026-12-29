# Changes

## 0.1.5

- An agent at work no longer keeps the Mac's GPU busy: on a 4K screen at 120 Hz it took nearly all of it, and the Mac got
  hot. The moving words and dots now change together, 30 times a second, and the time of what runs shows whole seconds.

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
