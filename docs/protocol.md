# tau wire protocol (v1)

One WebSocket per client, JSON text frames, compressed (permessage-deflate, every frame of 64 bytes or more). The
server hosts one pi-durable Harness; the client keeps its own cache and syncs against it. Files go over HTTP on the
same port, behind the same token: `POST /files?name=<name>` uploads one, `GET /files/<id>` fetches one (docs/files.md).
What the client does with the connection, and why, is in docs/network.md.

## Sync model

Durable keeps two kinds of state per conversation, and they sync differently:

| State | Shape | How it syncs |
|---|---|---|
| **Entries** | Immutable records with globally increasing numeric IDs (`pi.user`, `pi.assistant`, `pi.tool-result`, ...) | The client caches them forever, keyed by ID. It asks only for IDs after the newest it has, and pages older ones on demand. ID order is transcript order, also across a fork's inherited history. |
| **Docs** | Small mutable JSON: `pi.live` (streaming answer, running tools), `pi.inbox` (queued input), `pi.agent`, `pi.usage`, `pi.provider` | Snapshot on subscribe, then ops. Never cached across connections. |

Compare Telegram: entries are messages (cached, gap-filled by ID), docs are ephemeral state such as typing indicators.

Entries and docs come as clients show them (`server/src/outgoing.ts`), not as the model has them: without the
provider's replay data (`thinkingSignature`, `textSignature`, `thoughtSignature`: opaque, and in a reasoning model's
transcript nearly half of what it weighs), a `pi.system` entry without its `model` (the prompt and tools; no client
shows them), images by reference.

Reconnect is therefore cheap: `conversation.subscribe { after: <newest cached ID> }` returns only the missing entries
plus a fresh docs snapshot. When too many entries are missing, the server returns the newest `limit` and a `gap`: the
client marks that ID range unknown (a *hole*) and fills it with `conversation.history` when the user scrolls there.

`serverId` identifies the storage. If it changes, the server's database was replaced and the client drops its cache.

## Frames

```jsonc
// client -> server
{ "id": 1, "method": "conversation.subscribe", "params": { ... } }
// server -> client
{ "id": 1, "result": { ... } }
{ "id": 1, "error": { "code": "not_found", "message": "..." } }
{ "event": "conv.entries", ... }   // push, no id
```

Requests may run concurrently; responses carry the request's `id`. Those that change a conversation (`submit`,
`submission.withdraw`, `submission.abort`, `conversation.abort`, `reset`, `compact`, `configure`) run one at a time
per conversation, in the order they arrived, across connections; creates run one at a time.

A socket nothing comes in on for 45 seconds (no frame, ping or pong) is closed: the server pings every 15 seconds, and
a client that answers pings, or pings itself, stays. A phone that lost its network, or an app suspended in the
background, so stops counting as a client in the foreground (`client.presence`) and stops being sent to.

Error codes: `bad_request`, `not_found`, `busy`, `unauthorized`, `too_large`, `unsupported`, `withdrawn`,
`file_missing`, `internal`.
Only `internal` may pass on a retry; the others are final for that request. A frame larger than 96 MB closes the
socket, so a client must not send one (content limits below are far under it).

## Methods

### `hello`
`{ protocol: 1 }` -> `{ protocol: 1, serverId: string, defaultModel: ModelRef, defaultThinkingLevel: string, cacheWarming: string, compaction: { enabled: boolean, ratio: number, maxTokens: number }, subagentDepth: number, timeZone: string | null, systemTimeZone: string, memory: { enabled: boolean, dreamModel?: ModelRef, dreamScope: "memory" | "all" }, hostname: string, piRevision: string, uptime: number, apns: boolean, maxFileBytes: number }`

Where a conversation runs is the server's: every chat starts in its user's home directory (`--cwd` for tests), and the agent goes where the work is. Clients do not pick a directory.
`hostname` is the computer's name, `piRevision` the pi commit the server links, `uptime` seconds since it started.
`apns`: the server has the account's APNs key and sends Apple's pushes (docs/notifications.md). `maxFileBytes`: the
largest file it keeps (docs/files.md).

