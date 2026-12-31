// The rows of a turn: the message, its answer, and how it went. Messages can be edited in place
// (docs/edits-and-forks.md).

import { Clipboard, createMotion, effect, type JSX, signal, Text, untracked, View } from "nsh";
import { Menu } from "nsh/desktop";
import { all, openSettings, say } from "tau";
import { arrival, CopyButton, duration, Hint, IconButton, pressed, SPRING_PHYSICS, z } from "tau/lines";
import { BUTTON, CHAT, CONTROL, EDGE, INK, PACE, QUIET, RADIUS, TONE } from "tau/look";
import * as M from "tau/models";
import { faded, thin } from "tau/theme";
import type { Row, RowOf } from "tau/transcript";
import * as X from "tau/transcript";
import { Icon } from "tau/ui";
import * as S from "tau/workspace";
import * as C from "./actions";
import { Attached, attachPasted } from "./Attach";
import { Answer, Quotable, selecting } from "./Answer";
import { CompactionView } from "./Compaction";
import { asCard } from "./cards";
import { SendButton, takeBack } from "./Composer";
import { type Answer as Said, AnswerFoot, beside, Bubble as BubblePart, foot as footSlot, type Bubbled, type Message, OwnStep, stepViews, toolCards, WorkLine } from "./contract";
import { beginEdit, draftOf, edit, edited, editing, edits, Field } from "./Field";
import type { FileRef } from "./file";
import { Files } from "./Files";
import { openLink } from "./links";
import { runningTurn, transcriptOf } from "./live";
import { Marked, Spot, standsAt } from "./Marks";
import { linked, markdown, parse } from "./quotes";
import { ends } from "./reading";
import { NoticeRow } from "./Work";

export function endEdit(view: string) {
  const draft = edits.get(view)?.draft;
  edit(view, undefined);
  return draft;
}
/** Escape is pressed easily, and what was rewritten can be long. */
function cancelEdit(view: string, turn: string, was: string) {
  const draft = endEdit(view);
  if (!draft?.words() || draft.words().trim() === was.trim()) return;
  say("Your edit was discarded", 8000, {
    label: "Undo",
    run: () => {
      beginEdit(view, turn, draft.words(), draft.files());
      edit(view, turn);
    },
  });
}

const asRow = <K extends Row["kind"]>(r: Row, kind: K) => (r.kind === kind ? (r as RowOf<K>) : undefined);
const asStep = <K extends X.Step["kind"]>(r: Row, kind: K) => (r.kind === "own" && r.step.kind === kind ? (r.step as X.StepOf<K>) : undefined);

