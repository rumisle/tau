// The real chat pane with written chats, and a button for each event the tests need. "probe" shows its state.

import { mount, signal, Text, View } from "nsh";
import { Window } from "nsh/desktop";
import { answer, closeFind, openFind } from "../../../extensions/chat/find";
import { allRead, atNewest, ends, moves, placeOf } from "../../../extensions/chat/reading";
import type { Home } from "../../../extensions/chat/home";
import { home } from "../../../extensions/chat/home";
import { caught } from "../../../extensions/chat/open";
import { live } from "../../../extensions/chat/live";
import { ChatView } from "../../../extensions/chat/ChatView";
import chat from "../../../extensions/chat/desktop";
import { install, load } from "../../core/extensions/extension";
import { setZoom } from "tau/lines";
import type { Item, Step, Turn } from "tau/transcript";

const said = (of: number, n: number) => Array.from({ length: n }, (_, i) => `${of}.${i + 1} of what is said here, which goes on for as long as a line or two of the column takes.`).join("\n\n");
const turn = (n: number, paragraphs = 1 + (n * 7) % 4, over: Partial<Turn> = {}): Turn => ({
  id: `t${n}`,
  kind: "turn",
  entry: n * 10,
  until: n * 10 + 1,
  user: { text: `Question ${n}`, time: "12:00", delivery: "delivered" },
  steps: paragraphs ? [{ id: `a${n}`, kind: "text", at: 0, ms: 0, markdown: said(n, paragraphs), entry: n * 10 + 1 } as Step] : [],
  started: 0,
  ended: { at: "12:00", seconds: 1 },
  ...over,
});
const items = (v: string) => live.of(v)?.items ?? [];
const put = (v: string, to: Item[]) => live.set(v, { items: to, queue: [], usage: { tokens: 0, cost: 0, cached: 0 } });
const range = (from: number, to: number) => Array.from({ length: to - from }, (_, i) => turn(from + i));
put("x/1", range(100, 130));
put("x/2", range(200, 202));

const next = (v: string) => Number(items(v).at(-1)?.id.slice(1) ?? 299) + 1;
const older = (v: string) => put(v, [...range(Number(items(v)[0].id.slice(1)) - 10, Number(items(v)[0].id.slice(1))), ...items(v)]);
const last = (v: string, f: (t: Turn) => Turn) => put(v, items(v).map((t, i, all) => (i === all.length - 1 ? f(t as Turn) : t)));

const linesOf = (t: Turn) => (t.steps[0] ? (t.steps[0] as { markdown: string }).markdown.split("\n\n").length : 0);

const shown = signal("x/1");
let was = "x/1";
const pane = signal({ w: 900, h: 700 });
const other = signal(false);
const loads = signal(false);
const probe = signal("");
void load().then(() => install({ id: "chat", title: "Chat", about: "", start: chat })).then(() => home.set({ key: "x", view: (id: number) => `x/${id}`, status: () => "online", dialog: () => undefined, watched: () => undefined, chats: () => [], archived: () => [], call: () => undefined, show: () => () => {}, helpers: () => [], loadOlder: async (id: number) => void (loads() && older(`x/${id}`)), reach: async () => true, searchIn: async () => ({ hits: [], terms: [] }), outbox: {}, client: () => undefined, end: () => {} } as unknown as Home));
caught.set("x/1", true);
caught.set("x/2", true);
caught.set("x/3", true);

/** With another window in front. Pressing a button would bring this one to the front, so these run on timers. */
function behind(...then: (() => void)[]) {
  other.set(true);
  then.forEach((f, i) => setTimeout(f, 400 * (i + 1)));
}

