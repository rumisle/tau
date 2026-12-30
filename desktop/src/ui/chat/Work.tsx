// The agent's work: a run of steps is one line, which opens into a list.

import { createMotion, effect, Scroll, signal, Text, untracked, View, type JSX } from "nsh";
import { Collapsible, TextView } from "nsh/base";
import { CHAT, edged, INK, over, PACE, RULE, SPACE, TONE, TYPE } from "../../look";
import { z } from "../../zoom";
import { SPRING_PHYSICS } from "../../motion";
import * as S from "../../state";
import { openAt, openLink } from "../../links";
import { chatOf } from "../../server/link";
import * as X from "../../transcript";
import { Icon, type IconName } from "../Icon";
import { Hint } from "../TitleBar";
import { marksOf } from "../../find";
import { PARTS, plainOf, sizes } from "./Answer";
import { Marked, marksIn, Spot, standsAt } from "./Marks";
import { Files } from "./Files";
import { arrival, duration, elapsed, fold, Glint, Mark, opening, plural, Row } from "./parts";
import { DragPill } from "../Dragged";

const TOOLS: Record<string, { name: string; icon: IconName }> = {
  bash: { name: "Bash", icon: "terminal" },
  read: { name: "Read", icon: "file" },
  write: { name: "Write", icon: "filePlus" },
  edit: { name: "Edit", icon: "pencil" },
  codemode: { name: "Script", icon: "braces" },
  memory: { name: "Memory", icon: "book" },
  history_search: { name: "Search History", icon: "search" },
  history_read: { name: "Read History", icon: "history" },
  send_file: { name: "Send File", icon: "sendFile" },
  timer: { name: "Timer", icon: "clock" },
  channel: { name: "Channel", icon: "hash" },
  subagent: { name: "Subagent", icon: "bot" },
};
const toolOf = (tool: string) => TOOLS[tool] ?? { name: tool, icon: "tool" as const };
const nameOf = (s: X.StepOf<"tool">) => s.name ?? toolOf(s.tool).name;
const NOTICES: Record<X.Notice["from"], IconName> = { command: "terminal", subagent: "bot", timer: "clock", channel: "hash", reset: "layers" };

const markOf = (s: X.Step): IconName => (s.kind === "tool" ? toolOf(s.tool).icon : s.kind === "notice" ? NOTICES[s.notice.from] : "thought");

/** Not counting commands left in the background. */
const spanOf = (steps: X.Step[]) => {
  const last = steps[steps.length - 1];
  return last ? last.at + (last.kind === "tool" && last.left ? 0 : (last.ms ?? 0)) - steps[0].at : 0;
};

export function Run(props: { steps: X.Step[]; going: boolean; pane: string; retry?: string }) {
  // A single step is shown as itself, unless it was opened as a run while the agent worked.
  const alone = () => (!props.going && props.steps.length === 1 && !opening(`run:${props.steps[0].id}`)() ? props.steps[0] : undefined);
  return (
    <View style={{ paddingTop: CHAT.space.work }}>
      <If when={X.detailOf(props.pane) === "every"} else={<If when={alone()} else={<Line {...props} />}>{(step) => <StepRow step={step()} every={false} pane={props.pane} />}</If>}>
        <Timeline steps={props.steps} pane={props.pane} every />
        <If when={props.going && !props.steps.some(X.isRunning)}>
          <View style={{ height: CHAT.row.height }} class="flex-row items-center">
            <Glint text={props.retry ?? "Working"} />
          </View>
        </If>
      </If>
    </View>
  );
}