export function TurnRow(props: { row: Row; view: string; pane: string; last: boolean; hovered: boolean }) {
  /** What stands on its own and is not drawn here. */
  const other = () => (props.row.kind === "own" && !["text", "steer", "files", "compaction", "card"].includes(props.row.step.kind) ? props.row.step : undefined);
  const dim = () => props.row.kind !== "opener" && editing()[props.view] === props.row.of;
  // The space is reserved from the first word, so nothing moves when it appears.
  const foot = (turn: () => X.Turn) => (
    <View style={{ height: z(26), marginTop: z(6) }}>
      <If when={turn().ended}>{(ended) => <Foot turn={turn()} ended={ended()} view={props.view} hovered={props.hovered} />}</If>
    </View>
  );
  return (
    <View style={{ opacity: dim() ? 0.35 : 1, pointerEvents: dim() ? "none" : "auto", ...PACE.fades }}>
      <If when={asRow(props.row, "opener")}>
        {(o) => (
          <>
            <If when={o().turn.user}>{(user) => <UserView turn={o().turn} user={user()} view={props.view} pane={props.pane} />}</If>
            <If when={o().turn.notice}>{(notice) => <NoticeRow id={untracked(() => o().turn.id)} notice={notice()} pane={props.pane} />}</If>
          </>
        )}
      </If>
      <If when={asRow(props.row, "run")}>{(run) => <WorkLine steps={run().steps} going={run().going} pane={props.pane} retry={run().retry} />}</If>
      <If when={asStep(props.row, "text")}>
        {(step) => (
          <Answer answer={step()} view={props.view} pane={props.pane}>
            <If when={asRow(props.row, "own")?.foot}>{(turn) => foot(turn)}</If>
          </Answer>
        )}
      </If>
      <If when={asStep(props.row, "steer")}>{(step) => <Steer step={step()} view={props.view} pane={props.pane} />}</If>
      <If when={asStep(props.row, "files")}>
        {(step) => (
          <View style={{ paddingTop: CHAT.space.answer }}>
            <Files files={step().files} view={props.view} width={480} />
          </View>
        )}
      </If>
      <If when={asCard(props.row.kind === "own" ? props.row.step : undefined)}>
        {(card) => (
          <View style={{ paddingTop: CHAT.space.work }}>
            <Each of={all(toolCards).filter((c) => c.tool === card().call.tool)}>{(c) => untracked(c).Draw({ get call() { return card().call; } })}</Each>
          </View>
        )}
      </If>
      <If when={other()}>
        {(step) => (
          <View style={{ paddingTop: CHAT.space.work }}>
            <Each of={[all(stepViews).find((v) => v.kind === step().kind)]} key={(v) => v}>{(v) => { const View = untracked(v)?.Draw ?? OwnStep; return <View step={step()} />; }}</Each>
          </View>
        )}
      </If>
      <If when={asStep(props.row, "compaction")}>
        {(step) => (
          <View style={{ paddingVertical: CHAT.space.work }}>
            <CompactionView item={step().item} view={props.view} pane={props.pane} />
          </View>
        )}
      </If>
      <If when={asRow(props.row, "end")}>
        {(end) => (
          <>
            <If when={end().turn.failure}>
              {(failure) => <Failure failure={failure()} view={props.view} onRetry={props.last && !runningTurn(props.view) ? () => C.retry(props.view) : undefined} />}
            </If>
            <If when={end().turn.ended && !end().turn.ended!.none && !end().turn.failure}>{foot(() => end().turn)}</If>
          </>
        )}
      </If>
    </View>
  );
}

function Steer(props: { step: X.StepOf<"steer">; view: string; pane: string }) {
  const hovered = signal(false);
  const step = () => props.step;
  return (
    <View onMouseEnter={() => hovered.set(true)} onMouseLeave={() => hovered.set(false)} style={{ paddingTop: CHAT.space.steer }}>
      <Bubble id={step().id} text={step().text} files={step().files} entry={step().entry} time={step().time} view={props.view} pane={props.pane} />
      <Meta shown={hovered()} time={step().time} delivery="delivered">
        <CopyButton label="Copy Message" text={() => markdown(step().text)} />
      </Meta>
    </View>
  );
}

