# Timers

Status: design, not built.

A conversation can set a timer: once, or on a schedule. When it fires, a message goes into that conversation and
starts a run. Repetition is the main case: a morning brief, a daily watch, a weekly review, a check every two hours.
That is all a timer does. Later threads and cards (docs/later.md) can be built on top of it.

## What the model writes

```ts
timer({ action: "set", title, prompt, at? | after? | every? | daily? | monthly?, days?, until?, times? })
timer({ action: "update", id, title?, prompt?, <schedule fields>? })
timer({ action: "run", id })      // fire now; the schedule stays
timer({ action: "pause" | "resume" | "cancel", id })
timer({ action: "list", all? })   // this chat's; all: every chat's
timer({ action: "quiet" })        // in a fire's run only: this answer doesn't notify
```

Two texts, one for each reader:

- **`title`**: short, for the user. It is what the list, the chat's card and the chat list's preview show, such as
  `早报` or `Zuckerberg 婚姻观察`. Up to 60 characters.
- **`prompt`**: for the model when the timer fires. A note to its future self that must stand on its own: what to do,
  what is known so far (a baseline, a target price), what counts as worth saying, and when to stop. There is no
  separate "note". The why goes in the prompt, because two texts that say much the same thing drift apart.

Muse has the same pair (`title`, `body`). Unlike Muse's body, the prompt can be changed: `update` with a new prompt
when the baseline moves, such as a fourth child born. After that, the watch looks for news against what is now known.

### Schedules

| Field | Means |
|---|---|
| `at: "2026-12-22 09:00"` | Once, at this wall-clock time in the user's time zone (an offset in the string overrides it) |
| `after: "20m"` | Once, this long from now; stored as the instant it comes to |
| `every: "2h"` | On a grid from when it was set: 10:00, 12:00, 14:00, not from when the last run ended |
| `daily: "09:00"`, `days?: ["mon", …]` | Every day, or the days listed, at this wall-clock time |
| `monthly: 15`, `at: "09:00"` | That day of each month; `-1` is the last day; a month without the day is skipped |
| `until`, `times` | Optional end: a time, or a number of fires |

There are no cron expressions. They can't say "every 90 minutes" or "every other week", models get the field order
wrong, and a rule like these reads in the app as "每个工作日 09:00". The shortest interval is 5 minutes.

The result echoes what the server understood:
`{ id: 3, schedule: "每个工作日 09:00 (Asia/Shanghai)", next: "Tue 2026-12-22 09:00, in 14h" }`. A model that got the
date or the zone wrong sees it at once.

### Time zone

Wall-clock rules (`at`, `daily`, `monthly`) use the server's time zone from Settings, the one the model's `<time>`
already uses (`host.timeZone`, `src/time.ts`). It is read each time the next fire is worked out, so a change of zone
(the user travelling) moves every wall-clock timer, as Muse's `@user.current` does. `after` and `every` are instants
and don't move. A wall-clock time that doesn't exist (a DST gap) moves forward, and one that happens twice fires the
first time.

### No jitter, no window

Claude Code's jitter and Muse's `timing: "window"` spread many users' tasks so they don't all hit the API on the same
minute. A tau server is one person's, with a handful of timers, so a timer fires when it says.

## What the model reads when one fires

An entry of its own kind, `tau.timer`, read by the model as a user message (docs/time-sense.md, "Reports"), as a
channel message is:

```
<tau:timer id="3" title="早报" schedule="每个工作日 09:00" fire="12" next="Wed 09:00">
Brief me on … Baseline: … Say nothing if …
</tau:timer>
```

- `<time>` in front of it is when it fired, as for every user message. A timer is not the user, so the gap is counted
  from the user's own previous message, as for reports.
- `late="2h 32m"` when it fired late (the server was down at the time).
- `skipped="2"` when fires were missed (downtime) or dropped because the previous one was still waiting or running
  (below).