function Line(props: { steps: X.Step[]; going: boolean; pane: string; retry?: string }) {
  // Keyed by its first step.
  const chosen = () => opening(`run:${props.steps[0]?.id}`);
  const open = () => !!chosen()();
  const front = () => {
    const last = props.steps[props.steps.length - 1];
    if (!props.going) return { key: `done:${props.steps.length}`, step: undefined, words: summaryOf(props.steps) };
    if (!last || props.retry || open()) return { key: `start:${props.retry ?? ""}`, step: undefined, words: undefined };
    return { key: last.id, step: last, words: undefined };
  };
  const running = elapsed(() => {
    const last = props.steps[props.steps.length - 1];
    return props.going && last && X.isRunning(last) ? last.at : undefined;
  });
  const thought = () => {
    const last = props.steps[props.steps.length - 1];
    return props.going && last?.kind === "thinking" && X.isRunning(last) ? last.text : "";
  };
  return (
    <View>
      <Row
        name={props.going ? "Working" : summaryOf(props.steps)}
        time={props.going ? (!open() && props.steps.some(X.isRunning) ? running() : "") : spanOf(props.steps) ? duration(spanOf(props.steps)) : ""}
        opens={props.steps.length > 0}
        open={open()}
        onToggle={() => fold(props.pane, chosen(), !open())}
        face={(hot, opened) => (
          <Ticker
            item={front}
            render={(f) => {
              const { step, words } = untracked(f);
              return (
                <View style={{ gap: CHAT.row.gap, flexShrink: 1, minWidth: 0 }} class="flex-row items-center">
                  <Mark icon={step ? markOf(step) : words === undefined ? "thought" : undefined} strong chevron={hot() || opened()} open={opened()} />
                  {step ? (
                    <Words step={f().step ?? step} />
                  ) : words === undefined ? (
                    <Glint text={props.retry ?? "Working"} medium />
                  ) : (
                    <Text style={{ numberOfLines: 1, fontSize: CHAT.small, color: hot() ? INK.strong : INK.quiet }}>{words}</Text>
                  )}
                </View>
              );
            }}
          />
        )}
        content={
          <View style={{ paddingLeft: CHAT.row.mark + CHAT.row.gap, paddingBottom: z(6) }}>
            <Timeline steps={props.steps} pane={props.pane} />
          </View>
        }
      />
      <Collapsible open={!!thought() && !open()} reveal revealSpring={SPRING_PHYSICS} content={<Writing text={thought} />} />
    </View>
  );
}

function Writing(props: { text: () => string }) {
  // Kept while it closes.
  const shown = signal("");
  effect(() => {
    if (props.text()) shown.set(props.text());
  });
  return (
    <View style={{ height: z(40), paddingLeft: CHAT.row.mark + CHAT.row.gap, paddingRight: z(64), paddingBottom: z(4), overflow: "hidden", justifyContent: "flex-end", maskImage: "linear-gradient(to bottom, transparent, black 60%)" }}>
      <Text style={{ fontSize: z(12), lineHeight: z(18), color: INK.faint }}>{shown()}</Text>
    </View>
  );
}

export function summaryOf(steps: X.Step[]): string {
  const counts = new Map<string, number>();
  let last: X.Notice | undefined;
  for (const s of steps) {
    if (s.kind === "tool") counts.set(s.tool, (counts.get(s.tool) ?? 0) + 1);
    if (s.kind === "notice") last = s.notice;
  }
  const say = (tool: string, n: number) => {
    switch (tool) {
      case "bash":
        return `ran ${plural(n, "command")}`;
      case "read":
        return `read ${plural(n, "file")}`;
      case "write":
        return `wrote ${plural(n, "file")}`;
      case "edit":
        return `made ${plural(n, "edit")}`;
      case "codemode":
        return `ran ${plural(n, "script")}`;
      case "history_search":
      case "history_read":
        return "looked through past chats";
      case "send_file":
        return `sent ${plural(n, "file")}`;
      default:
        return `used ${toolOf(tool).name.toLowerCase()}`;
    }
  };
  const parts = [...new Set([...counts].map(([tool, n]) => say(tool, n)))];
  const text = parts.join(", ");
  if (text) return text[0].toUpperCase() + text.slice(1);
  return last ? [last.title, last.from === "channel" ? oneLine(last.about ?? "") : ""].filter(Boolean).join(" ") : "Thought";
}

function Ticker<T extends { key: string }>(props: { item: () => T; render: (item: () => T) => JSX.Element }) {
  type Shown = { item: T; leaving: boolean; first: boolean };
  const shown = signal<Shown[]>([{ item: untracked(props.item), leaving: false, first: true }]);
  effect(() => {
    const item = props.item();
    untracked(() => {
      if (shown().some((s) => s.item.key === item.key && !s.leaving)) return shown.set(shown().map((s) => (s.item.key === item.key ? { ...s, item } : s)));
      const out = shown().filter((s) => s.item.key !== item.key);
      shown.set([...out.map((s) => ({ ...s, leaving: true })), { item, leaving: false, first: false }]);
      setTimeout(() => shown.set(shown().filter((s) => !s.leaving)), PACE.rollOut + 40);
    });
  });
  return (
    <View style={{ flex: 1, height: CHAT.row.height, overflow: "hidden" }}>
      <Each of={shown()} key={(s) => s.item.key}>
        {(s) => <TickerItem leaving={s().leaving} first={s().first}>{props.render(() => s().item)}</TickerItem>}
      </Each>
    </View>
  );
}

