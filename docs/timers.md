# Timers

Status: built: the server (`server/src/timers.ts`, `schedule.ts`, `timers-protocol.ts`) and the iOS app
(`ios/Tau/Settings/TimersController.swift`, the fire's card, the chat's menu). The web app draws a fire's card and the
tool's; Settings > Timers is the iOS app's.

A conversation can set a timer: once, or on a schedule. When it fires, a message goes into that conversation and
starts a run. Repetition is the main case: a morning brief, a daily watch, a weekly review, a check every two hours.
That is all a timer does. Later threads and cards (docs/later.md) can be built on top of it.

## What the model writes

```ts
timer({ action: "set", title, prompt, at? | after? | every? | daily? | monthly? | yearly? | repeat?, days?, time?, interval?, day?, month?, from?, until?, times? })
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
| `every: "2h"`, `from?` | On a grid from when it was set (or from `from`, a moment): 10:00, 12:00, 14:00, not from when the last run ended |
| `daily: "09:00"`, `days?: ["mon", …]` | Every day, or the days listed, at this wall-clock time |
| `monthly: 15`, `time: "09:00"` | That day of each month; `-1` is the last day; a month without the day is skipped |
| `yearly: "03-15"`, `time` | That date each year; Feb 29 fires in leap years only |
| `repeat: "daily" \| "weekly" \| "monthly" \| "yearly"`, `time` | The general form, which the three above are short for: with `interval` (every 2 weeks, every 3 months), `days` (weekly), `day` (monthly, yearly; `-1` the last), `month` (yearly) and `from` |
| `interval` | With any of the repeating forms: every so many days, weeks, months or years |
| `from: "2026-12-28"` | The date a repeating rule counts from (`2027-02`: its 1st; with a time, its time): every other week from that Monday. Without it days and weeks count from today, months and years from January, so every 3 months is the calendar's quarters |
| `until`, `times` | Optional end: a time, or a number of fires |

**RRULE's subset.** A repeating rule is kept as a subset of iCalendar's RRULE (RFC 5545):
`{ kind: "recur", freq, interval, time, start, days?, monthDay?, month? }`, which is FREQ, INTERVAL, BYDAY, BYMONTHDAY,
BYMONTH and DTSTART's date, at a wall-clock time. It is expanded from `start` as RFC 5545 does: weeks from the Monday
of `start`'s week (WKST=MO), months from its month, years from its year; a day a month lacks is skipped, not moved.
Every other week on Monday is `FREQ=WEEKLY;INTERVAL=2;BYDAY=MO`, each quarter's first day
`FREQ=MONTHLY;INTERVAL=3;BYMONTHDAY=1`, a birthday `FREQ=YEARLY;BYMONTH=3;BYMONTHDAY=15`. The model writes the fields
above, not RRULE's text; the server keeps the structure and says it in words. The first timers' `daily` and `monthly`
rules are read as the same structure from 1970 (`normalRule`). Not yet: RRULE's nth weekday of a month (`BYDAY=2TU`),
which is one more field.

The semantics follow Temporal's and jiff's where they meet a clock: a wall-clock time a DST gap skips moves on by the
gap, one a clock goes back over is the first (their `compatible` disambiguation). Where they add a month by clamping
(Jan 31 and a month is Feb 28), a rule follows RRULE and skips; `-1` is the last day.

There are no cron expressions. They can't say "every 90 minutes" or "every other week", models get the field order
wrong, and a rule like these reads in words: "Weekdays at 09:00", "Every 2 weeks on Fri at 18:00", "Every 3 months on
the 1st at 09:00 (Jan, Apr, Jul, Oct)", "Every year on Mar 15 at 08:00" (`describeRule`). The shortest interval is 5
minutes.
`at` also takes "09:00" for the next time the clock shows it; `until` takes a date for the end of that day.

The result echoes what the server understood, as a line:
`Set. Timer 3 "Morning brief": Weekdays at 09:00, next Tue 2026-12-22 09:00 GMT+8 (in 14h 0m).` A model that got the
date or the zone wrong sees it at once. A schedule that would never fire before its end is refused.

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

- **In the chat**: a card for each fire, drawn as a channel message the chat got (a quote): the timer's title in the
  accent, its schedule after it, `fire 12` on the right (`fire 12, late` when it was), and three lines of the prompt
  (all of it on a tap). A tap opens the timer's page. The answer follows as any answer does.
- **The chat list's preview**: `Timer: 早报` until the answer comes.
- **Push**: the fire itself doesn't notify. The answer does, as any top-level run's end does (docs/notifications.md),
  unless it is silent (below).
- **Settings > Timers** and the chat's menu (below).

## Managing

A server is one person's, so any chat sees and manages any timer, as any chat reads any other (docs/history.md,
"Access"). Asked in some chat "what reminders do I have?" or "stop the morning brief", the agent can answer and act.
IDs are server-wide numbers (`12`), so `cancel 12` means the same thing from every chat.

### For the model

- **`list`**: this chat's timers that can still fire. With `all: true`, every chat's, each with its chat (link and
  title). A line each, as the set's result, with its prompt cut to a line. `list` with an `id` gives one timer with
  its whole prompt and its last 10 fires (when, its number, quiet or dropped).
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

- **The list**: Active (by next fire), then Paused, then Ended (ended or cancelled, for 30 days). A row is the
  title, `Weekdays at 09:00, next tomorrow at 9:00`, and the chat's title under it. With several servers, a page
  each, as Settings > Memory has. Read again every 30 seconds while open, as fires move the next one on.
- **A timer's page**: Schedule, Next (or Paused, Ended), Ends (after so many fires, or a time), Fired (and how many
  skipped), and its Chat, which opens it; the prompt, read-only (to change it, the user asks the chat); Run Now and
  Pause or Resume; Cancel Timer, confirmed in Telegram's action sheet; and the recent fires, newest first, each opening
  the chat at it: `Fire 12`, `Fire 12, nothing to tell` (quiet, dimmed), `Skipped: the last fire was still running`,
  `not answered` in red.
- **Nothing is edited in the app**: the title, the prompt and the schedule are the chat's to change ("改成每周一").
- **The chat's ⋯ menu**: Timers, `2 timers`, when it has any that can fire (the Dialog's `timers`): that list for this
  chat.

### Protocol

- `timers.list { conversationId? }` → `{ timers: TimerOut[] }`: `{ id, conversationId, title, schedule, rule, state, nextAt?, until?, times?, fires, skipped, createdAt, lastAt?, endedAt? }`
- `timer.get { id }` → `{ timer: TimerOut & { prompt, recent: { n?, at, due, dropped?, missed?, quiet?, status?, entryId? }[] } }`,
  `recent` newest first, `status` the fire's submission's (`waiting`, `running`, `answered`, `unanswered`)
- `timer.run`, `timer.pause`, `timer.resume`, `timer.cancel { id }` → `{ timer: TimerOut }`: as the user; `busy` for a
  Run Now while the last fire waits, a pause of a paused timer, any change to an ended one; `not_found`.
- A Dialog: `timers?: number`, its timers that can still fire.

## Silence

Most watch fires find nothing. The run still ends in an answer, and an answer pushes. The model says "nothing to
tell" by a call, `timer({ action: "quiet" })`, not by what it writes: the answer stays an answer, and the signal is
structured, in the transcript, and can't be misspelled.

- **Notifying is the default.** A model that forgets to go quiet costs one push saying nothing changed. The other way
  round, a model that forgot to say "notify" would hide the one fire that mattered.
- **Only in a fire's run**, and only when every input of the run is a fire: when the user's message joined the run
  (a steer, a follow-up placed with it), the answer is theirs too and notifies. Elsewhere the call fails and says so.
- A quiet run doesn't push and doesn't count as unread. Its call's card says `Timer  Nothing to tell: no
  notification`, and the timer's page marks the fire.
- The tool's description says when to call it: "when there is nothing worth telling them, then answer briefly".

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
`{ nextId, timers: { [id]: { conversationId, title, prompt, rule, until?, times?, createdAt, by, taskId, rev, sleep, state, runNow?, nextAt?, fires, skipped, recent: Fire[], endedAt? } } }`,
with `by` the chat and tool call that set it, and `recent` the last 10 fires (when, due, submission, dropped, missed,
quiet). It is the source of truth for the rule and the prompt, and what `list`, the system prompt section and the
apps read. Each commit that changes a chat's timers also writes how many can still fire into its meta
(`MetaState.timers`), which its Dialog carries; ended ones go after 30 days, at the next write. A fork has no
timers: they name their conversation, and the fork is another (its meta is `fork: "initial"`).

**The task.** `tau.timer`, one per timer, created by the tool in its commit:
`tx.createTask(Timer, { id }, { ownership: { kind: "conversation" }, background: true })`. Because it is background,
the conversation's Stop and idle waits leave it alone (spec.md §5.4), as they leave the watcher and subagents. Being
the chat's, its `runtime.conversationId` is where the fire goes.

- **arm**: work out the next fire (`nextWithin`: the rule's next instant after `runtime.now()`, in the zone now, within
  `until` and `times`), write it into the document, and in the same commit sleep:
  `{ status: "sleeping", until: nextAt, signals: [Changed.key("s<sleep>")], checkpoint: { phase: "fire", due: nextAt } }`.
  A paused timer sleeps on the signal alone. No next fire: the timer ends.
- **fire**, woken with `wake.reason`:
  - `signal` without `runNow`: the timer was changed (update, pause, resume, cancel, a new time zone): arm again.
  - `time` / `expired`, or `runNow`: read the last fire's submission (`tx.submission`). If it is still queued or placed,
    the fire is dropped and counted. Otherwise admit the input
    (`{ type: "input", content, whenBusy: "followUp", onAbort: "keep", entry: { kind: "tau.timer", data }, requestId: "timer:<id>:<fire>" }`).
    The fires missed between `due` and now (`firesBetween`) are counted. Then, in the same commit, update the
    document and arm. The admission comes first in the commit, since durable requires it before any table write
    (spec.md §6). The request ID makes a phase rerun after a crash admit once.
- **abort** (the conversation's work aborted with its background): the timer is cancelled.

**Changing a timer without aborting it.** Before its `until`, a sleep is woken by a value under one of its signals
(spec.md §5.6). So no change aborts the task and starts a new one, cancel included: the tool or the protocol, in one
commit, signals the key the task sleeps on (before any table write, as `tx.signal` requires), then writes the change
and bumps `rev`; the task reads the document when it wakes and does what it says. Either order of the two commits
works:

- the task already sleeps on that key: the signal wakes it;
- the task is firing at that moment: its commit reads the change, and the key, past its deadline, is closed.

**A key per sleep.** A sleep whose `until` comes first marks its listed keys expired for good (§5.6), so the next
sleep can't use the same key: the task counts its sleeps (`sleep`) and sleeps on `s<sleep>`, which the document
names for whoever signals it. A change of time zone in Settings signals every active timer (`Timers.zoneChanged`).

**Restarts and downtime.** Sleeps survive any number of reopens. A server down across fires wakes once when it
starts. The next fire is worked out as after now, so the ones missed are counted in `skipped` and never fire. The one
that does fire says how `late` it is.

**The clock.** Every time comes from `runtime.now()`, the Harness clock, never `Date.now()` (bash's watcher uses
`Date.now()`; timers mustn't). `openHost({ now })` passes it to `Harness.open`, so tests move a clock instead of
waiting; after moving it, `harness.resume()` makes what is due runnable, as a host's alarm would.

**Wall-clock arithmetic** is `src/schedule.ts`'s own (`wallAt`, `instantOf`): dreaming's `instant()`
(`src/memory/dream.ts`) takes the later of a repeated hour, and a timer fires at the first, so it was not reused.

**Elsewhere in the server.**

- `src/time.ts`: `<tau:timer ` counts as a report, not the user, for the gap.
- `src/reports.ts`: the preview `Timer: <title>`.
- `extensions/subagents/subagent.server.ts`: subagents' agents remove the timers extension (`TimersSelection`).
- `src/dev-model.ts`: a fire is answered as its prompt, so a test's prompt can be a command (`!tool timer …`).
- **Quiet**: the tool reads the run's inputs (`LiveDoc.run.inputs`); when each is a fire of some timer, it marks the
  fires quiet and puts their submissions in the chat's `MetaState.quietInputs` (the last 20). A run's model calls are
  tasks of their own, so a mark by task would miss the answer; the inputs are what the answer settles. The notifier
  doesn't push an answer that a quiet input settled with (`answersQuietly`), and the Dialogs don't count it unread:
  a quiet input settling makes the chat be read again.

## Tests

1. **`server/test/schedule.test.ts`**: wall clock to instant across a DST gap and a repeated hour; `daily` with and
   without days and across DST; `every`'s grid and `firesBetween`; `monthly` on the 31st and `-1`; `until` and
   `times`; what the model writes (durations, moments, days, rules) and what is refused; RRULE's subset: every other
   week from a Monday and without `from`, every 3 days, the calendar's quarters and from a month, the last day of each
   quarter, every 6 months, the 31st every 3 months, yearly, Feb 29, every 2 years; `from` with a time, `every` from a
   moment, and the first timers' rules read as they were.
2. **`server/test/timers.test.ts`**, the dev model on a clock the test moves (6 s for the file):
   - a fire's text and its escaping;
   - once: not before its time, then into its chat, answered, ended, and the Dialog's count gone;
   - daily: three days, three fires, numbered, each with its next;
   - a fire waits for the answer going on, and one due while it waits is dropped, and the next says `skipped="1"`;
   - a server closed across fires, reopened on its database: one fire, `late="25m" skipped="2"`;
   - update, run now (the schedule stays), pause (no fires), resume, list, cancel; the model's and the user's;
   - quarterly, yearly and every other week as the tool says it set them, a monthly rule without a day refused, and
     an update to another yearly rule;
   - any chat lists and manages another's timer;
   - quiet: refused outside a fire; in one, its answer is the quiet one and not unread;
   - a subagent has no timer tool;
   - a change of time zone moves a daily timer to 09:00 by the new zone's clock;
   - on the real clock, `after: "2s"` fires about two seconds later.
3. **`server/test/push.test.ts`**: a quiet fire's answer isn't pushed; the next timer's is.

## Not in v1

Event triggers (a script that decides whether to wake, as Muse's hooks), Later threads and cards (docs/later.md),
timers set by subagents, editing a schedule in Settings, creating a timer from the app.