function UserView(props: { turn: X.Turn; user: X.UserMessage; view: string; pane: string }) {
  const w = S.here();
  const hovered = signal(false);
  const id = untracked(() => props.turn.id);
  const text = () => props.user.text;
  const versions = () => props.turn.versions;
  const refused = () => typeof props.user.delivery === "object";
  const sending = () => props.user.delivery === "sending";
  const menu = (at: { x: number; y: number }) =>
    void Menu.popup(
      [
        ...(refused() ? [{ label: "Send Again", onSelect: () => C.resend(props.view, id) }] : []),
        { label: "Edit", disabled: sending(), onSelect: () => edit(props.view, id) },
        { label: "Copy", onSelect: () => copyText(markdown(text())) },
        ...(props.turn.entry === undefined ? [] : [{ label: "Copy Message Link", onSelect: () => C.copyLink(props.view, props.turn.entry) }]),
        { type: "separator" },
        refused() ? { label: "Delete", onSelect: () => C.discard(props.view, id) } : { label: "Fork from Here", disabled: sending(), onSelect: () => void C.fork(w, props.view, props.turn) },
      ],
      at,
    ).then(() => hovered.set(false));
  return (
    <If
      when={editing()[props.view] === id}
      else={
        <View onContextMenu={(e) => menu(e.pagePosition)} onMouseEnter={() => hovered.set(true)} onMouseLeave={() => hovered.set(false)}>
          <Bubble id={id} text={text()} files={props.user.files} entry={props.turn.entry} time={props.user.time} view={props.view} pane={props.pane} rises onMenu={menu} />
          <Meta shown={hovered()} time={props.user.time} delivery={props.user.delivery} onFailed={menu} edited={(versions()?.shown ?? 0) > 0}>
            <View class="flex-row items-center">
              <CopyButton label="Copy Message" text={() => markdown(text())} />
              <IconButton icon="pencil" label="Edit" disabled={sending()} onPress={() => edit(props.view, id)} />
              <If when={versions()}>
                {(v) => (
                  <View class="flex-row items-center">
                    <IconButton icon="chevronLeft" label="Earlier Version" disabled={v().shown === 0} onPress={() => C.showVersion(props.view, props.turn, v().shown - 1)} />
                    <Text style={{ fontVariant: ["tabular-nums"], fontSize: z(11), color: INK.quiet }}>{`${v().shown + 1} of ${v().count}`}</Text>
                    <IconButton icon="chevron" label="Later Version" disabled={v().shown === v().count - 1} onPress={() => C.showVersion(props.view, props.turn, v().shown + 1)} />
                  </View>
                )}
              </If>
            </View>
          </Meta>
        </View>
      }
    >
      <Editor turn={id} text={untracked(text)} files={untracked(() => props.user.files)} view={props.view} onCancel={() => cancelEdit(props.view, id, untracked(text))} onSend={(t, files) => (edit(props.view, undefined), void C.editMessage(w, props.view, props.turn, t, files), setTimeout(() => ends.get(untracked(() => props.pane))?.(), 60))} />
    </If>
  );
}

const copyText = (text: string) => void Clipboard.writeText(text);

function Editor(props: { turn: string; text: string; files?: FileRef[]; view: string; onCancel: () => void; onSend: (text: string, files: FileRef[]) => void }) {
  const { view, turn } = untracked(() => ({ view: props.view, turn: props.turn }));
  const begun = edits.get(view);
  const draft = begun?.turn === turn ? begun.draft : beginEdit(view, turn, untracked(() => props.text), untracked(() => props.files)?.filter((f) => f.id || f.path));
  edited.set(view, draft);
  let unbind = () => {};
  effect(() => () => {
    if (edited.get(view) === draft) edited.delete(view);
    unbind();
  });
  const close = (f: () => void) => {
    f();
    draftOf(props.view).focus();
  };
  const send = () => {
    const text = draft.text();
    if (text || draft.files().length) close(() => props.onSend(text, draft.files()));
  };
  const bind = () => {
    unbind();
    unbind = draft.bind({ send, escape: () => (close(props.onCancel), true) });
  };
  bind();
  draft.focus();
  const open = createMotion({ enter: { spring: SPRING_PHYSICS, keyframes: { opacity: [0, 1], scale: [0.985, 1] } } });
  return (
    <View
      style={{ borderRadius: CHAT.composer.radius, borderCurve: "continuous", borderWidth: EDGE.width, ...TONE.field.focused, ...open.style }}
    >
      <Attached view={props.view} files={draft.files()} onRemove={(f) => (draft.files.set(draft.files().filter((x) => x !== f)), setTimeout(() => draft.focus(), 0))} />
      <View style={{ paddingHorizontal: CHAT.composer.text, paddingTop: z(11), paddingBottom: z(7) }}>
        <Field onFiles={(files, uris) => void attachPasted(view, files, uris)} draft={draft} onFocus={bind} testID="edit" placeholder="Edit message" autoFocus />
      </View>
      <View style={{ height: pressed(CONTROL.medium.height) + CHAT.composer.inset, paddingLeft: CHAT.composer.text, paddingRight: CHAT.composer.inset, paddingBottom: CHAT.composer.inset, gap: z(8) }} class="flex-row items-center">
        <Text style={{ flex: 1, numberOfLines: 1, fontSize: CHAT.small, color: INK.quiet }}>{C.opensBeside(props.view, turn) ? "Opens as a new chat beside" : "Saves as a new version"}</Text>
        <View
          onPress={() => close(props.onCancel)}
          role="button"
          accessibilityLabel="Cancel"
          tooltip={<Hint label="Cancel" keys="esc" />}
          style={{ height: z(28), paddingHorizontal: z(12), borderRadius: z(14) }}
          hoverStyle={QUIET.hover}
          activeStyle={QUIET.held}
          class="justify-center"
        >
          <Text style={{ fontSize: z(12.5), color: INK.soft }}>Cancel</Text>
        </View>
        <SendButton mode={draft.empty() && !draft.files().length ? "rest" : "send"} onPress={(mode) => mode === "send" && send()} />
      </View>
    </View>
  );
}