function TickerItem(props: { leaving: boolean; first: boolean; children: JSX.Element }) {
  const out = PACE.rollOut;
  const rise = CHAT.roll;
  const m = createMotion(props.first ? {} : { enter: { spring: SPRING_PHYSICS, keyframes: { opacity: [0, 1], translateY: [rise, 0] } } });
  effect(() => {
    if (props.leaving) {
      m.play({ keyframes: { opacity: [1, 0], translateY: [0, -rise] }, duration: out, easing: "easeIn" });
    }
  });
  return (
    <View style={{ position: "absolute", left: 0, right: 0, top: 0, height: CHAT.row.height, ...m.style }} class="flex-row items-center">
      {props.children}
    </View>
  );
}

function Words(props: { step: X.Step; open?: boolean }) {
  const s = () => props.step;
  const going = () => X.isRunning(s());
  const name = () => {
    const x = s();
    return x.kind === "thinking" ? (going() ? "Thinking" : "Thought") : x.kind === "tool" ? nameOf(x) : x.kind === "notice" ? x.notice.title : "";
  };
  const about = () => {
    const x = s();
    if (props.open && x.kind === "tool" && runs(x.tool)) return "";
    return x.kind === "tool" ? oneLine(x.about) : x.kind === "notice" ? oneLine(x.notice.about ?? "") : "";
  };
  const note = () => (s().kind === "tool" ? ((s() as X.StepOf<"tool">).note ?? "") : "");
  const changes = () => {
    const x = s();
    return x.kind === "tool" && x.diff && x.output ? changesOf(x.output) : undefined;
  };
  return (
    <View style={{ gap: z(8), flexShrink: 1, minWidth: 0 }} class="flex-row items-center">
      <View style={{ flexShrink: 0 }}>
        <If when={going()} else={<Text style={{ fontSize: CHAT.small, color: INK.quiet }}>{name()}</Text>}>
          <Glint text={name()} medium />
        </If>
      </View>
      <If when={about()}>
        <Text
          style={{
            numberOfLines: 1,
            flexShrink: 1,
            fontFamily: coded(s()) ? TYPE.mono : undefined,
            fontSize: coded(s()) ? CHAT.code : CHAT.small,
            color: going() ? INK.text : INK.strong,
          }}
        >
          {about()}
        </Text>
      </If>
      <If when={note()}>
        <Text style={{ numberOfLines: 1, flexShrink: 1000, fontSize: CHAT.small, color: INK.quiet }}>{note()}</Text>
      </If>
      <If when={changes()}>
        {(c) => (
          <Text style={{ fontFamily: TYPE.mono, fontSize: z(11.5), fontVariant: ["tabular-nums"] }}>
            <Text style={{ color: INK.added }}>{c().added ? `+${c().added}` : ""}</Text>
            <Text style={{ color: INK.removed }}>{c().removed ? `${c().added ? " " : ""}−${c().removed}` : ""}</Text>
          </Text>
        )}
      </If>
    </View>
  );
}

const runs = (tool: string) => tool === "bash" || tool === "codemode";
/** Their `about` is a title or a name, not code. */
const WORDY = new Set(["timer", "channel", "subagent", "history_search", "history_read"]);
const coded = (s: X.Step) => (s.kind === "tool" && !WORDY.has(s.tool)) || (s.kind === "notice" && s.notice.from === "command");

const oneLine = (text: string) => {
  const lines = text.trim().split("\n");
  return lines.length > 1 ? `${lines[0]} …` : lines[0];
};

