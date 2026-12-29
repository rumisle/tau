import { cleanup, createMotion, effect, signal, untracked, View, type ViewRef } from "nsh";
import { say } from "../../notice";
import { isGone, stateOf } from "../../server/link";
import type { RichEditorRef } from "nsh/base";
import { Menu } from "nsh/desktop";
import { BUTTON, CHAT, CONTROL, EDGE, INK, LANDING, PACE, PRIMARY, QUIET, TONE } from "../../look";
import { pressed, z } from "../../zoom";
import { SPRING_PHYSICS } from "../../motion";
import * as C from "../../chat";
import { dragged, dropped } from "../drag";
import { hintOf, popup } from "../../commands";
import type { FileRef } from "../../files";
import { linkOf } from "../../chat";
import * as S from "../../state";
import * as X from "../../transcript";
import { Icon } from "../Icon";
import { Hint } from "../TitleBar";
import { Attached, attachPasted, attachText, pick } from "./Attach";
import { ContextRing } from "./Context";
import { draftOf, Field, giveBack, type Keys, stopRun } from "./Field";
import { Names } from "./Names";
import { ModelPicker } from "./ModelPicker";

/** Return sends, or steers while the agent works. Option-Return waits for the end of the run. Up in an empty field
 * takes back the newest waiting message. */
export function Composer(props: {
  view: string;
  focused: boolean;
  onSend: () => void;
  /** Set on a new tab. `send` returns false if nothing was sent, and the text stays. */
  page?: { placeholder: string; send: (text: string, files: FileRef[]) => Promise<boolean>; keys?: Pick<Keys, "up" | "down"> };
}) {
  const w = S.here();
  const view = untracked(() => props.view);
  const draft = draftOf(view);
  const box = signal<ViewRef | null>(null);
  const over = signal(false);
  const title = () => S.workspace().views[props.view]?.title ?? "";
  const running = () => !!X.runningTurn(props.view);
  const width = signal(CHAT.column);
  const hint = () => {
    const [verb, name] = [running() ? "Steer" : "Message", title()];
    const most = Math.floor(width() / z(9)) - verb.length - 4;
    return most < 8 ? verb : `${verb} ${name.length > most ? `${name.slice(0, most).trimEnd()}…` : name}`;
  };
  const takes = () => !!linkOf(props.view) && !channel();
  const channel = () => S.workspace().views[props.view]?.kind === "channel";
  const bare = () => draft.empty() && !draft.files().length;
  const send = (mode: X.Queued["mode"] = "steer") => {
    const text = draft.text();
    if (props.page) {
      if (bare()) return;
      // Put back if the server refuses it.
      const files = draft.takeFiles();
      draft.set("");
      void props.page.send(text, files).then((sent) => sent || giveBack(view, text, files));
    } else if (isGone(view)) {
      say(stateOf(view)!);
    } else if (!linkOf(view)) {
      // The session was reopened after its server was removed.
      say("This chat's server was removed");
    } else if (text || draft.files().length) {
      C.send(props.view, text, mode, draft.takeFiles());
      draft.set("");
      props.onSend();
    }
  };
  const stop = () => stopRun(props.view);
  let field: RichEditorRef | undefined;
  let unbind = () => {};
  const keys = () => {
    draft.long = takes() ? (text) => void attachText(props.view, text) : undefined;
    unbind();
    unbind = draft.bind({
      send,
      followUp: () => send("followUp"),
      up: () => {
        const last = X.transcriptOf(props.view).queue.at(-1);
        return !!last && draft.empty() && (takeBack(props.view, last), true);
      },
      ...props.page?.keys,
    });
  };
  keys();
  // The draft outlives this component, and would keep the whole chat in memory.
  cleanup(() => {
    draft.left(field);
    unbind();
    draft.long = undefined;
    // If the chat is open in two panes and one closes, the other takes the keyboard.
    setTimeout(() => {
      const t = S.tab(w);
      if (t.views[t.focus] === view && !popup()) draft.focus();
    }, 0);
  });
  effect(() => {
    if (props.focused && !popup()) {
      untracked(() => {
        keys();
        draft.focus(field);
      });
    }
  });
  const menu = (at: { x: number; y: number }) => {
    if (!running()) return;
    const off = bare();
    void Menu.popup(
      [
        { label: "Send at the Next Step", disabled: off, onSelect: () => send("steer") },
        { label: "Send When the Run Ends", shortcut: "alt+enter", disabled: off, onSelect: () => send("followUp") },
        { type: "separator" },
        { label: "Stop and Send", disabled: off, onSelect: () => (stop(), send()) },
      ],
      at,
    );
  };
  return (
    <View
      ref={(r) => box.set(r)}
      onLayout={(e) => width.set(e.bounds.size.width)}
      onPress={() => draft.focus(field)}
      // Dropping a chat inserts a link to it.
      canDrop={(v) => !!dragged(v).chat}
      onDragEnter={() => over.set(true)}
      onDragLeave={() => over.set(false)}
      onDrop={(e) => {
        over.set(false);
        const { view, chat } = dropped(e.value);
        draft.insert(`${view!.title} (${chat!.url}) `);
      }}
      style={{
        borderRadius: CHAT.composer.radius,
        borderCurve: "continuous",
        borderWidth: EDGE.width,
        ...(props.focused ? TONE.field.focused : TONE.field.unfocused),
        transitionProperty: "colors, boxShadow",
        transitionDuration: 150,
      }}
    >
      <If when={channel() ? draft.naming() : null}>{(at) => <Names view={props.view} draft={draft} query={at().query} over={box()} />}</If>
      <Attached view={props.view} files={draft.files()} onRemove={(f) => (draft.removeFile(f), setTimeout(() => draft.focus(field), 0))} />
      <View style={{ paddingLeft: CHAT.composer.text, paddingRight: channel() ? z(44) : CHAT.composer.text, paddingTop: z(11), paddingBottom: z(channel() ? 11 : 7) }}>
        <Field onFiles={(files, uris) => takes() && void attachPasted(props.view, files, uris)} draft={draft} testID={`composer:${props.view}`} placeholder={props.page?.placeholder ?? hint()} autoFocus={untracked(() => props.focused)} onFocus={() => (keys(), (draft.place = field))} onRef={(r) => (field = r)} />
      </View>
      <View style={{ height: button() + CHAT.composer.inset, paddingHorizontal: CHAT.composer.inset, paddingBottom: CHAT.composer.inset, gap: z(2), ...(channel() ? { position: "absolute", right: 0, bottom: z(1) } : {}) }} class="flex-row items-center">
        <If when={!channel()}>
        <View onPress={() => takes() && void pick(props.view)} role="button" accessibilityLabel="Attach" tooltip={<Hint label="Attach Files" />} style={{ width: button(), height: button(), borderRadius: button() / 2 }} hoverStyle={QUIET.hover} activeStyle={QUIET.held} class="items-center justify-center">
          <Icon name="plus" size={z(CONTROL.medium.icon)} color={INK.soft} />
        </View>
        <ModelPicker view={props.view} over={box()} />
        </If>
        <View class="flex-1" />
        <If when={!props.page && !channel()}>
          <ContextRing view={props.view} />
        </If>
        <SendButton mode={!bare() ? "send" : running() ? "stop" : "rest"} onPress={(mode) => (mode === "send" ? send() : mode === "stop" && stop(), draft.focus(field))} onMenu={menu} />
      </View>
      <If when={over()}>
        <View style={{ position: "absolute", left: 0, top: 0, right: 0, bottom: 0, borderRadius: CHAT.composer.radius, borderCurve: "continuous", ...LANDING.look, pointerEvents: "none" }} />
      </If>
    </View>
  );
}