export function Bubble(props: { id: string; text: string; files?: FileRef[]; entry?: number; time?: string; view: string; pane: string; rises?: boolean; ghost?: boolean; onMenu?: (at: { x: number; y: number }) => void }) {
  const { ghost, rises, id } = untracked(() => ({ ghost: props.ghost, rises: props.rises, id: props.id }));
  const motion = arrival(id, rises || ghost ? { translateY: [CHAT.rise, 0], scale: [0.97, 1] } : {});
  const message = (): Message => ({ text: markdown(props.text), time: props.time ?? "" });
  const Words = (p: { ink?: string }) => <BubbleWords raw={props.text} entry={props.entry} pane={props.pane} ghost={ghost} ink={p.ink} />;
  return (
    <View style={motion} class="flex-row justify-end">
      <View style={{ maxWidth: "78%", gap: z(4) }} class="items-end">
        <If when={props.files?.length ? props.files : undefined}>{(files) => <Files files={files()} view={props.view} end />}</If>
        <If when={props.text.trim()}>
          <View style={{ gap: z(8), maxWidth: "100%" }} class="flex-row items-center justify-end">
            <Each of={all(beside)}>{(words) => <Text style={{ fontSize: CHAT.tiny, color: INK.faint }}>{words()(message())}</Text>}</Each>
            <View style={{ flexShrink: 1, minWidth: 0 }}>
              <Spot pane={props.pane} of={id} text={props.text}>
                <Quotable view={props.view}>
                  {(onSelect, quote, words) => (
                    <View
                      selectable
                      onSelectionChange={onSelect}
                      // Right-clicking text opens our menu, not the system's.
                      onContextMenu={(e) =>
                        selecting()
                          ? void Menu.popup([{ label: "Copy", onSelect: () => copyText(words()) }, { label: "Quote", onSelect: quote }], e.pagePosition)
                          : props.onMenu?.(e.pagePosition)
                      }
                    >
                      <BubblePart text={message().text} time={props.time ?? ""} id={id} entry={props.entry} chat={props.view} pane={props.pane} ghost={ghost} Words={Words} />
                    </View>
                  )}
                </Quotable>
              </Spot>
            </View>
          </View>
        </If>
      </View>
    </View>
  );
}

