# A sense of time

Status: the model reads time (below, "What the model reads"): built. Commands that outlive their call (the end):
being built.

Agents waste wall-clock time in a way a person wouldn't. They run a command that blocks the run for half an hour. They
give it a timeout that has nothing to do with how long it should take ("1800"). They `sleep` for minutes and only then
look, often at a job that failed or finished long before. A person who sees a command run ten minutes with no output
wants to know what is going on. The model doesn't seem to feel the time pass at all. Reminding it works for a while,
then it does the same again. This doc measures the behavior in past transcripts and proposes fixing it in the harness.

## The data

**Corpus.** About 1,700 past coding-agent sessions from several harnesses, about 139,000 shell calls. The `recall`
index holds them (zstd-compressed text in SQLite). How long a call ran is the result message's timestamp minus the
call message's. A session's model family is the model it last used.

To compare models fairly, the numbers below come from one harness, where both families had the same tools and system
prompt: 86,664 bash calls by Claude models and 13,727 by GPT models. The scripts are regex heuristics over command
text and output, so treat the numbers as rough.

### 1. Waiting blindly is Claude's habit

| | Claude | GPT |
|---|---|---|
| Calls with `sleep` ≥ 60 s | 3.84% | 0.15% (about 25× fewer) |
| Calls with any `sleep` | 7.33% | 2.35% |
| Calls that ran ≥ 10 min | 767 (0.89%) | 124 (0.90%) |
| ...of which the model's own wait (`sleep`, `until`, `wait`, `tail -f`) | **532 (69%)** | 1 |
| Calls that ran ≥ 30 min | 148 (0.17%) | 6 (0.04%) |

Both families run long commands about equally often. When GPT's calls run long, the work is real: a sweep over
seeds, a large copy. When Claude's run long, most of the time is spent waiting on purpose.