const ran = (t: string, n: number) => ({ id: `${t}s${n}`, kind: "tool", tool: "bash", about: `echo ${n}`, output: "one\ntwo\nthree", at: n * 1000, ms: 900 }) as Step;
const acts: Record<string, (v: string) => void> = {
  "answer": (v) => put(v, [...items(v), turn(next(v), 3)]),
  "long answer": (v) => put(v, [...items(v), turn(next(v), 14)]),
  "ask": (v) => put(v, [...items(v), turn(next(v), 0, { ended: undefined })]),
  "say more": (v) => last(v, (t) => ({ ...t, ended: undefined, steps: [{ id: `a${t.id.slice(1)}`, kind: "text", at: 0, markdown: said(Number(t.id.slice(1)), linesOf(t) + 1), streaming: true } as Step] })),
  "finish": (v) => last(v, (t) => ({ ...turn(Number(t.id.slice(1)), linesOf(t)), id: t.id })),
  "work": (v) => put(v, [...items(v), turn(next(v), 2, { steps: [...Array.from({ length: 20 }, (_, i) => ran(`t${next(v)}`, i)), ...turn(next(v), 2).steps] })]),
  "start work": (v) => put(v, [...items(v), turn(next(v), 0, { ended: undefined, steps: [ran(`t${next(v)}`, 0)] })]),
  "step": (v) => last(v, (t) => ({ ...t, steps: [...t.steps, ran(t.id, t.steps.length)] })),
  "older": older,
  "narrow": () => pane.set({ ...pane(), w: 420 }),
  "low": () => pane.set({ ...pane(), h: 350 }),
  "full": () => pane.set({ w: 900, h: 700 }),
  "larger": () => setZoom(1.5),
  "smaller": () => setZoom(1),
  "leave": () => shown.set(""),
  "come": () => shown.set(was),
  "short": () => shown.set((was = "x/2")),
  "answer behind": (v) => behind(() => acts["answer"](v)),
  "long answer behind": (v) => behind(() => acts["long answer"](v)),
  "empty": () => shown.set((was = "x/3")),
  // Marked as seen without a press, which would bring the window to the front.
  "lower, then read in a full pane, behind": (v) => behind(() => pane.set({ ...pane(), h: 240 }), () => {}, () => {}, () => (put(v, range(300, 330)), acts["full"](v)), () => {}, () => {}, () => {}, () => acts["look"](v)),
  "narrow behind": (v) => behind(() => acts["narrow"](v), () => {}, () => {}, () => {}, () => {}, () => {}, () => {}, () => acts["look"](v)),
  "stream behind": (v) => behind(...Array.from({ length: 30 }, () => () => acts["say more"](v))),
  "front": () => other.set(false),
  "loads": () => loads.set(true),
  "find": (v) => {
    openFind("p1", "goes on");
    answer("p1", "goes on", [{ entryId: Number(items(v)[4].id.slice(1)) * 10 + 1, kind: "assistant", time: 0 }], [{ tokens: ["goes", "on"], prefix: false, variants: [] }]);
  },
  "find, then what is not here": (v) => {
    acts["find"](v);
    setTimeout(() => (openFind("p1", "nowhere"), answer("p1", "nowhere", [{ entryId: 7, kind: "assistant", time: 0 }], [{ tokens: ["nowhere"], prefix: false, variants: [] }])), 40);
  },
  "no find": () => closeFind("p1"),
  "message up": () => moves.get("p1")!.message(-1),
  "message down": () => moves.get("p1")!.message(1),
  "page up": () => moves.get("p1")!.page(-1),
  "page down": () => moves.get("p1")!.page(1),
  "top": () => moves.get("p1")!.top(),
  "report": (v) => put(v, [...items(v), turn(next(v), 1, { user: undefined, notice: { from: "command", title: "Command finished" } as Turn["notice"] })]),
  "sent": () => ends.get("p1")!(),
  "read all": () => allRead.set(allRead() + 1),
  "kept": (v) => caught.set(v, undefined),
  "caught up": (v) => caught.set(v, true),
  "look": (v) => probe.set(JSON.stringify({ place: placeOf(v), newest: atNewest(v), n: items(v).length })),
};

function Fixture() {
  return (
    <View class="flex-1 flex-row">
      <View style={{ width: 200 }}>
        <Each of={Object.keys(acts)}>{(a) => <View role="button" accessibilityLabel={`do ${a()}`} onPress={() => acts[a()](shown() || was)} style={{ height: 16 }} />}</Each>
      </View>
      <View style={{ width: pane().w, height: pane().h }}>
        <Each of={shown() ? [shown()] : []} key={(v) => v}>{(v) => <ChatView pane="p1" chat={v()} focused />}</Each>
      </View>
      <Text testID="probe" style={{ position: "absolute", left: 0, bottom: 0 }}>{probe()}</Text>
      <If when={other()}>
        <Window id="other" title="other" defaultSize={{ width: 300, height: 200 }}><Text>other</Text></Window>
      </If>
    </View>
  );
}
mount(() => <Fixture />);