export function takeBack(view: string, m: X.Queued) {
  C.takeBack(view, m);
  draftOf(view).focus();
}

const button = () => pressed(CONTROL.medium.height);

/** Send, or Stop while the agent works and the field is empty. The right-click menu chooses how to send. */
export function SendButton(props: { mode: "send" | "stop" | "rest"; onPress: (mode: "send" | "stop" | "rest") => void; onMenu?: (at: { x: number; y: number }) => void }) {
  const size = button;
  const over = signal(false);
  const full = createMotion({ initial: untracked(() => (props.mode !== "rest" ? {} : { opacity: 0, scale: 0.7 })) });
  const arrow = createMotion({ initial: untracked(() => (props.mode !== "stop" ? {} : { opacity: 0, scale: 0.4 })) });
  const square = createMotion({ initial: untracked(() => (props.mode === "stop" ? {} : { opacity: 0, scale: 0.4 })) });
  effect(() => {
    const acts = props.mode !== "rest";
    const stop = props.mode === "stop";
    full.play({ keyframes: { opacity: [acts ? 1 : 0], scale: [acts ? 1 : 0.7] }, spring: SPRING_PHYSICS });
    arrow.play({ keyframes: { opacity: [stop ? 0 : 1], scale: [stop ? 0.4 : 1] }, spring: SPRING_PHYSICS });
    square.play({ keyframes: { opacity: [stop ? 1 : 0], scale: [stop ? 1 : 0.4] }, spring: SPRING_PHYSICS });
  });
  return (
    <View
      onPress={() => props.onPress(props.mode)}
      onMouseEnter={() => over.set(true)}
      onMouseLeave={() => over.set(false)}
      onContextMenu={(e) => props.onMenu?.(e.pagePosition)}
      role="button"
      accessibilityLabel={props.mode === "stop" ? "Stop" : "Send"}
      tooltip={props.mode === "stop" ? <Hint label="Stop" keys={hintOf("Stop")} /> : <Hint label="Send" keys="↩" />}
      style={{ width: size(), height: size(), borderRadius: size() / 2, backgroundColor: BUTTON.rest }}
      class="items-center justify-center"
    >
      <View style={{ opacity: props.mode === "rest" ? 1 : 0, ...PACE.fades }}>
        <Icon name="send" size={z(CONTROL.medium.icon)} color={INK.faint} />
      </View>
      <View style={{ position: "absolute", width: size(), height: size(), borderRadius: size() / 2, backgroundColor: over() ? PRIMARY.hover.backgroundColor : PRIMARY.rest, ...full.style }} class="items-center justify-center">
        <View style={arrow.style}>
          <Icon name="send" size={z(CONTROL.medium.icon)} color={INK.on} />
        </View>
        <View style={{ position: "absolute", width: z(10), height: z(10), borderRadius: z(2.5), backgroundColor: INK.on, ...square.style }} />
      </View>
    </View>
  );
}