/** The words, as they were written: with what is quoted, links, and the marks of a search. */
function BubbleWords(props: { raw: string; entry?: number; pane: string; ghost?: boolean; ink?: string }) {
  const w = S.here();
  const ink = () => props.ink ?? (props.ghost ? INK.soft : INK.text);
  const face = () => ({ fontSize: CHAT.text, lineHeight: CHAT.line });
  const here = () => standsAt(props.pane, props.entry);
  return (
    <View style={{ gap: z(6) }}>
      <Each of={parse(props.raw)} key={(_, i) => `${i}`}>
        {(block) => {
          const b = block();
          return b.kind === "quote" ? (
            <View style={{ borderLeftWidth: 2.5, borderColor: props.ink ? faded(props.ink, 0.6) : TONE.quote.bar, borderRadius: z(RADIUS.box), backgroundColor: props.ink ? faded(props.ink, 0.14) : TONE.quote.ground, paddingLeft: z(8), paddingRight: z(10), paddingVertical: z(4) }}>
              <Text style={{ ...face(), fontSize: CHAT.text - z(0.5), color: props.ink ?? INK.strong }}>
                <Marked pane={props.pane} text={b.lines.join("\n")} here={here()} ink={props.ink} />
              </Text>
            </View>
          ) : (
            <Text style={{ ...face(), color: ink() }}>
              <Each of={b.lines.flatMap((l, i) => [...(i ? [{ text: "\n", quoted: false }] : []), ...l])} key={(_, i) => `${i}`}>
                {(s) => (
                  <Text style={{ backgroundColor: !s().quoted ? undefined : props.ink ? faded(props.ink, 0.2) : TONE.quote.words }}>
                    <Each of={linked(s().text)} key={(_, i) => `${i}`}>
                      {(p) => (
                        <Text style={{ color: p().url && !props.ink ? INK.accent : undefined, textDecorationLine: p().url && props.ink ? "underline" : undefined }} onPress={p().url ? () => openLink(p().url!, w) : undefined}>
                          <Marked pane={props.pane} text={p().text} here={here()} ink={props.ink} />
                        </Text>
                      )}
                    </Each>
                  </Text>
                )}
              </Each>
            </Text>
          );
        }}
      </Each>
    </View>
  );
}

/** The bubble, unless another extension draws one: in the theme's accent. */
export const OwnBubble = (props: Bubbled) => {
  const ghost = untracked(() => props.ghost);
  return (
    <View
      style={{
        paddingHorizontal: CHAT.bubble.text - (ghost ? 1 : 0),
        paddingVertical: CHAT.bubble.above - (ghost ? 1 : 0),
        borderRadius: CHAT.bubble.radius,
        borderCurve: "continuous",
        backgroundColor: ghost ? "transparent" : INK.accent,
        borderWidth: ghost ? 1 : 0,
        borderColor: TONE.ghost,
      }}
    >
      <props.Words ink={ghost ? undefined : INK.on} />
    </View>
  );
};

function Meta(props: { shown: boolean; time: string; delivery: X.Delivery; edited?: boolean; onFailed?: (at: { x: number; y: number }) => void; children?: JSX.Element }) {
  const failed = () => (typeof props.delivery === "object" ? props.delivery.failed : undefined);
  return (
    <View style={{ height: CHAT.meta.height, marginTop: CHAT.meta.gap, gap: z(4) }} class="flex-row items-center justify-end">
      <View style={{ opacity: props.shown ? 1 : 0, pointerEvents: props.shown ? "auto" : "none", gap: z(4), ...PACE.fades }} class="flex-row items-center">
        {props.children}
        <Text style={{ fontVariant: ["tabular-nums"], fontSize: z(11), color: INK.faint }}>{props.edited ? `edited ${props.time}` : props.time}</Text>
      </View>
      <If when={failed()} else={<Status sending={props.delivery === "sending"} shown={props.shown} />}>
        {(why) => (
          <View role="button" hitSlop={6} onPress={(e) => props.onFailed?.(e.pagePosition)} tooltip={<Hint label={why()} />} accessibilityLabel="Not Sent">
            <Icon name="alert" size={z(13)} color={INK.bad} />
          </View>
        )}
      </If>
    </View>
  );
}