Must be the first request. A different `protocol` is rejected. It is answered before the server reads the next frame,
so its answer comes before any other: a client may send its first requests right behind it, in the same flight, and
ignore their answers if `serverId` is not the database it sent them for.

### `models.list`
`{ query?: string }` -> `{ models: { provider, id, name, reasoning, thinkingLevels: string[], contextWindow, input: ("text"|"image")[] }[] }`

Models the server has credentials for. `thinkingLevels` are the levels the model has, `off` first (pi-ai's
`getSupportedThinkingLevels`). With no query, only reads the current local catalog; opening a picker never fetches
upstream. Clients show cached models immediately and request this local list when opening the picker, so background
updates appear without reconnecting.

An optional nonempty `query` (at most 200 characters) asks the server to refresh only if no available model matches
all its words, case-insensitively, in the name or `provider/id`. The response is still the full list, for the client to
filter. Clients debounce empty-result searches by 500 ms and try a query once per picker; the server coalesces
refreshes and permits at most one miss-triggered check per minute across all clients. A failed check keeps the last
known models. See [Model catalogs](models.md) for background updates and persistence.

### `client.presence`
`{ active: boolean, computer?: true, idle?: number }` -> `{}`

Whether this client's app is in the foreground, showing its own banners: while any client is, the server pushes
nothing (docs/notifications.md). With `computer`: whether the user is at this computer, whose app notifies them; the
phones' Live Activities are still updated. `idle`, with `active: false`: milliseconds since the computer was last
touched; answers since then go to the phones. A closed connection counts as inactive.

### `devices.register`
`{ deviceId, environment: "development" | "production", topic, token?: string | null, alerts?: boolean, pushToStart?: string | null, pushKey?: string | null }` -> `{}`

A phone's registration for Apple's pushes: its APNs device token (hex), its bundle ID, whether it wants answers as
notifications, its Live Activity push-to-start token, and the key an answer's push is sealed with (32 bytes, base64;
docs/notifications.md "Sealed"). Given fields replace the stored ones; null clears a token.
`devices.unregister { deviceId }` forgets it. `bad_request` on a server without the APNs key or a relay.

### `liveActivity.update`
`{ deviceId, activity: { id?, token?, rows: ActivityRow[], accent? } | null }` -> `{}`

The device's Live Activity for this server's chats, as the app shows it, with the activity's push token; the server
updates it while no app is in the foreground (docs/live-activity.md). Null: it ended.

```ts
type ActivityRow = { appId: number; conversationId: number; title: string; state: "working" | "done" | "failed";
  since: number; finishedAt?: number; detail?: string; watchedAt: number }   // times in epoch ms
```

### `liveActivity.start`
`{ deviceId, rows: ActivityRow[], accent? }` -> `{ result: "updated" | "started" | "none" }`