No Claude model has grown out of it; the latest in the table sleeps the most. By model, in the same harness
(seconds of `sleep` written in the commands, a loop's counted once):

| Model | Calls | `sleep` ≥ 60 s | Seconds of `sleep` per call | Calls with a timeout |
|---|---|---|---|---|
| claude-opus-4-6 | 35,339 | 1.14% | 23.5 | 27% |
| claude-opus-5 | 18,446 | 3.11% | 10.1 | 39% |
| claude-opus-4-8 | 13,665 | 9.21% | 21.1 | 43% |
| claude-fable-5 | 11,712 | 6.25% | 17.0 | 52% |
| claude-opus-5-5 | 3,336 | 8.60% | **137.6** | 100% |
| gpt-5.6-sol | 6,472 | 0.11% | 0.6 | 89% |
| gpt-5.3-codex | 2,521 | 0.00% | 0.1 | 30% |
| gpt-5.5 | 2,489 | 0.52% | 1.0 | 94% |

### 2. The sleeps follow a pattern

- The most common long sleeps are 280, 300, 240 and 270 seconds. They sit just under five minutes, the prompt cache's
  lifetime, and under the tool's timeout.
- Some chain sleeps to get around a cap: `sleep 1790; sleep 1790; sleep 1790; …` six times, three hours in one call.

### 3. It often wakes to a job long over

There were 2,726 blind sleeps of two minutes or more (a plain `sleep N`, not inside an `until` or `while` that checks
something). When they woke, the output showed the job had **failed in 13%** of them and **finished in 21%**. When it
ended can't be read back, but the cases are telling:

- `sleep 900 && grep …` over a hyperparameter sweep. Every configuration had failed with an argument error that is
  raised in the first second.
- `sleep 1750`, then a script to read the results, which crashed on a `KeyError`. Half an hour, then a bug that a
  ten-second check would have shown.

### 4. Timeouts are decoration, for both families

| | Claude | GPT |
|---|---|---|
| Calls with any timeout (the parameter or `timeout N`) | 39% | 72% |
| Timeouts of 15 min or more: share of it used, median | 1.4% | 2.2% |
| ...using less than a tenth of it | 77% | 82% |

A timeout isn't set from how long the command should take. It is a number that is "big enough". This is the one
habit both families share. Claude also sets a timeout less often.

### 5. Reminders fade

After the user complained about sleeping in a session, the next sleep of 30 s or more in that session came after 17,
20, 56 and 147 tool calls: between 20 minutes and 14 hours later. One complaint said so itself: "don't you
remember".

### 6. A better path works where reminders don't

From May to September, 5 to 8% of Claude's calls slept 60 s or more. In October the agent instructions gained a
small job runner (below), and the share fell to 0.74%. The runner was used in 11.7% of calls. Short sleeps stayed at
about 12%.

| Month | Calls (Claude) | Any `sleep` | `sleep` ≥ 60 s | Job runner |
|---|---|---|---|---|
| 2026-06 | 7,739 | 12.2% | 7.8% | 0 |
| 2026-07 | 25,438 | 11.5% | 7.0% | 0 |
| 2026-09 | 7,252 | 11.2% | 5.1% | 0 |
| 2026-10 | 19,372 | 12.4% | **0.7%** | 11.7% |

Codex's own exec tool returns after a yield time with a session ID and the command keeps running; the model reads more
with a second call. GPT there almost never sleeps. But GPT rarely sleeps in the shared harness too, so the tool alone
doesn't explain it.

### Limits

- The model is the session's last one.
- Claude models got more of the long training and benchmark work.
- "Failed" and "finished" are read from the output by regex.
- tau's own chats aren't in the corpus.

## Reading of it

The models know what they should do. Told, they do it for a while, then stop. The problem isn't knowledge. Inside a
run the model doesn't experience time passing, and blocking costs it nothing it can see. A rule in the prompt is far
away when the moment comes. A tool's behavior, or an error from the tool, arrives exactly then. So the fix belongs in
the harness, not in the instructions. The path that wastes time should be the awkward one, and the right path the
default.

## What was tried before

- **A job runner** in the agent instructions (`bgjob`): start a command in the background, wait on it with a bounded
  `wait`, read its log. It is level-triggered: the job's state is a file and a lock its supervisor holds for its
  lifetime, so a wait never misses an ending and can be repeated. It cut long sleeps by about ten times (6. above). It
  is still a second tool the model must choose to use, its commands are verbose, and it lives outside the harness, so
  the app can't show the jobs.
- **Time stamps** on tool results in another harness, `[ended 14:32:05, took 12s]`, and on user messages, behind an
  option. Never tried with a real model.
- **A short default foreground timeout** (2 min), as a penalty for guessing wrong: it kills work, and the model then
  retries with a bigger number.

## What the model reads

Facts at the moment they matter, in the request, where a rule in the prompt is far away. src/time.ts writes them into
each request as it is sent (durable's `beforeRequest`), from what the messages already hold; nothing is stored, and the
transcript, the clients and the history tools are as before.

```
<time>Sat 2026-11-28 17:45 GMT+8, 3h 5m after the previous message</time>
...
<harness>
[info] Took 9m 12s, CPU 21s.
</harness>
```

- **When a user message arrived**: its `timestamp`, when it entered the conversation, in the server's time zone
  (the machine's until one is chosen: on iOS, Settings > a server > Time Zone, a list of every zone with search; on
  the web, Servers, a select per server), with the weekday and year: the model does not know the date
  otherwise. Ten minutes or more after the user's previous message, also how long after: how long the user waited, a
  build started then has long ended. A subagent's report gets the time, but the gap is from the user's own message; a
  compaction's summary gets neither.
- **How long a tool call took**, from a second on: durable's `durationMs`, the call's whole span, a restart's downtime
  included. In the result's `<harness>` block, with durable's diagnostics.
- **A command's CPU time**: what its processes used, beside how long it took, so a command that only waited shows
  as one. tau runs commands through its own shell (src/commands.ts), which runs the real one as its child and, once
  it exits, writes `times` for it to a file the call names; the bash tool's `afterTool` keeps it in the result's
  `details` (`cpuMs`). The child and every process it waited for in turn are counted, whatever the command does
  (`exec`, traps of its own); what it leaves running in the background is not. A command killed with its process
  group (a timeout, Stop, a restart) has no CPU time. The files live in the runtime directory, removed when read and
  when the server starts.
- **The prompt**: a short section of the preamble (src/host.ts) says what the two are, and no more: how to weigh
  time (what is worth making faster, what wall time far above CPU time means) belongs to the agent's own instructions,
  which hold in any harness.

The same messages always read the same, and a message reads the same whatever follows it, so the prompt cache holds.
tau's compaction follow-up (src/compaction.ts) sends the conversation's request again and adds the same times, or it
would not start with what the last step sent. When the times came in, every conversation missed the cache once, its
older messages given times too; so does every change of the time zone.

## Commands that outlive their call

Status: being built. It replaces an earlier proposal (bash yields to a `job` tool with `wait`, `output`, `kill` and
`list`): the same start, without a second tool or a state the model has to keep.

### The idea

A command and the call that started it are two things. Today they live and die together: the call waits as long as the
command runs, however wrong it is, and the agent can only wait blindly, put the command out of tau's reach (`bgjob`,
`&`, `nohup`) to wait some other way, or guess a timeout. So:

- **A call waits for its command 30 seconds at most.** A command that ends within them returns as it does now; nine in
  ten do.
- **One still running is left running**, still tau's, and the call returns what it has: `Still running after 30s
  (pid 4182)`, the output so far, where the rest goes, and how to stop it (`kill -- -4182`).
- **Its result comes later, by itself**: when it ends, a report reaches the conversation, and wakes the agent when it
  is idle. The agent does not keep track of anything. It can go on working, or end its turn.

No `timeout` parameter (a number nobody sets from how long the command should take, section 4), no `sleep` worth
writing (a `sleep 300` is now a five-minute alarm that blocks nothing), no polling.

**While it runs**, the apps' card is updated at 1, 2 and 4 minutes, and from 8 minutes on (8, 16, 32 and so on) each
look is a report to the agent too: how long it has run, how long since its last output, its last lines. A command
running that long is unusual (of 6,725 bash calls of 30 s or more on chorus, 88% ended within 8 minutes and 97% within
16), and worth a look, as a person would take one; one that never ends keeps being reported, more and more rarely,
until someone stops it. A first version reported at 1, 2, 4 and 8 minutes, which woke the agent 1.35 times a command
on average, mostly to say that nothing had happened; from 8 minutes, 0.15 times.

### What a command is

Each command has a directory of its own, beside the database, numbered in its conversation from 1
(`tau.commands/<conversation>/<n>/`): command 7 of chat 18536 is `~/.local/share/tau/tau.commands/18536/7/` on a server
with its data in the default place. The number is the next after the highest there, claimed by making its directory,
which is made once, so two commands never share one; nothing else keeps a count.

- `command`: what it runs.
- `output`: what it writes, stdout and stderr, written by the command itself. The server holds no pipe of it, so a
  command does not depend on the server to write, and one that leaves a process behind does not hold the call open.
- `pid`: the command shell's pid, which leads the command's process group, written as it starts.
- `status`: its exit status and CPU time, written by the command shell when the command exits (tau's command shell,
  src/commands.ts, already waits for it to write `times`).

How a command ended is read from these files, by whatever process is running then: `status` says it exited, and how;
no `status` and no process group left says it was killed before its shell could write one (a SIGKILL of the group,
the machine or the server's unit going down). The same reading serves while the call waits, after it returned, and
after a restart. Nothing else is kept in memory.

The agent reads them too: every command has its conversation's directory in `$TAU_COMMANDS`. What still runs, with
plain shell and no tool of tau's:

```bash
for d in "$TAU_COMMANDS"/*/; do
  [ -e "$d/status" ] && continue                      # ended
  kill -0 -"$(cat "$d/pid")" 2>/dev/null || continue   # no status, no process: killed
  echo "$(basename "$d") $(cat "$d/pid") $(cat "$d/command")"
done
```

It lists itself too, a command running as it looks. Reports say `command 7` and the path of its output, and give its
pid for `kill -- -<pid>`.

**A chat keeps its newest five commands**, as a terminal keeps its scrollback: when a command starts, older ones go,
except one still running or still to be reported. On chorus, of 149 bash outputs cut short over all of its history
(a whole one kept in a file), the agent read 4 later, each at once: within one command of it, under 6 seconds. It
reruns a command with a `grep` sooner than it looks back. No age, no sweep, no hook: the only time one goes is when a
newer one comes, in the conversation it belongs to. The newest is always kept, so the next number is the highest's plus
one, and none is given twice. A path in an older result or report then names nothing, which is so.

### The watcher

A call that leaves its command running creates, before it returns, a durable task for it: background and owned by the
conversation, so the conversation's Stop and idle waits leave it alone, as they leave a subagent. It sleeps until the
command's `ended` signal or the next report's time, reports, and sleeps again, until the end. A command that ends within
its call has none: the call's result is its report.

The `ended` signal comes from the server, which looks at the files of the commands being watched once a second. After
a restart it starts doing so at once, so a command that died with the server, or ended while it was down, is reported
then.

### Reports

A report is a fact about a command, not a message from the user. It is placed as an entry of its own kind
(`tau.command`, durable's input `entry`), with what the model reads as text:

```
<command id="7" pid="4182" state="running" ran="8m" silent="6m">
ios/scripts/build.sh
…the last lines…
Full output: <path>
</command>
```

and, at the end, `state="exited" code="0"`, or `state="killed" signal="SIGTERM"`, or `state="lost"` with what is
known (`the tau server restarted at 14:12 while it ran`). It goes as a steer (`whenBusy: "steer"`): read at the agent's
next step while it works, starting a turn when it is idle. Stop keeps it (`onAbort: "keep"`): the command does not
report twice.

**Subagents' reports and channels' messages** go the same way: as entries of their own kinds (`tau.subagent-report`,
`tau.channel`, which channels already use), so the apps know them by kind rather than by parsing text, and **the
queue over the input field shows only the user's own messages**. Before, a subagent's report waited there among them,
and closing it withdrew the answer for good.

### Stop

Stop stops what the agent is doing: the generation, and a command its call still waits for (killed, as now). A command
whose call has returned runs on, as a subagent runs on when its leader is stopped. To stop it, the agent is asked,
and kills it (`kill -- -<pid>`); its report says so.

### Restarts

Nothing is run again. A command killed by the restart is reported as such once the server is back; one that survived
it (in its own scope, docs/command-isolation.md) is watched as before. Whether commands should survive restarts is a
separate question: it changes how often a command ends at one, not what is reported.

### The apps

What the user sees has to say what happens when it happens; a first version left them guessing (an agent woken by
nothing visible, a card ticking on after its command had ended, no τ while the model worked):

- **The card is the command's**, the bash call's. Until the call returns it spins, as any call. Once the call has left
  it running it has no spinner, which says a call is at work, and its time reads `background 45s`, from the moment the
  call's result is in.
- **It changes when the command does.** The watcher writes the command's state at each report and at its end as a
  display entry (`tau.command-state`, data and no model message), which durable appends at once, even mid-run. The
  card takes its last lines and, at the end, how it ended and how long it ran, at once; the report for the model waits
  for the agent's next step.
- **A report the agent read is a line**, a service pill where it was placed (where it woke the agent when idle): what
  came first, then the command, `Finished in 1m 00s: sleep 60`, `Still running, 2m 00s: make test`. So an answer
  always follows something.
- **The waiting τ** is not held off by a command in the background, as it is by a call at work: whenever the model is
  asked, it shows.
- **A report due waits 5 seconds more** while the command runs: a command that ends then is reported once, ended (a
  `sleep 60` was reported running at a minute, then ended, a second later).
- The chat is busy only while the agent works: commands running on their own show on their cards, not in the title.

### As built

- `server/src/bash.ts`: the tool, the watcher (`tau.command-watch`), the look once a second, the reports.
  `server/src/reports.ts`: the report kinds, for search, history and the chat list. The command shell
  (`server/src/commands.ts`) writes `status`; it catches TERM, INT and HUP with a handler that does nothing, so a
  `kill -- -<pid>` reaches the command and the shell still writes how it ended.
- A watcher's sleeps each wait on a key of their own (`end-0`, `end-1`, ...): durable marks a key whose sleep a
  deadline ended expired, and a sleep on it is refused.
- A first version created the watcher as the command started, and had the watcher wait for the call and learn from
  it whether its result had the command's end (a signal, Stop's abort, a restart's): three cases for what one does
  not need. Created at the hand-off, only for a command that outlives its call, it has none of them, and a command that
  ends within its call costs no task. What is given up: a command a restart cuts off in its first 30 seconds is not
  reported, as before; the call's result says it was interrupted, and it dies with the server (its cgroup, or a scope
  bound to the server's unit).
- With `--command-scopes`, a command left running keeps its scope, which ends when its processes do; the OOM facts of
  a scope (src/scopes.ts) are said only for a command that ends within its call. Scopes are bound to the server's
  unit, so a restart stops them: such a command is reported lost.
- Tests: `server/test/bash.test.ts`, with a call waiting 0.3 s and reports from 0.6 s.