function Status(props: { sending: boolean; shown: boolean }) {
  const swap = createMotion();
  let was = untracked(() => props.sending);
  effect(() => {
    if (was && !props.sending) {
      swap.play({ keyframes: { opacity: [0, 1], scale: [0.6, 1] }, spring: SPRING_PHYSICS });
    }
    was = props.sending;
  });
  return (
    <View style={{ width: z(15), ...swap.style }} class="items-center">
      <View style={{ opacity: props.sending || props.shown ? 1 : 0, ...PACE.fades }}>
      <Icon name={props.sending ? "clock" : "checks"} size={z(props.sending ? 11 : 13)} color={INK.faint} />
      </View>
    </View>
  );
}

/** The buttons always have their space, and only fade in. */
const FACE = () => ({ fontVariant: ["tabular-nums" as const], fontSize: CHAT.tiny, color: INK.faint });
function Foot(props: { turn: X.Turn; ended: NonNullable<X.Turn["ended"]>; view: string; hovered: boolean }) {
  const w = S.here();
  const e = () => props.ended;
  /** Only a model other than the one the chat uses now. */
  const other = () => (e().model && M.chosen(props.view) && e().model !== M.refOf(M.choiceOf(props.view).model) ? e().model : undefined);
  const speed = () =>
    [other() && (M.offered().find((m) => M.refOf(m) === other())?.name ?? M.spoken(other()!.split("/").pop()!)), e().firstToken !== undefined && `ttft ${e().firstToken!.toFixed(1)}s`, e().tokensPerSecond !== undefined && `${e().tokensPerSecond} tok/s`].filter(Boolean).join(", ");
  const said = (): Said => ({ text: X.answerOf(props.turn)?.markdown.trim() ?? "", seconds: e().seconds });
  const come = arrival(untracked(() => X.endOf(props.turn.id)), {});
  return (
    <View style={{ flex: 1, ...come }}>
      <AnswerFoot
        answer={said()}
        hovered={props.hovered}
        worked={e().seconds === undefined ? "stopped" : `${e().stopped ? "stopped after" : "worked for"} ${duration(e().seconds! * 1000)}`}
        speed={speed()}
        time={e().at}
        Notes={() => (
          <Each of={all(footSlot).filter((f) => f.label(said()))}>
            {(f) => <Text onPress={f().onPress && (() => f().onPress!(said()))} style={{ ...FACE(), marginLeft: z(8), color: f().onPress ? INK.accent : INK.faint }}>{f().label(said())}</Text>}
          </Each>
        )}
        Copy={() => (
          <If when={X.answerOf(props.turn)}>
            <CopyButton label="Copy Answer" text={() => X.answerOf(props.turn)?.markdown.trim() ?? ""} />
          </If>
        )}
        Fork={() => <IconButton icon="branch" label="Fork from Here" onPress={() => void C.fork(w, props.view, props.turn)} />}
      />
    </View>
  );
}

export function OwnFoot(props: Parameters<typeof AnswerFoot>[0]) {
  const shows = () => ({ opacity: props.hovered ? 1 : 0, ...PACE.fades });
  return (
    <View class="flex-1 flex-row items-center">
      <Text style={FACE()}>{props.worked}</Text>
      <Text style={{ ...FACE(), ...shows(), numberOfLines: 1, flexShrink: 1 }}>{props.speed ? `, ${props.speed}` : ""}</Text>
      <props.Notes />
      <View class="flex-1" />
      <View style={{ marginRight: z(6), ...shows() }} class="flex-row items-center">
        <props.Copy />
        <props.Fork />
      </View>
      <Text style={{ ...FACE(), ...shows() }}>{props.time}</Text>
    </View>
  );
}

/** The account was rejected, so retrying alone would not help. */
const wantsAccount = (detail: string) => /\b(401|403)\b|api.?key|not configured|unauthori[sz]ed|authentication/i.test(detail);