From an app that cannot start an activity (in the background, for a notification's reply): the server updates the
device's activity, or starts one with its push-to-start token.

### `settings.configure`
`{ defaultModel?: ModelRef, defaultThinkingLevel?: string, cacheWarming?: "off" | "streaming" | "idle", compaction?: { enabled?: boolean, ratio?: number, maxTokens?: number }, subagentDepth?: number, timeZone?: string | null, memory?: { enabled?: boolean, dreamModel?: ModelRef | null, dreamScope?: "memory" | "all" } }` -> `{ defaultModel: ModelRef, defaultThinkingLevel: string, cacheWarming, compaction, subagentDepth, timeZone, systemTimeZone, memory }`

`memory` is memory (docs/memory.md): `enabled` the server's switch, off until turned on; `dreamModel` the model memory
dreams run on, `null` back to the default model; `dreamScope` which chats dreams read: those with memory on
(default) or every chat.

`timeZone` is the zone the model reads times in (docs/time-sense.md), an IANA name (`Asia/Shanghai`); `null` or `""`
goes back to the machine's, `systemTimeZone`, which is the zone while `timeZone` is `null`. An unknown name is
refused. A change rewrites the times of every conversation's requests, so each misses the prompt cache once.

`subagentDepth` is how many levels of subagents a chat may have below it (1 to 5, default 2; `hello` gives it too): a
subagent at the last level has no subagent tool. It applies to subagents started after the change.

`compaction` is when the server compacts a conversation's context (docs/compaction.md): at `ratio` of the model's window (0.3 to 0.95, default 0.9), but never past `maxTokens` (at least 32000, default 700000); `enabled: false` leaves only overflow and manual compaction. A change applies from the next request of every conversation.

The model and thinking level new conversations get, for every client; they survive restarts, and the model overrides
the server's `--model`. A create fixes both in the conversation, the level fitted to its model as pi's
`clampThinkingLevel` fits it: changing a default moves no existing conversation. `conversation.configure` fits the
level the same way, and again after a model change.

### `search`
`{ query, typing?: boolean, conversationId?, kinds?: ("user" | "assistant" | "reasoning" | "title")[], offset?, limit? }`

Full-text search over what the user and the model said and the model's reasoning; tool calls and output are not
indexed (docs/search.md). Words must all appear, `"a phrase"` matches in order, `-word` leaves a conversation out; the
last word matches as a prefix from two letters with `typing: true` (it is still being typed), longer rare words with
one typo; CJK words match as substrings and identifiers by their parts.

Without `conversationId`, conversations best first (default 20 from `offset`):

```ts
{
  results: {
    conversationId; score: number; matches: number; spread: boolean;
    hits: { kind; entryId?; time: number; text: string; before: boolean; after: boolean; ranges: [number, number][] }[];
  }[];
  total: number;                       // conversations matching, at least
  terms: { tokens: string[]; prefix: boolean; variants: string[] }[];   // the query as compiled, to mark words
  ms: number;
}
```

`hits[0]` is an excerpt of the best part, `ranges` the matched words in it (UTF-16). With `conversationId`, that
conversation's matching entries, newest first, its origins' up to where it was forked included:
`{ hits: { entryId, kind, time }[], terms }`.

### `usage.report`
`{ days?: number, tzOffset?: number }` -> `{ days, models, conversations, total, previous }`

What the models cost over the last `days` days (default 30, 0: all), each day cut at the client's midnight (`tzOffset`:
minutes east of UTC). From a ledger of every answer's `usage` the server keeps with the search index
(`server/src/search/usage.ts`):

```ts
type Totals = { cost: number; input: number; output: number; cacheRead: number; cacheWrite: number; replies: number };
{
  days: { day: "2026-10-21"; models: Record<string, Totals> }[];     // oldest first, every day of the span
  models: (Totals & { model: string })[];                            // `provider/modelId`, costliest first; prompt cache
                                                                     // refreshes as `tau/cache-warming`, their count in `replies`
  conversations: (Totals & { conversationId })[];                    // the 20 costliest
  total: Totals & { conversations: number };
  previous: Totals;                                                  // the span just before, for the change
}
```

### `usage.background`
`{ since?: number, before?: number, limit?: number }` -> `{ calls: BackgroundCall[] }`

The requests that are no answers, newest first: prompt cache refreshes (docs/cache.md) and compaction summaries. An
answer is an entry of its conversation, with its `usage`; these are only in the usage ledger, which `usage.report`
counts as the models `tau/cache-warming` and `tau/compaction`. Those after `since` and before `before` (epoch ms,
exclusive), at most `limit` (default 200, at most 1000).

```ts
type BackgroundCall = { kind: "cache-warming" | "compaction"; conversationId: number; time: number; // epoch ms
  input: number; output: number; cacheRead: number; cacheWrite: number; cost: number };
```

### `media.get`
`{ conversationId, entryId, index }` -> `{ mimeType, data }`: an image of an entry, which entries carry by reference
(docs/media.md). `not_found` when the entry has no such image. A photo the user sent is a file too, named in its
message's attachments block: fetch that with `GET /files/<id>` instead, beside the socket.

### `accounts.subscribe`, `accounts.*`

The server's logins to model providers, their logins in progress and their plan usage (docs/accounts.md, which has
the types). `accounts.subscribe {}` -> `AccountsState`, then `{ event: "accounts", state: AccountsState }` after every
change, the whole state each time; usage a minute old or more is asked for again on subscribe.

