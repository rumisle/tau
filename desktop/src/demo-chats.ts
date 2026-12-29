// What the demo app opens with: sessions, written chats, and scripts its agents play.

import { LEVELS, type Level, type Model } from "./models";
import type { Tab, ViewInfo, ViewKind, Workspace } from "./state";
import { clock, type Step, type Transcript } from "./transcript";
import * as T from "./tree";
import type { Tree } from "./tree";

export function sessions(): Workspace {
  const views: Record<string, ViewInfo> = {};
  const add = (id: string, title: string, kind: ViewKind = "chat") => (views[id] = { id, kind, title });
  add("v1", "main agent");
  add("v2", "research", "subagent");
  add("v3", "tests", "subagent");
  add("v4", "faster builds");
  add("v5", "notes");
  add("v6", "release notes");
  add("v7", "server log");
  const tab = (id: string, tree: Tree, views: Record<string, string>): Tab => ({
    id,
    tree,
    focus: T.panes(tree)[0],
    zoom: null,
    views,
  });
  return {
    sessions: [
      {
        id: "s1",
        name: "tau",
        host: "This Mac",
        active: "t1",
        tabs: [tab("t1", T.pane("p1"), { p1: "v1" }), tab("t2", T.pane("p2"), { p2: "v5" })],
      },
      { id: "s2", name: "release", host: "This Mac", active: "t3", tabs: [tab("t3", T.pane("p3"), { p3: "v6" })] },
      { id: "s3", name: "server", host: "Remote", active: "t4", tabs: [tab("t4", T.pane("p4"), { p4: "v7" })] },
    ],
    windows: [{ id: "main", session: "s1", tab: "t1" }],
    views,
    next: 10,
  };
}

const SEARCH_ANSWER = `## Why the search is slow

Each search reads **every note** and looks through its text. With 12,000 notes that is 1.8 s, nearly all of it spent reading.

SQLite can keep an index of the words, and answer from that:

\`\`\`sql
CREATE VIRTUAL TABLE notes_index USING fts5(title, body, content='notes');
SELECT rowid FROM notes_index WHERE notes_index MATCH 'plan*' ORDER BY rank LIMIT 50;
\`\`\`

| | Now | Indexed |
|:--|--:|--:|
| First result | 1,800 ms | 9 ms |
| All results | 1,840 ms | 14 ms |
| Size on disk | 0 MB | 31 MB |
| Building it | | 2.1 s |

Next I would build the index in the background on the first start, and keep it current with triggers.`;

export const SUMMARY = `**Goal**: search in the notes app answers while one types.

**Done**: the slow part is found, and an index with FTS5 tried on a copy of the notes. The list, the editor and sync are unchanged.

**Next**: build the index on the first start, then show the matches in each note.`;

const LONG_COMMAND = `cp ~/Library/Notes/notes.db /tmp/notes.db && sqlite3 /tmp/notes.db "CREATE VIRTUAL TABLE notes_index USING fts5(title, body, content='notes'); INSERT INTO notes_index(notes_index) VALUES('rebuild');"
uv run python - <<'PY'
import sqlite3, time
db = sqlite3.connect("/tmp/notes.db")
start = time.perf_counter()
rows = db.execute("SELECT rowid FROM notes_index WHERE notes_index MATCH 'plan*'").fetchall()
print(len(rows), "notes in", round((time.perf_counter() - start) * 1000), "ms")
PY`;

export type Written = Step extends infer S ? (S extends Step ? Omit<S, "at"> : never) : never;
function laid(t0: number, steps: Written[]): Step[] {
  let at = t0;
  return steps.map((s) => {
    const step = { ...s, at } as Step;
    at += (s.ms ?? 0) + 400;
    return step;
  });
}