- `last="true"` on the last fire of a timer that ends (`until`, `times`, or a one-shot); otherwise `next`.
- The prompt is escaped as channel text is (`escapeText` in `src/channels.ts`), so a prompt can't close the tag.

The prompt is repeated in every fire. That way it survives compaction, and an `update` takes effect from the next
fire. It costs a few hundred tokens a fire.

## What the user sees

- **In the chat**: a card for each fire, drawn like a report: `⏰ 早报 · 第 12 次`, with the prompt folded under it.
  The answer follows as any answer does.
- **The chat list's preview**: `⏰ 早报` until the answer comes.
- **Push**: the fire itself doesn't notify. The answer does, as any top-level run's end does (docs/notifications.md),
  unless it is silent (below).
- **Settings > Timers** and the chat's menu (below).

## Managing

A server is one person's, so any chat sees and manages any timer, as any chat reads any other (docs/history.md,
"Access"). Asked in some chat "what reminders do I have?" or "stop the morning brief", the agent can answer and act.
IDs are server-wide numbers (`12`), so `cancel 12` means the same thing from every chat.

### For the model

- **`list`**: this chat's timers. With `all: true`, every chat's, each with its chat (link and title). A timer is
  listed as:
  `{ id, title, chat, schedule: "每个工作日 09:00", next: "Tue 09:00, in 14h", state: "active" | "paused" | "ended", fires, skipped, last?: <the last fire's entry link>, prompt }`,
  with the prompt cut to a line. `list` with an `id` gives one timer with its whole prompt and its last 10 fires
  (time, entry link, quiet or not).
- **It knows without asking**: the chat's system prompt has a short section naming its active timers (id, title,
  schedule), which durable updates with a delta when they change, as skills' section is (docs/skills.md). That keeps
  the model from setting the same one twice, and from forgetting it has one. A fire's run already knows its timer
  from the tag.
- **pause / resume**: a paused timer keeps its rule and prompt and doesn't fire. Resumed, it fires next at the rule's
  next time after now. The ones missed while paused are not counted as skipped.
- The tool's result names the timer as the list does, so after any call the model sees what is now in effect.

### For the user: Settings > Timers

As Settings > Memory is the place for what the agent remembers, Settings > Timers is the place for what it will do
on its own.

- **The list**: Active, then Paused, then Ended (the last 30 days). A row is the title, the schedule and next fire
  (`每个工作日 09:00 · 明天 09:00`), and the chat's title under it. A timer whose last fire went unanswered or failed
  says so in the destructive color.
- **A timer's page**:
  - its title and prompt, both editable, so the user can correct the baseline or the tone without asking the agent;
  - its schedule, in words;
  - its next fire, with the fires so far (each opening the chat at that fire; quiet ones dimmed, skipped ones counted);
  - Open Chat, Run Now, Pause or Resume, and Cancel (destructive, confirmed).
- **Editing the schedule** is the agent's in v1 ("改成每周一"). A form for rules can come later, once it is clear
  which rules people use.
- **Changes the user makes** reach the timer as the tool's do (the same signal), and the fire's tag carries the new
  prompt. The model isn't told separately: the next fire reads what is now there.
- **The chat's ⋯ menu**: Timers (N) when it has any, the same list for this chat. A fire's card opens its timer's
  page. The chat list marks a chat with an active timer by a small clock beside its time.

### Protocol

- `timers.list { conversationId? }` → `{ timers: Timer[] }`
- `timer.get { id }` → `Timer & { prompt, fires: Fire[] }`
- `timer.update { id, title?, prompt?, paused? }`, `timer.run { id }`, `timer.cancel { id }`: as the user.
- A push when any timer changes (`timers` with its version), so Settings and the menu stay live as the chat list does.
- A Dialog: `timers?: number`, its active timers, for the menu and the clock mark.

## Silence

