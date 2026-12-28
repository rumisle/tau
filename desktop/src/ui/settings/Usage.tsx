import { Canvas, colorScheme, computed, createMotion, signal, Text, untracked, View } from "nsh";
import { INK, RULE, SPACE } from "../../look";
import { refOf } from "../../models";
import { chatInfo, type Link, titleOf } from "../../server/link";
import { ceiling, change, dayBefore, dayName, measure, type Metric, modelName, money, type Report, repliesOf, tokensOf, type Totals } from "../../server/usage";
import { errorText } from "../../server/words";
import * as S from "../../state";
import { tokens } from "../chat/parts";
import { Card, Empty, Group, Row, Rule, Segments, Value } from "./parts";

const SPANS = [7, 30, 90].map((d) => ({ value: `${d}`, label: `${d} Days` }));
const METRICS: { value: Metric; label: string }[] = [
  { value: "cost", label: "Cost" },
  { value: "tokens", label: "Tokens" },
];
/** The last colour is for all remaining models. */
const SERIES = ["#0a7cff", "#f5871f", "#2fb56a", "#a65eea", "#ef4b81", "#18b5c4", "#e8b90c", "#8e8e93"];
const CHATS = 10;

const span = signal("30");
const picked = signal<Metric | undefined>(undefined);
/** If nothing costs money, show tokens first. */
const free = signal(false);
const metric = () => picked() ?? (free() ? "tokens" : "cost");

export function Usage(props: { link: Link }) {
  const link = untracked(() => props.link);
  const report = signal<Report | null>(null);
  const wrong = signal("");
  // Servers before December 2026 reject offsets west of UTC, so those ask with one a day further east. The midnights
  // are the same, and each date is one too late.
  const east = -new Date().getTimezoneOffset();
  const load = (days: string) => {
    span.set(days);
    void link
      .tell<Report>("usage.report", { days: Number(days), tzOffset: east < 0 ? east + 1440 : east })
      .then((r) => untracked(span) === days && (wrong.set(""), free.set(r.total.cost === 0), report.set(east < 0 ? { ...r, days: r.days.map((d) => ({ ...d, day: dayBefore(d.day) })) } : r)))
      .catch((e: Error) => wrong.set(errorText(e.message)));
  };
  load(untracked(span));
  const show = (n: number) => (metric() === "cost" ? money(n) : tokens(Math.round(n)));
  const called = (model: string) => link.runs.offered().find((m) => refOf(m) === model)?.name ?? modelName(model);
  const colour = (model: string) => SERIES[Math.min(SERIES.length - 1, report()!.models.findIndex((m) => m.model === model))];
  return (
    <>
      <View style={{ marginBottom: SPACE.row - SPACE.section }} class="flex-row justify-between">
        <Segments of={SPANS} value={span()} onPick={load} />
        <Segments of={METRICS} value={metric()} onPick={(m) => picked.set(m)} />
      </View>
      <If when={report()} else={<Empty>{wrong() || "Loading…"}</Empty>}>
        {(r) => (
          <>
            <Card>
              <View style={{ paddingVertical: SPACE.row }} class="flex-row">
              <Figure first name="Cost" value={money(r().total.cost)} by={change(r().total.cost, r().previous.cost)} />
              <Figure name="Tokens" value={tokens(tokensOf(r().total))} by={change(tokensOf(r().total), tokensOf(r().previous))} />
              <Figure name="Answers" value={r().total.replies.toLocaleString("en-US")} by={change(r().total.replies, r().previous.replies)} />
              <Figure name="Chats" value={r().total.conversations.toLocaleString("en-US")} />
              </View>
              <Rule />
              <Chart report={r()} show={show} colour={colour} />
            </Card>
            <If when={r().models.length}>
              <Group title="Models" note={`Input ${tokens(r().total.input)}, output ${tokens(r().total.output)}, cache read ${tokens(r().total.cacheRead)}, cache write ${tokens(r().total.cacheWrite)}`}>
                <Each of={r().models} key={(m) => m.model}>
                  {(m) => (
                    <Row label={called(m().model)} detail={`${metric() === "tokens" ? (m().cost ? `${money(m().cost)}, ` : "") : `${tokens(tokensOf(m()))} tokens, `}${repliesOf(m().model, m().replies)}`} lead={<View style={{ width: 9, height: 9, borderRadius: 4.5, backgroundColor: colour(m().model) }} />}>
                      <Value>{show(measure(m(), metric()))}</Value>
                    </Row>
                  )}
                </Each>
              </Group>
            </If>
            <TopChats link={link} report={r()} show={show} />
          </>
        )}
      </If>
    </>
  );
}