/** `+++` and `---` are not changes. */
const diffLine = (l: string) => (/^\+(?!\+\+)/.test(l) ? "+" : /^-(?!--)/.test(l) ? "-" : "");
const changesOf = (diff: string) => {
  const kinds = diff.split("\n").map(diffLine);
  return { added: kinds.filter((k) => k === "+").length, removed: kinds.filter((k) => k === "-").length };
};

function Timeline(props: { steps: X.Step[]; pane: string; every?: boolean }) {
  return (
    <View>
      <Each of={props.steps} key={(s) => s.id}>
        {(step, at) => <StepView step={step()} first={at() === 0} last={at() === props.steps.length - 1} every={!!props.every} pane={props.pane} />}
      </Each>
    </View>
  );
}

function StepView(props: { step: X.Step; first: boolean; last: boolean; every: boolean; pane: string }) {
  const id = untracked(() => props.step.id);
  const motion = arrival(id, { translateY: [6, 0] });
  const mark = () => CHAT.row.height / 2;
  const clear = () => CHAT.row.mark / 2 + z(3);
  return (
    <View style={motion}>
      <If when={!props.first}>
        <View style={{ position: "absolute", left: CHAT.row.mark / 2 - 0.5, top: 0, height: Math.max(0, mark() - clear()), width: 1, backgroundColor: TONE.thread }} />
      </If>
      <If when={!props.last}>
        <View style={{ position: "absolute", left: CHAT.row.mark / 2 - 0.5, top: mark() + clear(), bottom: 0, width: 1, backgroundColor: TONE.thread }} />
      </If>
      <StepRow step={props.step} every={props.every} pane={props.pane} />
    </View>
  );
}

function StepRow(props: { step: X.Step; every: boolean; pane: string }) {
  const s = () => props.step;
  const chosen = opening(untracked(() => props.step.id));
  const whole = () => chosen() ?? s().kind === "thinking";
  const holds = () => {
    const x = s();
    if (x.kind === "notice") return !!x.notice.output || !!x.notice.markdown || (x.notice.about?.length ?? 0) > 60;
    return x.kind === "thinking" ? !!x.text : x.kind === "tool" && (!!x.output || !!x.prose || !!x.images || x.about.length > 60 || x.about.includes("\n"));
  };
  const open = () => (props.every ? true : !!chosen());
  const running = elapsed(() => (X.isRunning(s()) ? s().at : undefined));
  const bad = () => {
    const x = s();
    return x.kind === "tool" ? (x.stopped ? "Stopped" : x.failed ? "Failed" : "") : "";
  };
  const time = () => {
    const x = s();
    const ms = x.kind === "notice" ? x.notice.took : x.ms;
    return bad() || (X.isRunning(x) ? running() : ms ? duration(ms) : "");
  };
  const name = () => {
    const x = s();
    return x.kind === "tool" ? `${nameOf(x)} ${oneLine(x.about)}` : x.kind === "notice" ? x.notice.title : "Thought";
  };
  return (
    <Row
      name={name()}
      time={time()}
      bad={!!bad() || (s().kind === "notice" && !!(s() as X.StepOf<"notice">).notice.failed)}
      opens={holds()}
      open={open()}
      onToggle={() => fold(props.pane, chosen, props.every ? !whole() : !open())}
      face={(hot, opened) => (
        <View style={{ gap: CHAT.row.gap, flexShrink: 1, minWidth: 0 }} class="flex-row items-center">
          <Mark icon={markOf(untracked(s))} strong={X.isRunning(s())} chevron={hot()} open={props.every ? whole() : opened()} />
          <Words step={s()} open={props.every ? whole() : opened()} />
        </View>
      )}
      content={<StepBody step={s()} part={props.every && !whole()} pane={props.pane} />}
    />
  );
}