Most watch fires find nothing. The run still ends in an answer, and an answer pushes. The model says "nothing to
tell" by a call, `timer({ action: "quiet" })`, not by what it writes: the answer stays an answer, and the signal is
structured, in the transcript, and can't be misspelled.

- **Notifying is the default.** A model that forgets to go quiet costs one push saying nothing changed. The other way
  round, a model that forgot to say "notify" would hide the one fire that mattered.
- **Only in a fire's run**, and only when every input of the run is a fire: when the user's message joined the run
  (a steer, a follow-up placed with it), the answer is theirs too and notifies. Elsewhere the call fails and says so.
- A quiet run doesn't push and doesn't count as unread. The app folds it into the fire's card
  (`⏰ 早报 · 没有新消息`).
- The fire's text says how: `Nothing worth telling the user: call timer({ action: "quiet" }) and answer briefly.`

OpenClaw's heartbeat does it in the text: an answer of `HEARTBEAT_OK` is dropped, which needs the token stripped at
either end of a reply. tau takes the call instead.

## Firing into a conversation

A fire is an input to the conversation that set the timer: `whenBusy: "followUp"`, `onAbort: "keep"`.

- **Busy**: it waits for the current run's answer and then starts its own. A timer is a new task, not a correction to
  the current one, so it doesn't steer.
- **Stop** doesn't withdraw a queued fire, because Stop is about what the agent is doing now. Stop does end a fire's
  run that has started.
- **Overlap**: when a fire comes due while the previous fire is still queued or running, it is skipped and counted
  (`skipped`). Fires never pile up.
- A recurring thing usually gets **a chat of its own** ("早报"), so its runs don't crowd a working chat. Compaction
  takes care of a chat that grows by a run a day.
- **Subagents** don't get the tool in v1. A timer of theirs would fire into a conversation the user doesn't see, and
  its answer would come back to the leader as a report. A subagent that wants one says so in its report, and its
  leader sets it.
- **Forks** don't copy timers. They stay with the original.

## Implementation in durable

Everything a timer needs, durable already has. The template is bash's command watcher (`src/bash.ts`,
`watcherTask`): a background task owned by its conversation that sleeps until a time or a signal, admits a report,
and sleeps again.

**The document.** `tau.timers`, session-scoped, as the channels' index is (`src/channels.ts`), since IDs are
server-wide and Settings lists every chat's:
`{ nextId, timers: { [id]: { conversationId, title, prompt, rule, createdAt, by, taskId, rev, state, nextAt, fires, skipped, recent: Fire[] } } }`,
with `by` the chat and tool call that set it, or the user, and `recent` the last 10 fires (time, submission, quiet).
It is the source of truth for the rule and the prompt, and what `list`, the Dialog, the system prompt section and the
apps read. A fork has no timers: they name their conversation, and the fork is another.

**The task.** `tau.timer`, one per timer, created by the tool in its commit:
`tx.createTask(Timer, { id }, { ownership: { kind: "conversation" }, background: true })`. Because it is background,
the conversation's Stop and idle waits leave it alone (spec.md §5.4), as they leave the watcher and subagents.