function TopChats(props: { link: Link; report: Report; show: (n: number) => string }) {
  const chats = computed(() =>
    props.report.conversations.flatMap((c) => {
      const dialog = props.link.watched(c.conversationId);
      return dialog ? [{ ...c, dialog }] : [];
    }).slice(0, CHATS),
  );
  return (
    <If when={chats().length}>
      <Group title="Top Chats">
        <Each of={chats()} key={(c) => c.conversationId}>
          {(c) => (
            <Row
              label={titleOf(c().dialog)}
              detail={repliesOf("", c().replies)}
              onPress={() => S.bringToFront(chatInfo(props.link, c().dialog), props.link.name)}
            >
              <Value>{props.show(measure(c(), metric()))}</Value>
            </Row>
          )}
        </Each>
      </Group>
    </If>
  );
}

function Figure(props: { name: string; value: string; by?: string; first?: boolean }) {
  return (
    <View style={{ flex: 1, minWidth: 0, gap: SPACE.line, paddingHorizontal: SPACE.row, borderLeftWidth: props.first ? 0 : RULE.width, borderColor: RULE.color }}>
      <Text style={{ fontSize: 11.5, lineHeight: 15, fontWeight: "500", color: INK.soft }}>{props.name}</Text>
      <Text style={{ numberOfLines: 1, fontVariant: ["tabular-nums"], fontSize: 17, lineHeight: 22, fontWeight: "600", color: INK.text }}>{props.value}</Text>
      <Text style={{ numberOfLines: 1, fontVariant: ["tabular-nums"], fontSize: 11, lineHeight: 14, color: INK.quiet }}>{props.by ?? ""}</Text>
    </View>
  );
}

const HEIGHT = 150;

function Chart(props: { report: Report; show: (n: number) => string; colour: (model: string) => string }) {
  const width = signal(0);
  const day = signal<number | null>(null);
  const days = () => props.report.days;
  const sum = (d: Report["days"][number]) => Object.values(d.models).reduce((n, t: Totals) => n + measure(t, metric()), 0);
  const top = computed(() => ceiling(Math.max(0, ...days().map(sum))));
  const step = () => width() / Math.max(1, days().length);
  const rise = createMotion({ enter: { duration: 260, easing: "easeOut", keyframes: { opacity: [0, 1] } } });
  const head = () => (day() !== null && days()[day()!] ? `${dayName(days()[day()!].day)}: ${props.show(sum(days()[day()!]))}` : `${props.show(measure(props.report.total, metric()))} in ${days().length} days`);
  const marks = () => [...new Set([0, Math.floor(days().length / 2), days().length - 1])].filter((i) => days()[i]);
  return (
    <View style={{ gap: SPACE.row, padding: SPACE.row }}>
      <Text style={{ fontVariant: ["tabular-nums"], fontSize: 13, fontWeight: "600", color: INK.text }}>{head()}</Text>
      <View
        style={{ height: HEIGHT, ...rise.style }}
        onLayout={(e) => width.set(e.bounds.size.width)}
        onMouseMove={(e) => day.set(Math.max(0, Math.min(days().length - 1, Math.floor(e.position.x / step()))))}
        onMouseLeave={() => day.set(null)}
      >
        <Canvas
          style={{ width: width(), height: HEIGHT }}
          draw={(cx) => {
            void colorScheme();
            for (const f of [0, 0.5, 1]) {
              cx.fillStyle = RULE.color;
              cx.fillRect(0, Math.round((HEIGHT - 1) * (1 - f)), width(), 1);
            }
            if (!top()) return;
            const bar = Math.max(1, step() * (days().length > 40 ? 0.8 : 0.66));
            for (const [i, d] of days().entries()) {
              let y = HEIGHT;
              cx.globalAlpha = day() === null || day() === i ? 1 : 0.35;
              for (const m of props.report.models) {
                const t = d.models[m.model];
                const h = t ? (HEIGHT * measure(t, metric())) / top() : 0;
                if (h <= 0) continue;
                y -= h;
                cx.fillStyle = props.colour(m.model);
                cx.fillRect(step() * i + (step() - bar) / 2, y, bar, h);
              }
            }
          }}
        />
        <Text style={{ position: "absolute", right: 0, top: 3, fontVariant: ["tabular-nums"], fontSize: 10.5, color: INK.quiet }}>{top() ? props.show(top()).replace(/\.00$/, "") : ""}</Text>
      </View>
      <View class="flex-row justify-between">
        <Each of={marks()}>{(i) => <Text style={{ fontSize: 11, color: INK.quiet }}>{dayName(days()[i()].day)}</Text>}</Each>
      </View>
    </View>
  );
}