function StepBody(props: { step: X.Step; part: boolean; pane: string }) {
  const w = S.here();
  const s = untracked(() => props.step);
  const left = () => CHAT.row.mark + CHAT.row.gap;
  if (s.kind === "thinking") {
    return (
      <View selectable style={{ paddingLeft: left(), paddingBottom: z(8), paddingRight: z(40) }}>
        <Spot pane={props.pane} of={s.id} text={(props.step as X.StepOf<"thinking">).text}>
          <Text style={{ fontSize: CHAT.small, lineHeight: z(19), color: INK.quiet }}>
            <Marked pane={props.pane} text={(props.step as X.StepOf<"thinking">).text} here={standsAt(props.pane, s.entry, true)} one />
          </Text>
        </Spot>
      </View>
    );
  }
  if (s.kind === "notice") {
    return (
      <Spot pane={props.pane} of={s.id} text={(props.step as X.StepOf<"notice">).notice.markdown ?? ""}>
        <NoticeBody notice={(props.step as X.StepOf<"notice">).notice} part={props.part} pane={props.pane} />
      </Spot>
    );
  }
  const x = () => props.step as X.StepOf<"tool">;
  const code = () => (runs(x().tool) ? x().about : undefined);
  return (
    <>
      <If when={x().prose} else={<If when={code() || x().output}><Well command={props.part ? undefined : code()} prompt={x().tool === "bash"} output={x().output} diff={!!x().diff} part={props.part} /></If>}>
        {(words) => <Prose markdown={words()} part={props.part} pane={props.pane} />}
      </If>
      <If when={x().images}>
        {(images) => (
          <View style={{ marginLeft: left(), marginTop: z(2), marginBottom: z(8) }}>
            <Files files={images()} view={S.tab(w).views[props.pane] ?? ""} />
          </View>
        )}
      </If>
    </>
  );
}

function Prose(props: { markdown: string; part: boolean; pane: string; children?: JSX.Element }) {
  const w = S.here();
  return (
    <View style={{ marginLeft: CHAT.row.mark + CHAT.row.gap, paddingBottom: z(8), paddingRight: z(40), maxHeight: props.part ? z(76) : undefined, overflow: "hidden", maskImage: props.part ? "linear-gradient(to bottom, black 35%, transparent)" : undefined }}>
      <TextView markdown={props.markdown} links="report" onLinkPress={(e) => openLink(e.url, w)} searchMatches={marksOf(props.pane).length ? marksIn(props.pane, plainOf(props.markdown)).map(([start, end]) => ({ start, end })) : []} selectable classes={{ ...PARTS, root: "text-soft" }} styles={{ ...sizes(), root: { fontSize: CHAT.small, lineHeight: z(19) } }} />
      {props.children}
    </View>
  );
}

function NoticeBody(props: { notice: X.Notice; part: boolean; pane: string }) {
  const n = () => props.notice;
  const w = S.here();
  const chat = () => chatOf(S.tab(w).views[props.pane] ?? "");
  return (
    <If when={n().markdown} else={<Well command={props.part ? undefined : n().about} prompt output={n().output} part={props.part} />}>
      {(words) => (
        <Prose markdown={words()} part={props.part} pane={props.pane}>
          <If when={props.part ? undefined : n().opens}>
            {(at) => (
              <View onPress={() => chat() && openAt(w, chat()!.link, at().chat, at().entry)} role="button" accessibilityLabel="Open Channel" style={{ alignSelf: "flex-start", marginTop: z(5) }}>
                <Text style={{ fontSize: CHAT.small, color: INK.accent }}>{`Open ${n().title}`}</Text>
              </View>
            )}
          </If>
        </Prose>
      )}
    </If>
  );
}

const MOST = 400;

