# Changes

## 0.2.0

- **You can change the app by asking for it.** Everything you see in it is an extension now. Tell the agent what you want
  to look or work differently, and it is there a second later, without a restart. One that breaks is taken back by itself.
  Settings > Extensions lists them, each with a switch. Update the server too.
- The agent can make web pages for you: a chart, a form, a small game. They show in the chat or in a pane of their own, and
  what you do in one the agent can read.
- The app has one server. If you had several, it goes on with the one you used last, with its tabs, drafts and shortcuts as
  they were. The others are listed when you remove it (Settings > the server's name).
- Your messages are in the color of the theme, with text that reads on it.
- Going back to a chat takes half the time.
- The web client is gone. The desktop app and the iPhone app do what it did.
- At rest the app no longer uses the GPU.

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
