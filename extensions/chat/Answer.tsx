// An answer (docs/typography.md): it is revealed evenly while it streams, and selected text can be quoted.

import { batch, computed, createMotion, effect, type JSX, Overlay, signal, Text, untracked, View } from "nsh";
import { TextView } from "nsh/base";
import { SPRING_PHYSICS, z } from "tau/lines";
import { CHAT, CONTROL, INK, PACE, RAISED, SPACE } from "tau/look";
import { asShown, type StepOf, streamed, wholeWords } from "tau/transcript";
import { Icon } from "tau/ui";
import * as S from "tau/workspace";
import { copyLink } from "./actions";
import { AnswerBody } from "./contract";
import { writing as fieldOf } from "./Field";
import { marksOf } from "./find";
import { isCaughtUp } from "./home";
import { openLink } from "./links";
import { hereIn, marksIn, Spot, standsAt } from "./Marks";

export const PARTS = {
  root: "text-ink",
  heading: "font-semibold",
  strong: "font-semibold",
  code: "bg-shade/[0.05] dark:bg-shade/[0.1] rounded-[4px]",
  codeBlock: "border-0 bg-shade/[0.035]",
  table: "self-start max-w-full",
  tableGrid: "border-0",
  tableRow: "border-0",
  tableHead: "border-0 bg-transparent",
  taskMarker: "-translate-y-[1.5px]",
  tableCell: "border-0 border-b border-shade/[0.08] dark:border-shade/[0.1] pl-0 tabular-nums",
  tableHeaderCell: "whitespace-nowrap bg-transparent border-shade/[0.08] dark:border-shade/[0.1] font-medium text-quiet",
  blockquote: "text-soft",
  link: "text-brand no-underline",
  searchMatch: "bg-[#ffcc00]/30",
  currentSearchMatch: "bg-[#ffb300]/60",
};

export const sizes = () => {
  const heading = (size: number, above = 20) => ({ fontSize: z(size), lineHeight: z(size * 1.35), marginTop: z(above), marginBottom: z(6) });
  return {
    root: { fontSize: CHAT.text, lineHeight: CHAT.line },
    heading1: heading(19),
    heading2: heading(16.5),
    heading3: heading(15),
    heading4: heading(13.5, 16),
    heading5: heading(13.5, 16),
    heading6: heading(13.5, 16),
    code: { fontSize: z(12.5) },
    codeBlock: { borderRadius: CHAT.card.radius },
    codeBlockCode: { fontSize: CHAT.code, lineHeight: z(18) },
    tableCell: { fontSize: z(13), lineHeight: z(18), paddingRight: z(28), paddingVertical: z(6) },
    tableHeaderCell: { fontSize: CHAT.figure, paddingBottom: z(5) },
  };
};

export const PLAIN = Object.fromEntries(Object.entries(PARTS).filter(([part]) => part !== "root" && part !== "link" && part !== "blockquote"));
export const inked = (ink?: string) => (ink ? { ...sizes(), root: { ...sizes().root, color: ink }, link: { color: ink, textDecorationLine: "underline" as const } } : sizes());

const toLeft = (text: string) => /^\P{L}*[\p{Script=Arabic}\p{Script=Hebrew}\p{Script=Syriac}\p{Script=Thaana}]/u.test(text);

export const plainOf = (markdown: string) => TextView.plainText(TextView.parse(markdown));

/** Answers that stream side by side move in one step: each step lays out and draws the window. */
const beats = new Set<() => void>();
let beating: ReturnType<typeof setInterval> | undefined;
let odd = false;
function beat(f: () => void) {
  beats.add(f);
  beating ??= setInterval(() => {
    odd = !odd;
    batch(() => beats.forEach((f) => f()));
  }, 16);
  return () => {
    beats.delete(f);
    if (beats.size) return;
    clearInterval(beating);
    beating = undefined;
  };
}

/** What finished answers are drawn from, as each is drawn again whenever its tab is shown. */
const finished = new WeakMap<StepOf<"text">, string>();

/** How much of each streaming answer has been revealed, so that it does not start over when the list recreates its row.
 * See docs/streaming.md. */
