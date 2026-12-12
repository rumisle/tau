# Memory

Status: server built (`server/src/memory/`); the apps' Settings > Memory, the chat's indicator and the new chat's
switch are not built yet.

What the model knows about the user across chats: a small tree of Markdown files the model reads and writes with one
tool, the top of it in every memory chat's system prompt, kept tidy by a background chat ("dreaming"). It is not
searching past chats: `history_search` and `history_read` (docs/history.md) do that in every chat, memory or not, and
that is a feature. Memory is the part put in front of the model without its asking.

The design learns from what ChatGPT and Claude ship (a profile in every prompt, a tool to change it, a background pass
that rewrites it) and keeps the store, the history and the concurrency rule fixed, so what is remembered, forgotten and
injected changes by editing one prompt.

## Switches

- **The server's switch** (Settings, `settings.configure { memory: { enabled } }`), off until turned on. Off: the
  tool answers that memory is off, no prompt gets memory it did not already have, and no dream starts. The store is
  not touched; Settings still shows, edits and redacts it. Turned on again, everything goes on where it was.
- **The chat's switch**, chosen when the chat is created (`conversation.create { memory }`, default on while the
  server's is on) and never changed after: it is the `memory` extension in the chat's agent selection, so it fixes
  the tool list and the prompt for the chat's whole life. A chat created while the server's switch is off, and every
  chat from before memory, has it off.
- **Everything derived from a chat follows it**: subagents, forks, a subagent's fork. Durable copies the agent
  selection; the two places tau rewrites a selection (a subagent's depth limit, a subagent's fork becoming a chat)
  keep `memory` as they found it.
- In a chat with memory, turning the server's switch off changes nothing in its prompt (what it saw stays in its
  context anyway; durable only appends) and makes the tool answer that memory is off.

## The store

Paths under `/memories`, as the model's own memory tool names them. A file's first lines may be front matter with a
`description`, which says when to read the file, not what is in it:

```
/memories/profile.md          ← at the top: in the prompt whole
/memories/preferences.md
/memories/topics/diet.md      ← below: in the prompt as its path and description
/memories/projects/tau.md
/memories/people/alice.md
```

One SQLite file beside the database (`tau.memory.db` for `tau.db`, as the search index is `tau.search.db`; back it up with the database: unlike the index, it cannot be rebuilt), one table that only
grows:

```
version(seq, path, content | null for a delete, conversation, entry, time, redacted)
```

- **Every change is a version**: the tool's, a dream's (a dream is a chat), and the user's from Settings (no
  conversation). `seq` orders the whole store. The current tree is each path's newest version.
- **Attribution** is the conversation and the entry with the model's call (a code mode script's, for its calls): a tau
  link.
- **Undo** is writing an old version's content again.
- **Redact** (`memory.redact`) blanks one past version, as Anthropic's memory store does: the history keeps that it was
  there and who made it, not what it said. Forgetting something is changing the file (it is gone from now on), then
  redacting the past versions that had it. The current version is not redacted: it would leave the file unknown.
- A rename is a delete and a write in one transaction.

## Concurrency

Optimistic concurrency control (Kung and Robinson): the server records, per chat and path, the version the chat last
saw (a `view`, its own write, or the file as its prompt showed it). A change to a file that has a newer version than
that, or that the chat never saw, is refused with the current content; the model reads it and changes it again. Two
chats changing the same file at once is rare, so a refusal costs one more call now and then, and it makes the model
look at what is there instead of merging blindly. A change made from Settings may name the version it was based on and
is checked the same way.

## The tool

One tool, `memory`, with the commands of Anthropic's memory tool, which the Claude models are trained on: `view`
(a file with line numbers, or a directory with each file's size and description), `create`, `str_replace`, `insert`,
`delete`, `rename`. Code mode scripts call it like any tool.

## The prompt

The `memory` section: the policy (one prompt: what is worth keeping, what never is, how to write it, how to keep the
top small), then the tree:

- every file at the top of `/memories`, whole;
- every other file as its path and description.

A fork starts with its source's section but has seen nothing itself: its first change to a file is refused once, with
the file as it is now. Copying what the source had seen would be wrong for a fork from an older message.

It is rendered when the chat's prompt is built and then kept: while the section is in the context, the renderer
returns it unchanged, so writes elsewhere never move a running chat's prompt (and its cache). After a compaction cuts
it out, the next request renders it again from the store as it is then. Rendering records the top files as seen by the
chat (above).

Only what is in the prompt costs tokens every turn, so only it has a budget: past it (8,000 tokens, counted roughly)
the section is cut with a line saying how much was left out, which tells the model in the chat and the dream alike that
the top needs to shrink. Files below the top are read when needed and have no limit.

## Dreaming

A dream is a hidden chat (`MetaDoc.hidden`) with the `memory`, `history` and `tau` extensions only, on the model
Settings choose (`settings.configure { memory: { dreamModel } }`, default the server's default model), its prompt the
same policy plus what dreaming is for.

- **Once a day**, a day after the last one started (at once on a server that never dreamed, and when memory is turned
  on), while memory is on. `memory.dream` starts one now.
- **It reads every chat with something new**: its message lists each as a tau link to the first entry no dream has
  reviewed, and the dream reads them with `history_read`. However many there are: a long list is a long dream, and
  compaction is there for it.
- **Which chats**: the user's own (no subagent, whose work reaches its chat as reports; no channel; no hidden chat, so
  no dream). With memory on, until Settings widen it to every chat (`dreamScope: "all"`): turning chats from before
  memory, or without it, into memory.
- **How far each chat was reviewed** is one number per chat, its last entry a dream read. A dream that ends well moves
  each of its chats' number to the entry it was told to read up to; a failed or cut one moves none, so the next dream
  reads them again.
- Dreams are reached from Settings > Memory's changes: each change a dream made links to its chat.

## Protocol

- `settings.configure`, `hello`: `memory: { enabled: boolean, dreamModel?: ModelRef, dreamScope: "memory" | "all" }`.
- `conversation.create`: `memory?: boolean`, default true; ignored while the server's switch is off.
- A Dialog: `memory?: true` for a chat with the switch on.
- `memory.files` → `{ files: { path, description?, bytes, seq, time }[] }`
- `memory.file { path }` → `{ path, content, seq, versions: Change[] }`
- `memory.changes { before?, limit? }` → `{ changes: Change[] }`, newest first;
  `Change = { seq, path, deleted?, redacted?, time, conversationId?, entryId? }`
- `memory.write { path, content, seq? }`, `memory.delete { path, seq? }`: as the user; `seq` the version it was based
  on (absent: no check).
- `memory.redact { seq }`
- `memory.dream` → `{ conversationId }`

## The apps (not built)

- Settings > Memory: the switch, the dream model, the files (path and description, open to read and edit), and the
  changes, each linking to the chat that made it.
- A chat's ⋯ menu: Memory as a row with the model and thinking level; before the first message, a switch. A small mark
  by the title while memory is in effect. Neither shows on a server that has never turned memory on.

## Not yet

- Import from another assistant.
- A replay harness: the policy over a fixed set of past chats into a throwaway store, two policies' stores compared.
