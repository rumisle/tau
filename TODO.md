# To do

## The web client still forks on an edit

The server and the app edit in place (docs/edits-and-forks.md): `conversation.submit` with `edit`, the `tau.versions`
doc's hidden spans, `tau.edit` and `tau.version` entries, `conversation.version`. The web client still edits by
`conversation.fork`, so an edit there makes a second chat, and a chat edited on the phone shows every version, the
hidden ones too. To do: send `edit`, hide what `tau.versions` hides and the two entry kinds, mark an edited message,
and switch versions from hover `‹ 2/3 ›` and the message's context menu.

## A deploy that changes a tool costs every working chat its prompt cache twice

Seen on a server's restarts from October 21 to December 9, 2026 (80 restarts, Anthropic models, chats whose cache was
still warm):

- **A restart that changes no tool keeps the cache**: 59 of 59 first calls after one read it whole.
- **A restart that changes any tool** (adds one, or changes a description or parameters, the codemode tool's included)
  makes durable append one system message to every conversation that removes every tool and adds every tool again
  (`toolsRemoved` and `toolsAdded` each the whole list, with the codemode section). In 15 of 16 such cases:
  1. The first call after it reads only the tool definitions (8k to 14k tokens) and writes nothing past them
     (`cacheWrite` 0, or only that prefix): the whole conversation is billed as uncached input. Example: 615k tokens
     in, 13.7k read, 0 written, $2.47 on Opus.
  2. The next call writes the whole conversation again: 13.7k read, 615k written, $3.09.
  3. The call after that reads it again.

  The one exception: a second deploy 18 minutes after the first, with the same tool definitions.
- **A restart that changes a system prompt section but no tool** (agents-md, preamble, the codemode section alone):
  sometimes a hit, sometimes one miss that writes; never the double miss.

Why, as far as the numbers say:

- When that system message ends the request (the run resumes after the restart with no new user message), pi-ai's
  Anthropic provider puts the conversation's cache breakpoint on its last block, a `tool_addition`
  (`convertMessages` in `api/anthropic-messages.ts`, "Add cache_control to the last user or system message"). The API
  neither reads nor writes the cache there: only the earlier breakpoints (tools, system) hit, and nothing new is
  written. Requests after a system message that end in a user message write normally (a deploy's first message from
  the user wrote 30k to 53k).
- The next request, its breakpoint on a tool result after the system message, does not reach the prefix cached before
  the restart either, so it writes everything again. Not understood yet: whether `tool_addition` and `tool_removal`
  blocks change the cache key for all that follows, or the API's lookback (about 20 blocks before a breakpoint) misses
  the old entry. Looking at the request bodies would settle it.

To do, both upstream in pi:

1. **pi-ai**: when the last message is a system message, put the conversation's breakpoint on the last user message
   (tool result or text) before it, so the first call after a deploy reads the cached conversation up to there and
   writes there, paying full price only for the short system message. Mind Anthropic's limit of four breakpoints: with
   an OAuth token the system prompt has two and the tools one.
2. **durable**: on a tool change, remove and add only the tools that changed, not all of them, so the system message
   is small and touches as little as possible.

Then check with a deploy that changes one tool description: the first call after it should read nearly the whole
conversation, and the second should not write it again.

## Compress requests to Anthropic

Every turn sends the whole conversation again; Anthropic's API takes it gzipped (`Content-Encoding: gzip`, gzip only:
zstd, br and deflate are refused), and text compresses to a seventh or so (images, already compressed, hardly: about
three quarters, which is the base64 coming back). Claude Code does it since 2.1.300 for bodies over 512 KB, reusing the
compressed blocks of the unchanged prefix each turn (`CLAUDE_CODE_GZIP_REQUEST_BODIES`). It belongs in pi-ai's Anthropic
provider (its SDK takes a `fetch`), as a PR upstream: none is open (October 2026). The Codex provider already sends only
what is new over its WebSocket (`previous_response_id`), and zstd over SSE.

## An offline edit's fork may be missing from the list

Seen once: after editing a message while offline and restarting the app, the fork the edit made did not show in the
chat list. Not looked into yet. Start with how `ServerStore.editResolved` and the outbox's pending create live through a
restart.

## Sharing files from the share extension, on the phone

The share extension uploads files (`ShareSender.send(... files:)`; `Info.plist` takes files and movies). The UI tests
cover the app's files; sharing a PDF or a video from another app has not been tried on the device.

## Widgets and share extension profiles

The provisioning profiles of the widgets and share extensions (`$(TAU_BUNDLE_ID).widgets`, `.share`) expire on
October 29, 2026. To check they are the current ones, and make new ones before then.

## Archived Chats goes blank

Unarchiving the last archived chat leaves the Archived Chats page blank, instead of closing it or showing it empty as
Telegram does.

## Blurry thumbnails

Photo thumbnails in chats look blurry: check the size they are fetched and decoded at against the pixels they show
in.

## Tests not run lately

Shard 1's last run left 25 tests unrun; `testEditQueued` and `testMoveToSteer` are to run again too.

## Seal the Live Activity's pushes

An answer's push is sealed for the phone (docs/notifications.md "Sealed"), but a Live Activity's are not: ActivityKit
decodes their content state itself, with no notification service extension in between, so the chats' titles and steps
go to the push relay, and Apple, in the clear. This covers the Lock Screen, the Dynamic Island and the watch, which all
show the same content state.

The widget extension draws the activity from that state, so the server can put ciphertext in it (as a string field
`sealed` beside a placeholder `chats`) and the extension open it while drawing, with the key from the shared keychain
(`ShareGroup.existingPushKey`). For that, TauWidgets needs the keychain group (an entitlements file, new profiles). The
`alert` of an update or a push-to-start is shown by the system and cannot be sealed: a fixed text instead ("tau",
"Answered"). To check: drawing on the Lock Screen while locked (the key is AfterFirstUnlock), and on the watch, which
the phone draws for.

## Maybe

- A second server for someone else, from the template unit `tau-server@.service`.
- Checking production pushes (TestFlight builds use the production APNs environment).

## Later

- Aqua dictation: more robust.
- Opening a chat: part C (A and B are done).
- Emoji showing as boxes on a Linux server.
- Keep Cache: turning itself off.
- Folders.
- Titles from a small model: `Titler` (src/titles.ts) names a chat with the chat's own model, Opus as well.
- Dynamic Type for tool cards.
- Streaming text that may overlap: seen, not confirmed.