- `accounts.refresh { id? }` -> `{}` once the account's usage, or every subscription account's, was asked for (at most
  every 20 seconds an account, not while its endpoint said 429).
- `accounts.login { provider, type: "oauth" | "api_key" }` -> `{ login }`; the login's events and its prompt are in
  the state's `logins`. `accounts.answer { login, prompt, value }` -> `{}` (`bad_request` when that prompt is no longer
  asked); `accounts.cancel { login }` -> `{}`.
- `accounts.use { id }`, `accounts.rename { id, label }` (empty: no label), `accounts.remove { id }` -> `{}`;
  `not_found` for an unknown ID.

### `dialogs.subscribe`
`{ since?: string }` -> `{ dialogs: Dialog[], version: string, full: boolean }`, then `{ event: "dialog", dialog, version }`
events.

Every change to a Dialog gets the next `version`. With `since`, a version a response or event gave, only the Dialogs
changed after it come (`full: false`); without one, or with one from before the server restarted (versions are per
process), all of them (`full: true`), which replace what the client had. Nothing is ever removed (Hide is a flag), so a
client merges a partial list by conversation ID. A client keeps the newest version it has applied with its list, and
the next connection asks for what changed since; the response comes after what was committed before the request, and
every later change as an event after it.

```ts
type Dialog = {
  conversation: ConversationRecord;   // { id, parent?: { conversationId, at }, owner?: { conversationId, taskId } }
  title?: string;
  createdAt?: number;                 // epoch ms
  channel?: string;                   // a channel, by name: runs no model; a message sent there goes to its members (docs/channels.md)
  members?: number[];                 // a channel's: its members' conversation IDs, in the order they joined
  last?: EntrySummary;                // newest entry; dialogs sort by last.id descending
  agent: { model?: ModelRef }; // effective model
  busy: boolean;                      // a run is going
  read?: number;                      // the last entry the user has seen
  unreadCount: number;                // assistant messages with text after `read`, at most 99
  markedUnread?: true;                // marked unread by hand
  archived?: true;                    // in Archived Chats, out of the main list
  hidden?: true;                      // hidden by the user: out of every list and search
  pinned?: number;                    // pinned to the top of its list, higher first (when it was pinned, in ms)
  timers?: number;                    // its timers that can still fire (docs/timers.md): the chat's menu offers them
  cache?: PromptCache;                // its prompt cache and its refreshes, once there is either (docs/cache.md)
};
type PromptCache = {
  // Only while the entry is in the cache of the conversation's model, the one the next request reads:
  ttl?: number;                       // ms the provider keeps it
  at?: number;                        // epoch ms it was last written or read; it expires at `at + ttl`
  warming?: true;                     // refreshes keep it
  until?: number;                     // with warming between runs: epoch ms it will expire, the idle window's last
                                      // refresh plus `ttl` (none while a run works: it lasts as long as the run)
  warms?: number; cost?: number; saved?: number; // refreshes over the conversation's life, their cost, what they saved
  failures?: number;                  // refreshes that failed, when any did
};
type EntrySummary = { id: number; kind: string; role?: string; text: string; timestamp?: number;
  ended?: "failed" | "stopped" };      // an answer that did not come to its end
```