export function chats(): Record<string, Transcript> {
  const t0 = Date.now();
  const at = (ago: number) => clock(t0 - ago);
  const short = (id: string, ago: number, seconds: number, text: string, tool: { about: string; output: string }, markdown: string): Transcript => ({
    queue: [],
    usage: { tokens: 9_000, cost: 0.02, cached: 0.8 },
    items: [
      {
        id,
        kind: "turn",
        user: { time: at(ago), delivery: "delivered", text },
        started: t0 - ago,
        steps: laid(t0 - ago, [{ id: `${id}a`, kind: "tool", tool: "bash", ms: 300, ...tool }, { id: `${id}b`, kind: "text", ms: 0, markdown }]),
        ended: { at: at(ago - seconds * 1000), seconds, firstToken: 0.9, tokensPerSecond: 80 },
      },
    ],
  });
  return {
    v4: short("b1", 7_200_000, 9, "Why does the build take 40 seconds?", { about: "npm run build -- --profile", output: "types 31.2 s\nbundle 6.4 s" }, "The type check takes 31 of them. Run it beside the bundler, and the build takes as long as the check alone."),
    v5: short("n1", 5_400_000, 6, "How fast should a search in the notes feel?", { about: "rg -n 'debounce' src", output: "src/list.tsx:12:  const query = debounce(typed, 150);" }, "It should answer before the next key is pressed: 100 ms at most. The list waits 150 ms before it even asks."),
    v7: short("l1", 1_800_000, 8, "Did the server restart last night?", { about: "journalctl --user -u tau-server --since yesterday | tail -3", output: "02:14 stopping\n02:14 started" }, "Once, at 02:14, after an upgrade. It was back in under a second."),
    v1: {
      queue: [],
      usage: { tokens: 38_200, cost: 1.04, cached: 0.94 },
      items: [
        {
          id: "t1",
          kind: "turn",
          user: { time: at(3_600_000), delivery: "delivered", text: "Search takes almost two seconds once there are a few thousand notes. Find out why, and propose a fix before changing anything." },
          started: t0 - 3_600_000,
          steps: laid(t0 - 3_600_000, [
            {
              id: "t1a",
              kind: "thinking",
              ms: 12_000,
              text: "Measure first: is the time spent reading the notes, or matching the words? If it is reading, an index would help. Try one on a copy of the database, so that nothing changes for real.",
            },
            { id: "t1b", kind: "tool", tool: "bash", about: LONG_COMMAND, ms: 4200, output: "214 notes in 9 ms" },
            { id: "t1c", kind: "tool", tool: "read", about: "src/search.ts", ms: 40, output: "export async function search(query: string) {\n  const notes = await db.all(\"SELECT * FROM notes\");\n  return notes.filter((n) => matches(n, query));\n}" },
            { id: "t1f", kind: "tool", tool: "read", about: "src/db.ts:1-80", ms: 30 },
            { id: "t1d", kind: "tool", tool: "bash", about: "node bench/search.js", ms: 1800, output: "read 1,790 ms\nmatch 48 ms\nnotes 12,041" },
            {
              id: "t1e",
              kind: "subagent",
              view: "v2",
              name: "research",
              task: "Read SQLite's docs on FTS5: does it match the start of a word, and can it keep up with edits?",
              ms: 112_000,
              result: "Both. A star after a word matches its beginning, and triggers keep the index current.",
            }, { id: "answer1", kind: "text", ms: 0, markdown: SEARCH_ANSWER }]),
          ended: { at: at(3_458_000), seconds: 142, firstToken: 1.4, tokensPerSecond: 71 },
        },
        { id: "c1", kind: "compaction", since: t0 - 1_900_000, done: { time: at(1_900_000), before: 182_000, after: 24_000, cost: 0.73, summary: SUMMARY } },
        {
          id: "t2",
          kind: "turn",
          user: {
            time: at(41_000),
            delivery: "delivered",
            text: "<tau:quote>\nbuild the index in the background on the first start\n</tau:quote>\nYes, and show how far it is.\n<tau:quote>\nkeep it current with triggers\n</tau:quote>\nGood. Deleted notes too.",
          },
          started: t0 - 41_000,
          steps: laid(t0 - 41_000, [
            { id: "t2a", kind: "thinking", ms: 4000, text: "Three triggers: insert, update and delete. Then search() asks the index instead of reading every note." },
            { id: "t2b", kind: "tool", tool: "bash", about: "rg -n 'search\\(' src", ms: 60, output: "src/search.ts:4:export async function search(query: string) {\nsrc/list.tsx:31:  const found = await search(query());" },
            { id: "t2c", kind: "tool", tool: "edit", about: "src/db.ts", ms: 120, output: "@@ -40,6 +40,8 @@\n   await db.exec(NOTES);\n+  await db.exec(INDEX);\n+  await db.exec(TRIGGERS);" },
            { id: "t2d", kind: "tool", tool: "edit", about: "src/search.ts" },
          ]),
        },
      ],
    },
    v2: {
      queue: [],
      usage: { tokens: 61_000, cost: 0.05, cached: 0.88 },
      items: [
        {
          id: "s1",
          kind: "turn",
          user: { time: at(3_590_000), delivery: "delivered", text: "Read SQLite's docs on FTS5: does it match the start of a word, and can it keep up with edits?" },
          started: t0 - 3_590_000,
          steps: laid(t0 - 3_590_000, [
            { id: "s1a", kind: "tool", tool: "bash", about: "curl -s https://sqlite.org/fts5.html | wc -w", ms: 80, output: "17204" },
            { id: "s1b", kind: "tool", tool: "read", about: "fts5.txt:1680-1760", ms: 30 }, { id: "answer2", kind: "text", ms: 0, markdown: "Both. `plan*` matches the beginning of a word, and with `content='notes'` three triggers keep the index current." }]),
          ended: { at: at(3_478_000), seconds: 112, firstToken: 0.9, tokensPerSecond: 88 },
        },
      ],
    },
    v3: {
      queue: [],
      usage: { tokens: 12_000, cost: 0.03, cached: 0.8 },
      items: [
        {
          id: "x1",
          kind: "turn",
          user: { time: at(20_000), delivery: "delivered", text: "Run 200 searches with the old code and the new, and compare what they find." },
          started: t0 - 20_000,
          steps: laid(t0 - 20_000, [{ id: "x1a", kind: "tool", tool: "bash", about: "node bench/compare.js --queries 200", ms: 8000, output: "200 searches\n200 alike" }, { id: "answer3", kind: "text", ms: 0, markdown: "All 200 find the same notes." }]),
          ended: { at: at(4000), seconds: 16, firstToken: 0.8, tokensPerSecond: 90 },
        },
      ],
    },
    v6: {
      queue: [],
      usage: { tokens: 96_000, cost: 0.41, cached: 0.9 },
      items: [
        {
          id: "r1",
          kind: "turn",
          user: { time: "Yesterday 18:40", delivery: "delivered", text: "Draft the release notes for 0.9 from the commits since 0.8." },
          started: t0 - 86_400_000,
          steps: laid(t0 - 86_400_000, [{ id: "r1a", kind: "tool", tool: "bash", about: "git log --oneline v0.8..HEAD", ms: 90, output: "a1b2c3d Attachments in the share sheet\n9f8e7d6 Queue while the agent works" }, { id: "answer4", kind: "text", ms: 0, markdown: `**tau 0.9**

- Photos and files go with a message, from the share sheet too.
- Messages sent while the agent works wait in a queue: steer the run, or follow it.
- Research mode keeps its sources beside the answer.

> [!NOTE]
> The relay needs 0.9 on the server as well.` }]),
          ended: { at: "18:41", seconds: 21, firstToken: 2.1, tokensPerSecond: 64 },
        },
        {
          id: "r2",
          kind: "turn",
          user: { time: "Yesterday 18:52", delivery: "delivered", text: "Make it shorter, one line each." },
          started: t0 - 86_000_000,
          steps: [],
          ended: { at: "18:52", seconds: 4 },
          failure: { reason: "The provider is over its limit", detail: "429 rate_limit_error, retried 3 times over 40s" },
        },
        { id: "r3", kind: "compaction", since: t0 },
      ],
    },
  };
}