function Failure(props: { failure: NonNullable<X.Turn["failure"]>; view: string; onRetry?: () => void }) {
  const button = (label: string, icon: "retry" | "users", run: () => void) => (
    <View
      onPress={run}
      role="button"
      accessibilityLabel={label}
      style={{ height: z(28), paddingHorizontal: z(12), borderRadius: z(14), gap: z(6), backgroundColor: BUTTON.rest }}
      hoverStyle={BUTTON.hover}
      activeStyle={BUTTON.held}
      class="flex-row items-center"
    >
      <Icon name={icon} size={z(CONTROL.small.icon)} color={INK.text} />
      <Text style={{ fontSize: z(12.5), fontWeight: "500", color: INK.text }}>{label}</Text>
    </View>
  );
  const accounts = () => openSettings("accounts");
  return (
    <View
      style={{ marginTop: CHAT.space.answer, paddingLeft: CHAT.card.icon, paddingRight: z(10), paddingVertical: z(10), gap: z(10), borderRadius: CHAT.card.radius, borderCurve: "continuous", backgroundColor: thin("bad", 0.08) }}
      class="flex-row items-center"
    >
      <Icon name="alert" size={z(15)} color={INK.bad} />
      <View style={{ flex: 1, gap: 1 }}>
        <Text style={{ fontSize: z(13), fontWeight: "500", color: INK.text }}>{props.failure.reason}</Text>
        <Text style={{ fontSize: CHAT.small, color: INK.quiet }}>{props.failure.detail}</Text>
      </View>
      <If when={props.onRetry && wantsAccount(props.failure.detail)}>{button("Accounts…", "users", accounts)}</If>
      <If when={props.onRetry}>{button("Retry", "retry", () => props.onRetry?.())}</If>
    </View>
  );
}

export function Waiting(props: { view: string; pane: string }) {
  return (
    <View>
      <Each of={transcriptOf(props.view).queue} key={(m) => m.id}>
        {(m) => <WaitingOne view={props.view} pane={props.pane} message={m()} />}
      </Each>
    </View>
  );
}

function WaitingOne(props: { view: string; pane: string; message: X.Queued }) {
  const m = () => props.message;
  const actions = (at: { x: number; y: number }) =>
    void Menu.popup(
      [
        { label: "Edit", onSelect: () => takeBack(props.view, m()) },
        { label: m().mode === "steer" ? "Send When the Run Ends" : "Send at the Next Step", onSelect: () => C.toggleMode(props.view, m()) },
        { label: "Send Now", onSelect: () => C.sendNow(props.view, m()) },
        { type: "separator" },
        { label: "Delete", onSelect: () => C.unqueue(props.view, m()) },
      ],
      at,
    );
  return (
    <View style={{ paddingTop: CHAT.space.steer }} onContextMenu={(e) => actions(e.pagePosition)}>
      <Bubble id={m().id} text={m().text} files={m().files} view={props.view} pane={props.pane} ghost onMenu={actions} />
      <View style={{ height: CHAT.meta.height, marginTop: CHAT.meta.gap, marginRight: z(-8) }} class="flex-row items-center justify-end">
        <View
          onPress={(e) => actions(e.pagePosition)}
          role="button"
          style={{ height: z(24), paddingHorizontal: z(8), borderRadius: z(12), gap: z(4) }}
          hoverStyle={QUIET.hover}
          activeStyle={QUIET.held}
          class="flex-row items-center"
        >
          <Text style={{ fontSize: z(11), color: INK.quiet }}>{m().mode === "steer" ? "at the next step" : "when the run ends"}</Text>
          <View style={{ width: z(13) }} class="items-center">
            <Icon name={m().held ? "check" : "clock"} size={z(m().held ? 13 : 11)} color={INK.faint} />
          </View>
        </View>
      </View>
    </View>
  );
}
