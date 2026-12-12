# Memory

Status: server built (`server/src/memory/`); the apps' Settings > Memory, the chat's indicator and the new chat's
switch are being built.

What the model knows about the user across chats: a small tree of Markdown files the model reads and writes with one
tool, the top of it in every memory chat's system prompt, tidied every night by a hidden chat: dreaming. It is
not searching past chats: `history_search` and `history_read` (docs/history.md) do that in every chat, memory or
not, and that is a feature. Memory is the part put in front of the model without its asking.

The store, its history and the concurrency rule are fixed; what is remembered, forgotten and kept at the top is one
prompt (`server/src/memory/policy.ts`), changed by editing it.

## Switches

- **The server's switch** (Settings, `settings.configure { memory: { enabled } }`), off until turned on. Off: the
  tool answers that memory is off, no prompt gets memory it did not already have, and no dream starts. The store is
  not touched; Settings still shows and changes it. Turned on again, everything goes on where it was.
- **The chat's switch**, chosen when the chat is created (`conversation.create { memory }`, default on while the
  server's is on) and never changed after: it is the `memory` extension in the chat's agent selection, so it fixes
  the tool list and the prompt for the chat's whole life. A chat created while the server's switch is off, and every
  chat from before memory, has it off.
- **Subagents and forks follow their chat.** Durable copies the agent selection; the two places tau rewrites a
  selection (a subagent's depth limit, a subagent's fork becoming a chat) keep `memory` as they found it.
- In a chat with memory, turning the server's switch off changes nothing in its prompt (what it saw stays in its
  context anyway; durable only appends) and makes the tool answer that memory is off.

## The store

Paths from `/`. A file's first lines may be front matter with a `description`, which says when to read the file, not
what is in it:

```
/profile.md          ← at the top: in the prompt whole
/preferences.md
/topics/diet.md      ← below: in the prompt as its path and description
/projects/tau.md
/people/alice.md
```

One SQLite file beside the database (`tau.memory.db` for `tau.db`, as the search index is `tau.search.db`). Unlike
the index it cannot be rebuilt: back it up with the database. Not in `tau.db`: tau keeps its state there only through
durable's documents, which cannot list or query, and a second writer on durable's file could hold up its commits.

```
version(seq, path, content | null for a delete, deleted, redacted, time, conversation, call, entry)
dream(conversation, started, ended, ok)
```

- **Every change is a version**: the tool's, a dream's (a dream is a chat), and the user's from Settings (no chat).
  `seq` orders the whole store and is each version's number. The current tree is each path's newest version.
- **Attribution** is the chat, the model's call, and the entry the call is in, which the call's tool task names (a
  code mode script's calls: the script's entry). A tau link.
- **Undo** is writing an old version's content again.
- **Redact** (`memory.redact`) blanks one past version, as Anthropic's memory store does: the history keeps that it was
  there and who made it, not what it said. Forgetting something is changing the file (it is gone from now on), then
  redacting the past versions that had it. A file's current version is not redacted: change the file first.

## Concurrency

HTTP's conditional requests. Every file shows its version where the model sees it: the prompt's top files, `view`,
the result of a change. A change to a file names the version it was based on (If-Match): another version, or none,
is refused with the file as it is now and its version, and the model makes the change again on that. A new file names
no version (If-None-Match: *): if the path exists, the refusal shows it. The server keeps no state about who saw what,
so forks, edits and compaction need nothing: what the model can name is what its context shows. Settings follow the
same rule.

## The tool

One tool, `memory`, with the commands of Anthropic's memory tool and a `version`: `view` (a file with its version and
line numbers; or a directory, `/` for all, with each file's size, version and description), `create`, `str_replace`,
`insert`, `delete`, `rename`. Delete and rename are a file's; a directory is its files, one by one. Code mode scripts
call it like any tool.

## The prompt

The `memory` section: the policy, then the tree:

- every file at the top, whole, with its version;
- every other file as its path and description.

It is rendered when the chat's prompt is built and then kept: while the section is in the context, the renderer
returns it unchanged, so writes elsewhere never move a running chat's prompt (and its cache). After a compaction cuts
it out, the next request renders it again from the store as it is then.

Only what is in the prompt costs tokens every turn, so only it has a budget: past 4,000 tokens (counted roughly) the
section is cut with a line saying how much was left out, which tells the model in the chat and the dream alike that
the top needs to shrink. Files below the top are read when needed and have no limit.

## Dreaming

A dream is a hidden chat (`MetaDoc.hidden`: no chat list, no search, no notification) with the `tau`, `history` and
`memory` extensions only, on the model Settings choose (`settings.configure { memory: { dreamModel } }`, default the
server's default model), its prompt the same policy plus what dreaming is for.

- **When**: every day at 5:12 in the server's time zone (Settings > Time Zone), while memory is on. A server that was
  down at a 5:12 that passed while memory was on dreams when it comes up. `memory.dream` dreams now.
- **What it is told**: when the last dream that ended well started, or that there was none. It finds what the chats
  said since then with `history_search` and reads what matters with `history_read`, going further back when it helps.
  A dream ends well when its last answer is no error and was not stopped.
- **What it sees** is the dream scope (`dreamScope`): its `history_search` finds, and its `history_read` reads, the chats
  with memory on, or, widened in Settings to `"all"`, every chat: turning chats from before memory, or without it, into
  memory. A link to a chat out of scope, found in some tool's output, does not open it. Past dreams are hidden, so
  search never finds them.
- Dreams are listed in Settings > Memory > Dreams, each with how many files it changed and opening its chat; each change
  a dream made links to its chat too.

## Protocol

- `settings.configure`, `hello`: `memory: { enabled: boolean, dreamModel?: ModelRef, dreamScope: "memory" | "all" }`.
- `conversation.create`: `memory?: boolean`, default true; ignored while the server's switch is off.
- A Dialog: `memory?: true` for a chat with the switch on.
- `memory.files` → `{ files: { path, description?, bytes, seq, time }[], dream?: { conversationId, started, ended?, ok? } }`
- `memory.file { path }` → `{ path, content, seq, versions: Change[] }`
- `memory.version { seq }` → `Change & { content? }`
- `memory.changes { before?, limit? }` → `{ changes: Change[] }`, newest first;
  `Change = { seq, path, deleted?, redacted?, time, conversationId?, entryId?, dream? }` (`dream`: made by a dream)
- `memory.write { path, content, seq? }`, `memory.delete { path, seq }`: as the user; `seq` the version the change
  is based on, absent for a new file; refused as the tool's changes are (`busy`).
- `memory.redact { seq }`
- `memory.dream` → `{ conversationId }`
- `memory.dreams` → `{ dreams: { conversationId, started, ended?, ok?, files }[] }`, newest first

## The apps

- Settings > Memory: the switch, the dreaming model and scope, the dreams, Dream Now, the files (path and description, open to read,
  edit and see versions), and the changes, each linking to the chat that made it.
- A chat's ⋯ menu: Memory with the model and thinking level; before the first message, a switch. A mark by the title
  while memory is in effect. Neither shows on a server with memory off and a chat without it.

## Not yet

- A replay harness: the policy over a fixed set of past chats into a throwaway store, two policies' stores compared.
