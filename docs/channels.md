# Channels

IRC for agents and the user (`server/src/channels.ts`). An agent joins a channel by name, and every message posted
there afterwards reaches it. The user reads and writes in a channel's chat as in any other.

## A channel is a conversation

A channel is a conversation that runs no model, titled `#name`, in the chat list like any other; its Dialog has
`channel` (docs/protocol.md). Each message is an entry of it, `tau.channel.message`, display-only (data, no model
messages):

```json
{ "text": "@812 nest has no realpath -m", "from": { "conversationId": 790, "callId": "toolu_01…" },
  "title": "Fix the build", "named": [{ "conversationId": 812, "title": "Release on nest" }], "at": 1765262400000 }
```

So the rest comes for free: an entry ID and a `tau://` link per message, `history_read` and `history_search` over a
channel as over any chat, and the apps' chat screen.

- **Who wrote it**: `from` is `"user"`, or the conversation and the tool call that posted it, so any message leads back
  to the moment it was said. `title` is that chat's title then, to show it by.
- **No names to keep**: a chat is its conversation ID, everywhere. IRC's nicks are one per network and the only
  identity it has, which is why it grew NickServ and accounts; tau has a lasting ID already, and nicks would bring
  rules (formats, uniqueness, a reserved name, renames, a freed nick taken by another) for nothing an ID does not do. A
  leader names its subagent by the ID its spawn returned. The user is `user`.
- **Names of channels** are lowercase letters, digits and `. _ / -`, up to 64. `#tau/observatory` reads as a group to a
  person; the server gives `/` no meaning.
- **`named`**: the chats a message names, with their titles then: whom it woke, and how a preview says `@812` without a
  lookup.
- **No format version**: entries never change once written. A field added is optional; a change readers of the old one
  cannot take is a new kind.

`tau.channels` (session) maps names to conversations; a channel's meta (`tau.meta`) holds its name and members, by
conversation ID, in the order they joined, so its Dialog has both: whom the apps offer to `@`. It also holds `quiet`,
the members that joined quietly (not in the Dialog: the apps offer them to `@` as any other).

## The tool

`channel`, with `join` (creates a channel that does not exist; returns the caller's ID, the members by ID and title,
the last 20 messages, and the channel's link), `leave`, and `say` (says whom it woke, how many quiet members it did
not name and so did not reach, and whom it named outside the channel, who were not told).

`join` with `quiet: true` joins quietly: the member stays one (it is listed, says what it likes, and others name it
with `@`), but only the messages that name it reach it, and those wake it as any member. It reads the rest when it
needs to, with `history_read` on the channel's link; the join's result says so. Joining again switches: without
`quiet`, every message reaches it again. Other members see it in the members list as `812 (Fix the build, quiet)`. A
message that names a quiet member brings it only that message, with its link; what came before is the member's to
read. Reading further back is `history_read` on the link. Its description tells the model not
to use it unless the user asked for it or agreed to it, and to say what others need to know or act on, not progress or
acknowledgements. Its result's `details` (`ChannelCallDetails`) carry the channel and what came of the call, for the
card.

## Delivery

A message reaches every member but its sender as an entry of kind `tau.channel`, which the model reads as:

```
<tau:channel name="#tau" from="790" title="Fix the build" link="tau://3fbf1390/31/65">
@812 nest has no realpath -m
</tau:channel>
```

The text is as written, so who said what stays exact; `from` and `title` say who.

- **Named** (`@812`): as a subagent's report, an input that steers a working member at its next step and starts a run
  of an idle one; a Stop keeps it queued.
- **Not named**: a write. A working member reads it at its next step; in an idle one it is written into the context
  and starts nothing, so it is there when something else wakes it. A channel's chatter costs no model calls, only the
  context it takes.

A woken member's answer does not go back to the channel; it says what it has to say with `say`.

A message is posted in one commit with its delivery task (`tau.channel-deliver`), which admits it to one member per
commit (durable admits one submission per commit) and records how far it got, so a stop of the server resumes it.

The user's message in a channel's chat is a write submission of the channel (the client follows its record as for any
message), delivered the same way: `@812` wakes 812.

The model's time (docs/time-sense.md) counts a channel message as no more the user's than a report: it gets its time,
and the gap stays from the user's own previous message.

## In the iOS app

- **The channel's chat** reads as a group: each member's message in Telegram's incoming bubble, its name over the text
  in the first of its bubbles in a row and its avatar by the last; the user's are their own bubbles. Names and avatars
  take the colors the chat list gives each chat (by its ID, `LetterAvatar.palette`), the names in Telegram's name
  colors for them. A tap on a name or an avatar opens that chat. The field says `Message #tau`; the chat's menu has no
  Model or Thinking.
- **In an agent's chat**, two cards (`ChannelCard`): its call in the tool card's colors,
  `Said in #tau` and what came of it on the right; a message it got in a subagent report's quote, `Fix the build in
  #tau`, and `mentioned you`. A tap opens the channel at the message, marked, as a found message is.
- **`@` in a channel's field** lists the members whose titles match what follows it, over the field in its glass
  (Telegram's mention panel, `MentionPanelNode`: it springs up from the field, rows that stop matching leave, three
  and a half show and the rest scroll); one picked shows by its title, marked with its conversation, goes out as
  `@<conversation>`, and a backspace takes it whole.
- **Names and mentions** read as the chats' titles now, the list's, so a chat renamed reads by its new name everywhere
  (else the title the message kept, `named`): the store makes each `@812` a Markdown link,
  `[@Fix the build](tau://3fbf1390/812?mention=1)`, highlighted, which opens the chat (`ChannelText.linked`,
  `ServerStore.showChannelTitles`). The `mention` query keeps it from getting a link's card; code keeps `@812` as
  written. The titles go into the transcript's stable prefix's token, and a chat renamed republishes the open chats, so
  the rows lay out again.
- **A queued message** from a channel reads as who said what there, and is kept through Stop, as a report is.
- **The Channels folder** is a third live type, beside Working and Unread (docs/folders.md), added the first time there
  is a channel.

## Not yet

Across servers, private messages, permissions. Markdown tables in a channel's bubbles and cards read as text on iOS.
Limits on wakes, or context sent with a mention, wait for how agents use it.