export type Act =
  | { think: string; ms: number }
  | { tool: string; about: string; ms: number; output?: string }
  | { subagent: string; view: string; task: string; doing: string[]; ms: number; result: string }
  | { answer: string }
  | { finish: string; ms: number; output?: string };

export const REPLY_SCRIPT: Act[] = [
  { think: "Look at the code as it is first, then decide what to change.", ms: 1600 },
  { tool: "bash", about: "rg -n search src", ms: 500, output: "src/search.ts:4\nsrc/list.tsx:31" },
  { tool: "read", about: "src/list.tsx", ms: 600 },
  { tool: "bash", about: "npm test", ms: 1600, output: "31 passed, 0 failed (0.3 s)" },
  {
    answer: `It is a small change:

1. The list asks for the **first 50** notes, and for more as one scrolls;
2. \`search()\` returns where the words are, so the list can mark them;
3. A search still running is dropped when the next key is pressed.

The tests pass. Open the app to try it.`,
  },
];

export const MAIN_SCRIPT: Act[] = [
  { finish: "t2d", ms: 2600, output: "@@ -4,3 +4,4 @@\n-  const notes = await db.all(\"SELECT * FROM notes\");\n+  const ids = await db.all(MATCH, `${query}*`);\n+  return load(ids);" },
  { think: "The search is changed. Whether it finds the same as before is for the tests agent to compare; meanwhile I run the unit tests.", ms: 1800 },
  {
    subagent: "tests",
    view: "v3",
    task: "Run 200 searches with the old code and the new, and compare what they find.",
    doing: ["bash node bench/compare.js", "read out/compare.csv", "Thinking"],
    ms: 6000,
    result: "All 200 find the same notes.",
  },
  { tool: "bash", about: "npm test", ms: 1800, output: "31 passed, 0 failed (0.3 s)" },
  {
    answer: `The search now asks the index:

- It answers in **9 ms** where it took 1.8 s;
- The index is built in the background on the first start, with its progress under the list;
- New, changed and deleted notes are in it at once.

200 searches find the same notes as before.`,
  },
];

const upTo = (level: Level, from: Level = "off") => LEVELS.slice(LEVELS.indexOf(from), LEVELS.indexOf(level) + 1) as Level[];

export const MODELS: Model[] = [
  { provider: "anthropic", id: "claude-opus-5-5", name: "Claude Opus 5.5", levels: upTo("max"), window: 200_000 },
  { provider: "anthropic", id: "claude-haiku-5-5", name: "Claude Haiku 5.5", levels: upTo("high"), window: 200_000 },
  { provider: "openai", id: "gpt-5", name: "GPT-5", levels: upTo("xhigh", "minimal"), window: 400_000 },
  { provider: "openai", id: "gpt-5-mini", name: "GPT-5 mini", levels: upTo("high", "minimal"), window: 400_000 },
  { provider: "google", id: "gemini-3-pro", name: "Gemini 3 Pro", levels: upTo("high", "low"), window: 1_000_000 },
  { provider: "deepseek", id: "deepseek-chat", name: "DeepSeek Chat", levels: ["off"], window: 128_000 },
  { provider: "kimi", id: "kimi-k2", name: "Kimi K2", levels: ["off"], window: 256_000 },
];