function Well(props: { command?: string; prompt?: boolean; output?: string; diff?: boolean; part: boolean }) {
  const all = () => (props.output ?? "").split("\n");
  const lines = () => {
    const a = all();
    if (props.part) return a.slice(0, 4);
    return a.length > MOST ? [...a.slice(0, MOST / 2), `… ${a.length - MOST} lines …`, ...a.slice(-MOST / 2)] : a;
  };
  const cut = () => props.part && all().length > 4;
  const kind = (line: string) => (props.diff ? diffLine(line) : "");
  const mono = () => ({ fontFamily: TYPE.mono, fontSize: z(11.5), lineHeight: z(17) });
  return (
    <View style={{ marginLeft: CHAT.row.mark + CHAT.row.gap, marginTop: z(4), marginBottom: z(8), borderRadius: CHAT.card.radius, borderCurve: "continuous", overflow: "hidden", backgroundColor: TONE.well }}>
      <If when={props.command}>
        <Scroll style={{ maxHeight: CHAT.output, borderBottomWidth: props.output ? RULE.width : 0, borderColor: RULE.color }}>
          <View selectable style={{ paddingHorizontal: CHAT.card.text, paddingVertical: z(8), gap: z(8) }} class="flex-row">
            <If when={props.prompt}>
              <Text style={{ ...mono(), color: INK.faint }}>$</Text>
            </If>
            <Text style={{ ...mono(), color: INK.text, flex: 1 }}>{props.command ?? ""}</Text>
          </View>
        </Scroll>
      </If>
      <If when={props.output}>
        <Scroll style={{ maxHeight: CHAT.output }}>
          <View selectable style={{ paddingVertical: z(8), maskImage: cut() ? "linear-gradient(to bottom, black 35%, transparent)" : undefined }}>
            <Each of={lines()} key={(_, i) => `${i}`}>
              {(line) => (
                <Text
                  style={{
                    ...mono(),
                    // Without wrapping, when only part is shown.
                    numberOfLines: props.part ? 1 : undefined,
                    paddingHorizontal: CHAT.card.text,
                    color: kind(line()) ? INK.text : INK.soft,
                    backgroundColor: kind(line()) === "+" ? TONE.added : kind(line()) === "-" ? TONE.removed : "transparent",
                  }}
                >
                  {line() || " "}
                </Text>
              )}
            </Each>
          </View>
        </Scroll>
      </If>
    </View>
  );
}

export function NoticeRow(props: { id: string; notice: X.Notice; pane: string }) {
  const step = (): X.Step => ({ id: props.id, kind: "notice", at: 0, ms: 0, notice: props.notice });
  return <StepRow step={step()} every={false} pane={props.pane} />;
}

/** A subagent, shown separately because it can outlast the turn. Pressing it opens its chat in a new pane; it can also
 * be dragged to one. */
export function SubagentView(props: { step: X.StepOf<"subagent"> }) {
  const w = S.here();
  const s = () => props.step;
  const going = () => X.isRunning(s());
  const running = elapsed(() => (going() ? s().at : undefined));
  const c = CHAT.subagent;
  const view = (): S.ViewInfo => ({ id: s().view, kind: "subagent", title: s().name });
  const motion = arrival(untracked(() => s().id), { translateY: [6, 0] });
  return (
    <View style={{ paddingTop: CHAT.space.work, gap: CHAT.row.gap, ...motion }} class="flex-row">
      <View style={{ width: CHAT.row.mark, height: 2 * c.mark }} class="justify-center">
        <Icon name="bot" size={CHAT.row.mark} color={going() ? INK.strong : INK.faint} />
      </View>
      <View
        testID={`subagent:${s().name}`}
        onPress={() => s().view && S.openBeside(w, view())}
        role="button"
        accessibilityLabel={`Open ${s().name}`}
        tooltip={<Hint label="Click to open, drag to split" />}
        dragValue={{ view: view() }}
        dragPreview={<DragPill icon="bot" label={s().name} />}
        style={{
          flex: 1,
          minWidth: 0,
          paddingHorizontal: CHAT.card.text,
          paddingVertical: c.pad,
          gap: SPACE.line / 2,
          borderRadius: CHAT.card.radius,
          borderCurve: "continuous",
          ...edged(),
          backgroundColor: over(0.45),
        }}
        hoverStyle={{ backgroundColor: over(0.9) }}
        activeStyle={{ backgroundColor: over(0.2) }}
      >
        <View style={{ height: c.line, gap: z(8) }} class="flex-row items-center">
          <Text style={{ flexShrink: 0, fontSize: CHAT.small, fontWeight: "600", color: INK.text }}>{s().name}</Text>
          <Text style={{ numberOfLines: 1, flex: 1, fontSize: CHAT.small, color: INK.quiet }}>{oneLine(s().task)}</Text>
          <Text style={{ fontVariant: ["tabular-nums"], fontSize: CHAT.figure, color: INK.faint }}>
            {going() ? running() : duration(s().ms ?? 0)}
          </Text>
        </View>
        <If
          when={going()}
          else={<Text style={{ numberOfLines: 2, fontSize: CHAT.small, lineHeight: c.line, color: INK.strong }}>{s().result ?? "Stopped"}</Text>}
        >
          <View style={{ height: c.line }} class="flex-row items-center">
            <Glint text={s().doing ?? (s().view ? "Working" : "Starting")} />
          </View>
        </If>
      </View>
    </View>
  );
}