- **arm**: read the document, work out `nextAt` (the rule's next instant after `runtime.now()`, in the zone now), write
  it into the document, and in the same commit sleep:
  `{ status: "sleeping", until: nextAt, signals: [Changed.key(String(rev))], checkpoint: { phase: "fire", due: nextAt } }`.
- **fire**, woken with `wake.reason`:
  - `signal`: the timer was changed (update, run now, a new time zone). Go back to arm, or fire at once for run now.
  - `time` / `expired`: read the previous fire's submission (`tx.submission(last)`). If it is still queued or placed,
    count a skip. Otherwise admit the input
    (`{ type: "input", content, whenBusy: "followUp", onAbort: "keep", entry: { kind: "tau.timer", data }, requestId: "timer:<task>:<fire>" }`).
    Then, in the same commit, update the document and sleep until the next fire, or end the task when there is none.
    The admission comes first in the commit, since durable requires it before any table write (spec.md §6). The request
    ID makes a phase rerun after a crash admit once.
- **abort** (cancel, or the conversation gone): mark the timer cancelled in the document and end.

**Changing a timer without aborting it.** Before its `until`, a sleep is woken by a value under one of its signals
(spec.md §5.6). So update and run now don't abort the task and start a new one. The tool, in one commit, signals the
key the task sleeps on (`Changed.key(String(rev))`, before any write, as `tx.signal` requires), then bumps `rev` and
writes the change. Either order of the two commits works:

- the task already sleeps on `rev`: the signal wakes it;
- the task is firing at that moment: it reads the new `rev` and sleeps on that, and the old key's value is never used.

Each key is used for one wait, as §5.7 requires. Cancel is `abortTask`. A change of time zone in Settings signals
every timer (`scanTasks({ kind: "tau.timer" })`, as bash scans its watchers).

**Restarts and downtime.** Sleeps survive any number of reopens. A server down across fires wakes once when it
starts. The next fire is worked out as after now, so the ones missed are counted in `skipped` and never fire. The one
that does fire says how `late` it is.

**The clock.** Every time comes from `runtime.now()`, the Harness clock, never `Date.now()` (bash's watcher uses
`Date.now()`; timers mustn't). `openHost` gains `now` and `setTimer` options and passes them to `Harness.open`
(`HarnessOptions.now`, `setTimer`), so tests run on a fake clock.

**Wall-clock arithmetic** is already written once: dreaming's 5:12 (`src/memory/dream.ts`, `instant()` and
`parts()`) turns a wall-clock time in a zone into an instant, DST included. Those functions move to `src/time.ts`
and `nextFire()` builds on them. Dreaming could become a timer of the server's later. It runs on an in-memory
`setTimeout` today and catches up at start.

**Elsewhere in the server.**

- `src/time.ts`: `<tau:timer ` counts as a report, not the user, for the gap.
- `src/reports.ts`: the preview `⏰ <title>`.
- **Quiet**: the tool reads the run's inputs (`LiveDoc.run.inputs`) and their submissions; when each is a fire (request
  ID `timer:…`), it marks the run quiet in the document (`quiet: { [run task ID]: timer ID }`). `src/notifier.ts`
  doesn't push a quiet run's end, and `dialogs.ts` doesn't count it unread.

## Tests

1. **`nextFire(rule, after, zone)`**, a pure function, table-tested: every grid that skips missed fires; `daily` with
   and without days; `monthly` on the 31st across February, and `-1`; `at` with and without an offset; DST gap and
   overlap in America/New_York; a change of zone; `until` and `times`.
2. **The task, on a fake clock** (`server/test/timers.test.ts`, the dev model, `openHost({ now, setTimer })`), moving
   the clock instead of waiting, so the file runs in a second or two:
   - one-shot fires once and ends;
   - daily fires each day, with `fire` counting;
   - a fire while the conversation works waits for its answer;
   - a fire due while the previous is queued is skipped and counted;
   - a server closed across three fires and reopened on the same storage fires once, `late`, `skipped="2"`;
   - a phase rerun after a crash admits once (the request ID);
   - update moves the next fire without a new task; run now fires and keeps the schedule;
   - cancel while sleeping;
   - Stop keeps a queued fire;
   - `quiet` in a fire's run doesn't push or count unread; in a run the user's message joined, or outside a fire,
     it fails and the answer notifies;
   - a change of zone moves `daily` and not `every`.
3. **One real-clock test**: `after: "2s"` on the real clock, so the fake clock and the real one can't drift apart.
4. **The apps**: the dev model's `!tool timer action=set …` drives the cards, Settings > Timers and the chat menu in UI tests.

## Not in v1

Event triggers (a script that decides whether to wake, as Muse's hooks), Later threads and cards (docs/later.md),
timers set by subagents, editing a schedule in Settings, creating a timer from the app.