const written = new Map<string, number>();
export function Answer(props: { answer: StepOf<"text">; view: string; pane: string; children: JSX.Element }) {
  const w = S.here();
  const full = () => props.answer.markdown;
  const live = untracked(() => !!props.answer.streaming);
  const watched = () => untracked(() => isCaughtUp(props.view));
  const shown = signal(live && watched() ? (written.get(untracked(() => props.answer.id)) ?? 0) : untracked(() => full().length));
  /** `room` is animated. It is null once the answer is complete, which then has its natural height. */
  const height = signal(0);
  const read = streamed();
  const room = signal<number | null>(live && untracked(shown) === 0 ? 0 : null);
  let resting: (() => void) | undefined;
  let last = 0;
  const rest = () => {
    resting?.();
    resting = undefined;
  };
  const tick = () => {
    // Text needs only every other frame.
    if (odd && room() === height() && full().length > shown()) return;
    const t = Date.now();
    const dt = Math.min(50, t - last);
    last = t;
    const left = full().length - shown();
    const { spread, floor, room: ease } = PACE.reveal;
    batch(() => {
      if (left > 0) {
        shown.set(shown() + Math.min(left, Math.max(Math.ceil((left * dt) / spread), Math.ceil((floor * dt) / 1000))));
        written.set(props.answer.id, shown());
      }
      const more = height() - (room() ?? height());
      room.set(more > 0.5 ? room()! + more * (1 - Math.exp(-dt / ease)) : height());
      if (left <= 0 && more <= 0.5) {
        if (!props.answer.streaming) {
          room.set(null);
          written.delete(props.answer.id);
        }
        rest();
      }
    });
  };
  effect(() => {
    if (full().length > untracked(shown) && !watched()) {
      rest();
      batch(() => (shown.set(full().length), room.set(null)));
      return;
    }
    if (full().length > untracked(shown) && untracked(room) === null) room.set(untracked(height) || null);
    const more = full().length > untracked(shown) || (untracked(room) !== null && (height() !== untracked(room) || !props.answer.streaming));
    if (more && !resting) {
      last = Date.now();
      resting = beat(tick);
    }
  });
  effect(() => rest);
  const writing = () => !!props.answer.streaming || shown() < full().length;
  const whole = () => {
    const { answer } = props;
    if (!finished.has(answer)) finished.set(answer, read(answer.markdown));
    return finished.get(answer)!;
  };
  // Counted without markup, as the text view does.
  const plain = computed(() => (writing() || !marksOf(props.pane).length ? "" : plainOf(asShown(full()))));
  const found = computed(() => marksIn(props.pane, plain()).map(([start, end]) => ({ start, end })));
  const here = () => standsAt(props.pane, props.answer.entry);
  const heads = () => /^#{1,6} /.test(full());
  const words = (onSelect: (e: Selection) => void, quote: () => void, p: { ink?: string }) => (
    <View style={{ marginTop: heads() ? z(-14) : 0, direction: toLeft(full()) ? "rtl" : "inherit" }}>
      <Spot pane={props.pane} of={untracked(() => props.answer.id)} text={plain()}>
        <TextView
          links="report"
          onLinkPress={(e) => openLink(e.url, w)}
          searchMatches={found()}
          currentSearchMatch={here() ? hereIn(props.pane, plain()) : null}
          markdown={writing() ? read(full().slice(0, wholeWords(full(), shown(), !!props.answer.streaming))) : whole()}
          options={{ streaming: writing() }}
          selectable
          classes={p.ink ? PLAIN : PARTS}
          styles={inked(p.ink)}
          codeBlockActions={[{ id: "copy", label: "Copy" }]}
          tableScrollbar={false}
          streamingCaret={<If when={writing()}><Caret /></If>}
          onSelectionChange={onSelect}
          contextMenu={[{ id: "copy" }, ...(selecting() ? [{ id: "quote", label: "Quote" }] : []), { id: "copyLink" }, ...(props.answer.entry === undefined ? [] : [{ id: "message", label: "Copy Message Link" }])]}
          onContextMenuSelect={(e) => (e.id === "quote" ? quote() : e.id === "message" && copyLink(props.view, props.answer.entry))}
        />
      </Spot>
    </View>
  );
  return (
    <>
    <View style={{ height: room() ?? undefined, overflow: room() === null ? "visible" : "hidden" }}>
      <View
        onLayout={(e) => height.set(e.bounds.size.height)}
        style={{ paddingTop: CHAT.space.answer, ...(room() === null ? {} : { position: "absolute", left: 0, right: 0, top: 0 }) }}
      >
        <Quotable view={props.view}>
          {(onSelect, quote) => (
            <AnswerBody text={props.answer.markdown} writing={writing()} chat={props.view} pane={props.pane} Words={(p) => words(onSelect, quote, p)} />
          )}
        </Quotable>
      </View>
    </View>
    {props.children}
    </>
  );
}

function Caret() {
  const pulse = createMotion({ enter: { duration: 1100, iterations: "infinite", easing: "easeInOut", frameRate: 60, keyframes: { opacity: [1, 0.25, 1], scale: [1, 0.8, 1] } } });
  return <View style={{ width: z(8), height: z(8), borderRadius: z(4), marginLeft: z(4), backgroundColor: INK.text, ...pulse.style }} />;
}

type Box = { origin: { x: number; y: number }; size: { width: number; height: number } };
type Selection = { text: string; pageBounds?: Box | null; dragging?: boolean };

/** While text is selected the keyboard stays with it, so that Copy works. */
export const selecting = signal(false);

/** Shows a Quote button over selected text. */
export function Quotable(props: { view: string; children: (onSelect: (e: Selection) => void, quote: () => void, words: () => string) => JSX.Element }) {
  const selected = signal<{ text: string; box: Box } | null>(null);
  let words = "";
  const onSelect = (e: Selection) => {
    if (e.text.trim()) words = e.text.trim();
    selecting.set(!!e.text);
    selected.set(e.text.trim() && e.pageBounds && !e.dragging ? { text: e.text, box: e.pageBounds } : null);
  };
  const quote = () => {
    fieldOf(props.view).quote(words);
    selected.set(null);
  };
  return (
    <View>
      {props.children(onSelect, quote, () => words)}
      <If when={selected()}>
        {(s) => (
          <Overlay anchor={s().box} placement="top" align="center" offset={8} margin={12} onCancel={() => selected.set(null)}>
            <QuotePill onPress={quote} />
          </Overlay>
        )}
      </If>
    </View>
  );
}

function QuotePill(props: { onPress: () => void }) {
  const rise = createMotion({ enter: { spring: SPRING_PHYSICS, keyframes: { opacity: [0, 1], scale: [0.9, 1], translateY: [4, 0] } } });
  return (
    <View
      onPress={props.onPress}
      role="button"
      accessibilityLabel="Quote"
      style={{ height: CONTROL.medium.height, paddingLeft: SPACE.text - 2, paddingRight: SPACE.text, gap: SPACE.near, borderRadius: CONTROL.medium.height / 2, ...RAISED.high, ...rise.style }}
      hoverStyle={{ backgroundColor: INK.raised }}
      activeStyle={{ opacity: 0.7 }}
      class="flex-row items-center"
    >
      <Icon name="quote" size={12} color={INK.accent} />
      <Text style={{ fontSize: 12.5, fontWeight: "500", color: INK.text }}>Quote</Text>
    </View>
  );
}