Conversations owned by a task (subagents) have `owner`; a chat list usually hides them. The server's `subagent` tool
runs them in the background: a spawn creates one, titled after its task, and returns at once. Every run of the
subagent that answers reports its answer to the parent (its leader), whoever started the run: the parent's spawn or
send, a steer, or the user writing in the subagent's own chat. The report is a run-end task of the run (durable's
`afterRun`), resumed after a crash and sent once, as a user message of the parent, submitted as a steer (a parent still
working reads it at its next step, not after its whole answer), `<subagent name="…" conversation="…"
status="answered|failed">answer</subagent>`, which an app shows as the subagent's card. A run that fails (its
`pi.live.runFailure`) sends `status="failed"` with a short note instead ("helper failed: the model failed (…)."); a
stopped one, or one a new context ended, sends nothing. Reports and notes are submitted with durable's `onAbort:
"keep"`: the parent's Stop leaves one that waits in its queue there (`pi.inbox`), starting no run, and the parent's
next run reads it; the apps show it in the queue as the subagent's answer, without Edit, and do not put it back in the
field on Stop. Delete (`submission.abort`) still withdraws it. A spawn may start from a copy of the parent (`fork: true`, the
transcript up to the request) and on another model or effort (`model: "provider/id"`, `thinking`); a send may switch
them, with a message or alone, from the subagent's next request, even in the middle of a run. The call's details
(`pi.live.tools[i].details` while it runs, the `pi.tool-result` entry's `details` after) say which:
`{ name, conversationId, action, model?, thinking?, fork? }`. Subscribe to the conversation like any other to show the
subagent's own transcript.

A dialog's `busy` is its own run only. Whether its subagents work is their dialogs' `busy` (they are in the list, with
`conversation.owner`): the iOS app shows a chat as working, with Telegram's typing dots, while it or any subagent under
it, at any depth, works.

### `conversation.create`
`{ requestId?: string, title?, autoTitle?: boolean, agent?: AgentPatch, memory?: boolean }` -> `{ dialog: Dialog }`

`memory` (default true) is the chat's memory switch (docs/memory.md), fixed now; while the server's switch is off the
chat has no memory whatever it says. The Dialog says `memory: true` when it has.
With `requestId`, a repeated create (after a lost response) returns the conversation the first one made.

With `autoTitle`, the server names the conversation in a few words after its first answer (with the conversation's
model) and pushes the new title as a `dialog` event; `title` stands in until then.

### `conversation.fork`
`{ conversationId, at: EntryId, title?, requestId?, agent?: AgentPatch }` -> `{ dialog: Dialog }`

The fork starts with the agent the conversation had at `at`. `agent` changes it in the commit that creates the fork,
as for `conversation.create`: a model or thinking level it leaves out is the conversation's current one, and the
thinking level is fitted to the model. A client sends the model and thinking level it shows, so an edit (a fork before
the edited message) answers with the model picked last, not the one the original had back then.

The fork starts read up to `at`, and in the main list. With `requestId`, a repeated fork returns the conversation the
first one made, as for `conversation.create` (the two share their request IDs).

The fork's instructions say whose fork it is ("This chat is a fork of the chat "<title>" (<link>) ..."). Its subagents
come along as copies, each as it was at `at`: a fork of the subagent at its newest entry up to `at`, owned by the new
chat and reporting to it, its own subagents copied the same way; subagents started after `at` don't. A fork of a
subagent's chat is a chat: no longer told it is a subagent, with the subagent tool. Its Dialog has `spentBefore`: what
the history it starts with cost.

### `conversation.configure`
`{ conversationId, agent: AgentPatch }` -> `{}`

```ts
type AgentPatch = {
  model?: { provider: string; modelId: string } | null;
  thinkingLevel?: "off" | "minimal" | "low" | "medium" | "high" | "xhigh" | null;
  instructions?: string | null;
};
```

`null` clears a field back to the server default.

### `conversation.rename`
`{ conversationId, title }` -> `{}`

A title of 1 to 64 characters, whitespace collapsed. A renamed conversation is never named automatically again, even
by a title being written when the rename arrives.

### `conversation.read`
`{ conversationId, at: EntryId }` -> `{}`

The user has seen the conversation up to `at`: moves `read` forward (never back) and clears `markedUnread`. A client
sends it while the chat is on screen, as entries arrive: at most every two seconds, the newest.

### `conversation.mark`
`{ conversationId, unread?: boolean, archived?: boolean, hidden?: boolean, pinned?: number | false }` -> `{}`

The chat list's actions: `unread: true` is Mark as Unread; `unread: false` is Mark as Read (`read` moves to the newest
entry). `archived` moves the conversation into or out of Archived Chats. `pinned` pins it with that sort key (clients
send the time, so the newest pin is on top across servers), `false` unpins it. `hidden: true` is Hide: the
conversation leaves every chat list and search, on every device; it is kept, as durable keeps every conversation (it
deletes none), and `hidden: false` shows it again.

### `conversation.subscribe`
`{ conversationId, after?: EntryId, limit?: number }` ->

```ts
{
  conversation: ConversationRecord;
  docs: Record<string, JsonObject>;   // pi.live, pi.inbox, pi.agent, pi.usage, pi.provider, tau.compactions, tau.versions
  entries: EntryRecord[];             // ascending
  head?: EntryId;                     // first entry of the model's active context (after the newest reset/compaction)
  hasOlder: boolean;                  // only without `after`: entries exist before entries[0]
  gap?: { after: EntryId; before: EntryId }; // entries with after < id < before were skipped
}
```

- Without `after`: the newest `limit` entries (default 50, max 500).
- With `after`: every entry with a greater ID, unless there are more than `limit`; then the newest `limit` and a `gap`.

`submissions` lists the conversation's unsettled submissions (`queued`, `placed`).

After the response, the server pushes one frame per commit that touched the conversation, in commit order:

```ts
{
  event: "conv.commit";
  conversationId: number;
  docs?: Record<string, JsonObject>; // replace all docs first (the server fell behind and resynced)
  ops?: Op[];                        // then apply these doc ops; paths are relative to the docs object
  entries?: EntryRecord[];           // new entries, ascending; may repeat ones already received: upsert by ID
  head?: EntryId;                    // a reset or compaction moved the start of the active context
}
```

Apply a frame as a whole before rendering: when a run ends, the frame that removes `pi.live.run` also carries the
answer entry.

`tau.compactions` is tau's own: `{ items: CompactionRecord[] }`, what became of the conversation's compactions
(`server/src/compactions.ts`: `taskId`, `reason`, `blocking`, `startedAt`, `state` running | waiting | placed | stale |
failed | empty, `entryId` once placed, `after` (the newest entry when one ended unused), `error`, `tokensBefore`,
`tokensAfter`, `cost`). It changes as a whole: a `conv.commit` frame with the op `["s", ["tau.compactions"], value]`.

`tau.versions` is tau's too (`server/src/versions.ts`): the versions of edited messages, and what clients hide.

```ts
{
  groups: Record<string, {           // by the first version's message
    versions: { message: EntryId; at: number; text: string; spans?: [EntryId, EntryId][]; answer?: string; cost?: number }[];
    current: number;                 // the version shown
  }>;
  hidden: [EntryId, EntryId][];      // inclusive ranges: entries of versions not shown, sorted
}
```

A client shows no entry whose ID is in a `hidden` range, nor `tau.edit` and `tau.version` entries (an edit's and a
switch's, which carry the context edits). A version not shown has its `spans` (its entries), the first line of its
last answer and what it cost, from when it was left; the one shown has neither, the transcript says it. The doc
changes in the frame of the entry that changes it, with the op `["s", ["tau.versions"], value]`.

Separately, `{ event: "submission", record: SubmissionRecord }` reports a status change of a submission: of every
conversation once `dialogs.subscribe` was called, else of the subscribed ones. It is sent when the change commits and
may arrive before or after the `conv.commit` with the entry it references.

Subscribing again replaces the previous subscription of that conversation.

### `conversation.unsubscribe`
`{ conversationId }` -> `{}`

### `conversation.history`
`{ conversationId, before?: EntryId, after?: EntryId, limit?: number }` -> `{ entries: EntryRecord[], hasOlder: boolean }`

Entries with `after < id < before`, newest `limit` (default 50, max 500), ascending; without `before`, the newest. `hasOlder`
is true when more entries remain in that range, below `entries[0]`. With `after` and without `before` it brings a cached
transcript up to date without subscribing, as the app preloads the chats at the top of its list (docs/chat-open.md);
`hasOlder` then means a gap between the cache and `entries`.

### `conversation.submit`
`{ conversationId, requestId: string, content: string | { type: "text", text }[], attachments?: { id: string, as?: "image" | "file" }[], whenBusy?: "steer" | "followUp" | "reject", edit?: EntryId }`
-> `{ submission: SubmissionRecord }`

With `edit`, a user message the chat shows, the content is that message's next version (docs/edits-and-forks.md): a
running answer is stopped and what is queued withdrawn, then the chat goes on from the new text in the same
conversation; the message and everything after it are hidden from the model and kept, as a version `tau.versions`
lists. `before_summary` when the message is older than the context's start (a compaction or reset): it can't go back
there in place, so the client forks before the message instead. A repeat with the same `requestId` does nothing more.

`attachments` names files uploaded with `POST /files` (at most 20): the message starts with a block naming each by path,
and those `as: "image"` the model also sees (docs/files.md). With attachments, `content` may be empty.

`requestId` is client-generated (a UUID) and makes the send idempotent: retrying after a dropped connection returns
the existing submission instead of sending twice. Persist it with the outgoing message until the server acknowledges.

`SubmissionRecord.status`: `queued` (in the inbox) -> `placed` (in the transcript, `entry` set) -> `done` (`answer` set)
or `unanswered` (`reason`: `aborted`, `model_error`, `stale`, ...).

Photos and files are attachments, not content: an image block is `bad_request`. Content is refused before admission,
with nothing written: `too_large` over 1,000,000 characters of text or 20 attachments; `withdrawn` when `submission.withdraw` named the request ID first; `file_missing`
when an attachment's ID names no file (never uploaded, or swept a day after): upload it again.

### `conversation.version`
`{ conversationId, message: EntryId }` -> `{}`

Shows another version of an edited message: `message` is that version's message (`tau.versions`). A running answer is
stopped first; the version shown is hidden and kept, and the model reads the other again, as it was. `before_summary`
when either version reaches before the context's start: the client forks at the version's last entry (its last
`spans` end) instead, where the fork shows it as it was.

### `conversation.continue`
`{ conversationId, requestId: string }` -> `{ submission: SubmissionRecord }` (`type: "continue"`)

Asks the model again after a run that ended without an answer, on the context as it is: the message is not sent
again, so it is in the chat and the model's context once. Why the run ended is `docs["pi.live"].runFailure`, until
the next run starts: `{ reason, detail?, taskId, inputs }`, `reason` one of `model_error` (`detail` the error),
`no_model` (`detail` the model), `interrupted` (the server stopped while the model answered), `restart_limit`,
`faulted`, `orphaned`, `turn_limit`, `aborted`, `reset`, or `nothing_to_answer` (the context ends in an answer, so a
continue has nothing to do). `requestId` makes it idempotent as for a submit. Only an idle conversation takes one:
while a run works it is `busy`, never queued. Messages a failed run left queued join the run.

### `submission.withdraw`
`{ conversationId, requestId }` -> `{ result: "withdrawn" | "aborted" | "already_placed" | "settled", submission? }`

Takes back a message by its request ID, whether or not its submit has arrived: `aborted` it left the inbox,
`already_placed` it is in the transcript, `settled` it had ended before (see `submission`), `withdrawn` no submit had
arrived, and one that arrives later is refused with `withdrawn`. This is what makes cancelling a message whose submit
is in flight safe (docs/sending.md).

### `submission.abort`
`{ conversationId, submissionId }` -> `{ result: "aborted" | "already_placed" | "settled" | "not_found" }`

### `conversation.abort`
`{ conversationId }` -> `{}`. Stops the current run and withdraws queued inputs; resolves once idle.

### `conversation.compact`
`{ conversationId, instructions? }` -> `{ taskId }`

### `conversation.reset`
`{ conversationId, handoff? }` -> `{}`

### `memory.*`
Settings > Memory (docs/memory.md). Paths start at `/`. A change is the user's: no chat, no entry.

```ts
type Change = { seq: number; path: string; deleted?: true; redacted?: true; time: number; conversationId?: number; entryId?: number; dream?: true };
```

- `memory.files` -> `{ files: { path, description?, bytes, seq, time }[], dream?: { conversationId, started, ended?, ok? } }`: the
  files, and the last dream (running while it has no `ended`)
- `memory.file { path }` -> `{ path, content, seq, versions: Change[] }` (newest first)
- `memory.version { seq }` -> `Change & { content? }`: one version, with its content unless it is a delete or redacted
- `memory.changes { before?: seq, limit? }` -> `{ changes: Change[] }`, newest first: the store's history, each linking to
  the chat that made it (a dream's chat too)
- `memory.write { path, content, seq? }`, `memory.delete { path, seq }` -> `{ seq }`: `seq` is the version the change
  was based on, absent for a new file; `busy` when the file is at another version, exists for a new one, or is gone
- `memory.redact { seq }` -> `{}`: blanks a past version's content; `bad_request` for a file's current version
- `memory.dream` -> `{ conversationId }`: starts a dream now; `bad_request` while memory is off or one runs
- `memory.dreams` -> `{ dreams: { conversationId, started, ended?, ok?, files }[] }`, newest first: every dream, with how
  many files it changed

### `timers.list`, `timer.*`
Settings > Timers and a chat's menu (docs/timers.md). A timer's ID is the server's, the same from every chat. Times are
epoch ms.

```ts
type TimerOut = {
  id: number; conversationId: number; title: string;
  schedule: string;                    // the rule in words: "Weekdays at 09:00", "Every 2h", "Once"
  rule: { kind: "once", at } | { kind: "every", everyMs, from }
      | { kind: "recur", freq: "daily" | "weekly" | "monthly" | "yearly", interval, time, start, days?, monthDay?, month? }
      | { kind: "daily", time, days? } | { kind: "monthly", day, time };   // the last two: kept by the first timers
  state: "active" | "paused" | "ended" | "cancelled";
  nextAt?: number; until?: number; times?: number;
  fires: number; skipped: number;      // fires so far; those missed or dropped
  createdAt: number; lastAt?: number; endedAt?: number;
};
```

- `timers.list { conversationId? }` -> `{ timers: TimerOut[] }`: every timer, or one chat's: active by next fire, paused,
  then those ended or cancelled in the last 30 days
- `timer.get { id }` -> `{ timer: TimerOut & { prompt, recent } }`: `recent` its last 10 fires, newest first,
  `{ n?, at, due, dropped?, missed?, quiet?, status?: "waiting" | "running" | "answered" | "unanswered", entryId? }`;
  a dropped fire has no `n`
- `timer.run`, `timer.pause`, `timer.resume`, `timer.cancel { id }` -> `{ timer: TimerOut }`: as the user; `busy` for a
  run while the last fire waits, a pause of a paused timer, a resume of an active one, any change to one that ended;
  `not_found`

## Ops

Doc changes use Chord's operation format, applied in order. `path` is an array of object keys and array indices.

| Op | Meaning |
|---|---|
| `["r", value]` | Replace the root (the whole `docs` object). |
| `["s", path, value]` | Set the value at `path` (create or replace). |
| `["d", path]` | Delete the key or array element at `path`. |
| `["a", path, text]` | Append `text` to the string at `path` (streaming text). |
| `["t", path, n]` | Remove the first `n` characters of the string at `path` (UTF-16 code units; tool output windows). |
| `["p", path, index, deleteCount, items]` | Splice the array at `path`. |
| `["m", path, permutation]` | Reorder the array at `path`: `new[i] = old[permutation[i]]`. |

## Rendering hints

- `pi.live.generation.message` is the partial assistant message while it streams; it disappears when the final
  `pi.assistant` entry arrives.
- `pi.live.tools[i]` is a running tool call (`status`, streaming `output`); its result arrives as a `pi.tool-result`
  entry, linked by `entry`.
- `pi.inbox.items` are queued inputs not yet in the transcript.
- `pi.system` entries change the system prompt and tools; most UIs hide them.
- `pi.live.nestedTools[i]` is a call a running tool made (a code mode script's), by `parentCallId`; once the script
  ends its result's `details.calls` lists them. `tau.files` and `tau.subagent` entries are what such a call sent or
  started, display only (docs/codemode.md).
- A `pi.assistant` message has `timestamp` (its request began), `durationMs` (until it ended) and, from servers that
  time it, `firstTokenMs` (until its first text, thinking or tool call streamed; `server/src/timing.ts`). The clients
  show a run's first `firstTokenMs` and its answers' `usage.output` over their writing (`durationMs` less
  `firstTokenMs`) on its last answer's footer line while its menu is open, after "worked for" and with the date beside
  the time: "worked for 25s, ttft 1.2s, 68 tok/s", the speed only after a second of writing, the line cut at its end
  when it does not fit.
