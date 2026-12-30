import { createMotion, effect, keymap, signal, Text, untracked, View } from "nsh";
import { paneMenu } from "./Menus";
import { Chat } from "./chat/Chat";
import { Opener } from "./chat/Opener";
import { currentWindow, type WindowRef } from "nsh/desktop";
import { Hint } from "./TitleBar";
import { DROP, HEADER, INK, LANDING, OFF, PANE, QUIET, RADIUS, SIDE } from "../look";
import { DragPill } from "./Dragged";
import { Icon, type IconName, iconOf } from "./Icon";
import { SetupPage } from "./Setup";
import { pageOn } from "../setup";
import { SPRING_PHYSICS } from "../motion";
import type { Dir, Rect } from "../tree";
import { isArchived } from "../chat";
import { chatOf, titleOf } from "../server/link";
import * as S from "../state";
import { tint } from "../theme";
import { isRunning, runningTurn, transcriptOf } from "../transcript";
import { elapsed } from "./chat/parts";
import { type Dragged, dragged, dropped } from "./drag";
import { hintOf } from "../commands";

export type Zone = Dir | "swap";


const ENTER_OFFSET = 41;
const ENTER_FADE = 180;
const GHOST_FADE = 150;
const COVER = { out: 110, in: 180 };

/** Near an edge it is that side; in the middle, `swap` if allowed. */
export function zoneAt(x: number, y: number, w: number, h: number, swap = true): Zone {
  const sides: [Dir, number][] = [
    ["left", x / w],
    ["right", 1 - x / w],
    ["up", y / h],
    ["down", 1 - y / h],
  ];
  sides.sort((p, q) => p[1] - q[1]);
  return sides[0][1] < 0.25 || !swap ? sides[0][0] : "swap";
}

/** Tabs and subagents can only go beside a pane, not replace it. */
const zoneOf = (e: { value: unknown; x: number; y: number; width: number; height: number }) =>
  zoneAt(e.x, e.y, e.width, e.height, !!dragged(e.value).pane || !!dragged(e.value).chat);

function takes(w: string, id: string, v: Dragged) {
  if (v.tab) return v.tab !== S.tab(w).id && S.session(w).tabs.some((t) => t.id === v.tab);
  return v.pane ? v.pane !== id : !!v.view && (!v.chat || v.chat.host === S.session(w).host);
}
function land(w: string, id: string, v: Dragged, zone: Zone) {
  if (v.pane) return S.drop(w, v.pane, id, zone);
  if (v.tab) return zone !== "swap" && S.mergeTab(w, v.tab, zone, id);
  if (v.view) zone === "swap" ? S.openIn(w, v.view, id) : S.openAt(w, v.view, id, zone);
}

export function zoneRect(zone: Zone, w: number, h: number): Rect {
  switch (zone) {
    case "left":
      return { x: 0, y: 0, w: w / 2, h };
    case "right":
      return { x: w / 2, y: 0, w: w / 2, h };
    case "up":
      return { x: 0, y: 0, w, h: h / 2 };
    case "down":
      return { x: 0, y: h / 2, w, h: h / 2 };
    case "swap":
      return { x: 0, y: 0, w, h };
  }
}

function HeaderButton(props: { icon: IconName; label: string; keys?: string; onPress: () => void; disabled?: boolean; lit?: boolean; end?: boolean }) {
  const hovered = signal(false);
  return (
    <View
      onPress={props.onPress}
      disabled={props.disabled}
      onMouseEnter={() => hovered.set(true)}
      onMouseLeave={() => hovered.set(false)}
      role="button"
      accessibilityLabel={props.label}
      tooltip={<Hint label={props.label} keys={props.keys && hintOf(props.keys)} end={props.end} />}
      style={{
        width: HEADER.pitch,
        height: HEADER.pitch,
        borderRadius: HEADER.pitch / 2,
        backgroundColor: props.lit ? tint(0.12) : QUIET.rest,
      }}
      hoverStyle={props.lit ? { backgroundColor: tint(0.2) } : QUIET.hover}
      activeStyle={props.lit ? { backgroundColor: tint(0.28) } : QUIET.held}
      disabledStyle={OFF}
      class="items-center justify-center"
    >
      <Icon name={props.icon} size={HEADER.buttons} color={props.lit ? INK.accent : hovered() && !props.disabled ? INK.text : INK.icon} />
    </View>
  );
}

function Doing(props: { view: string }) {
  const since = () => {
    const { items } = transcriptOf(props.view);
    const last = items[items.length - 1];
    if (last?.kind === "compaction" && !last.done && !last.unused) return { what: "compacting", at: last.since };
    const turn = runningTurn(props.view);
    if (turn) return { what: "working", at: turn.started };
    const chat = chatOf(props.view);
    const helpers = chat?.link.helpers(chat.id) ?? [];
    if (!helpers.length) return undefined;
    const views = helpers.map((d) => chat!.link.view(d.conversation.id));
    const asked = items.flatMap((i) => (i.kind === "turn" ? i.steps.filter((s) => s.kind === "subagent" && isRunning(s) && views.includes(s.view)) : []));
    const first = asked.length ? Math.min(...asked.map((s) => s.at)) : undefined;
    return { what: helpers.length === 1 ? `${titleOf(helpers[0]).split(":")[0]} working` : `${helpers.length} subagents working`, at: first };
  };
  const running = elapsed(() => since()?.at);
  return (
    <If when={since()}>
      <Text style={{ marginLeft: 8, flexShrink: 1000, minWidth: 0, fontVariant: ["tabular-nums"], textOverflow: "clip" }} class="line-clamp-1 text-[12px] text-brand">{`${since()?.what ?? ""}${running() ? ` for ${running()}` : ""}`}</Text>
    </If>
  );
}

/** A pane's header. The buttons show while the pane is focused or hovered. */
function Face(props: { id: string; focused: () => boolean; hovered: () => boolean }) {
  const w = S.here();
  const view = () => S.viewOf(S.tab(w), props.id);
  const focused = props.focused;
  const zoomed = () => S.tab(w).zoom === props.id;
  const floating = () => !!S.floatOf(S.tab(w), props.id);
  const alone = () => S.allPanes(S.tab(w)).length < 2;
  const shown = () => focused() || props.hovered();
  const on = (f: (w: string) => void) => () => {
    S.focus(w, props.id);
    f(w);
  };
  return (
    <>
      <Icon name={iconOf(view()?.kind)} size={14} drop={DROP.header} color={focused() ? INK.text : INK.quiet} />
      <Text style={{ marginLeft: 6, flexShrink: 1, minWidth: 0 }} class="line-clamp-1 text-[13px]">
        <Text class={focused() ? "text-ink" : "text-quiet"}>{S.paneTitle(S.tab(w), props.id)}</Text>
        <Text class="text-quiet">{isArchived(view()?.id) ? " archived" : S.kindOf(view()) ? ` ${S.kindOf(view())}` : ""}</Text>
      </Text>
      <Doing view={view()?.id ?? ""} />
      <View class="flex-1" />
      <View style={{ opacity: shown() ? 1 : 0, transitionProperty: "opacity", transitionDuration: 120, flexShrink: 0, width: shown() ? undefined : 0, overflow: "hidden" }} class="flex-row">
        <If when={!zoomed()} else={<HeaderButton end icon="minimize" label="Unzoom Pane" keys="Zoom Pane" lit onPress={on(S.toggleZoom)} />}>
          <HeaderButton icon="columns" label="Split Right" keys="Split Pane Right" onPress={on((w) => S.splitFocused(w, "right"))} />
          <HeaderButton icon="rows" label="Split Down" keys="Split Pane Down" onPress={on((w) => S.splitFocused(w, "down"))} />
          <HeaderButton icon="float" label={floating() ? "Dock Pane" : "Float Pane"} keys="Float Pane" lit={floating()} disabled={alone()} onPress={on(S.toggleFloat)} />
          <HeaderButton end icon="maximize" label="Zoom Pane" keys="Zoom Pane" disabled={!S.canZoom(w)} onPress={on(S.toggleZoom)} />
        </If>
        <HeaderButton end icon="x" label={alone() ? "Close Tab" : "Close Pane"} keys="Close Pane" disabled={!S.canClose(w)} onPress={on(S.closeFocused)} />
      </View>
    </>
  );
}

function NewPage(props: { pane: string; view: S.ViewInfo; focused: boolean }) {
  const { id, host = "" } = untracked(() => props.view);
  return (
    <If when={pageOn(host)} else={<Opener pane={props.pane} view={id} focused={props.focused} />}>
      {(page) => <SetupPage page={page()} host={host} focused={props.focused} />}
    </If>
  );
}

function Body(props: { id: string; focused?: () => boolean }) {
  const w = S.here();
  const view = () => S.viewOf(S.tab(w), props.id);
  const focused = () => props.focused?.() ?? true;
  const chat = () => (view() && view()!.kind !== "new" ? view()!.id : undefined);
  return (
    <>
      {/* Keyed by view: another chat needs its own transcript and field. */}
      <Each of={chat() ? [chat()!] : []} key={(v) => v}>
        {(v) => <Chat pane={props.id} view={v()} focused={focused()} />}
      </Each>
      <Each of={view()?.kind === "new" ? [`${view()!.id}@${view()!.host ?? ""}`] : []} key={(k) => k}>
        {() => <NewPage pane={props.id} view={untracked(view)!} focused={focused()} />}
      </Each>
    </>
  );
}

/** Left behind for a moment when a pane floats. */
export function Ghost(props: { id: string; rect: Rect }) {
  const fade = createMotion({ enter: { duration: GHOST_FADE, easing: "linear", keyframes: { opacity: [1, 0], scale: [1, 0.96] } } });
  return (
    <View
      style={{
        pointerEvents: "none",
        position: "absolute",
        left: props.rect.x,
        top: props.rect.y,
        width: props.rect.w,
        height: props.rect.h,
        zIndex: 2,
        borderRadius: RADIUS.pane,
        borderCurve: "continuous",
        overflow: "hidden",
        ...PANE.focused,
        ...fade.style,
      }}
    >
      <View
        style={{ height: HEADER.height, paddingLeft: HEADER.left, paddingRight: HEADER.right - (HEADER.pitch - HEADER.buttons) / 2 }}
        class="flex-row items-center"
      >
        <Face id={props.id} focused={() => true} hovered={() => false} />
      </View>
    </View>
  );
}

function zoomWindow(win: WindowRef) {
  win.setMode(win.state()?.mode === "maximized" ? "normal" : "maximized");
}

/** How far a header must move in to clear the window buttons. */
function under(w: string, r: Rect) {
  const clear = S.win(w).alone ? SIDE.clearAlone : SIDE.clear;
  return S.chrome(w) === "bare" && r.y < SIDE.top && r.x < clear ? clear - r.x : 0;
}

export function Pane(props: {
  id: string;
  rect: () => Rect;
  /** 1 in the tree, 2 raised, 3 floating. */
  layer: () => number;
  zone: () => Zone | null;
  onZone: (zone: Zone | null) => void;
}) {
  const w = S.here();
  const win = currentWindow();
  const focused = () => S.tab(w).focus === props.id;
  const view = () => S.viewOf(S.tab(w), props.id);
  const hovered = signal(false);
  const covered = () => !!S.tab(w).zoom && S.tab(w).zoom !== props.id;

  const came = S.entering()?.pane === props.id ? S.entering()!.dir : null;
  const d = (dir: Dir) => (came === dir ? ENTER_OFFSET : 0);
  const slide = createMotion(
    came ? { enter: { duration: 300, keyframes: { translateX: [d("right") - d("left"), 0], translateY: [d("down") - d("up"), 0] }, spring: SPRING_PHYSICS } } : {},
  );
  const fade = createMotion(came ? { enter: { duration: ENTER_FADE, easing: "linear", keyframes: { opacity: [0, 1] } } } : {});
  let was = covered();
  effect(() => {
    if (covered() !== was) {
      was = covered();
      fade.play({ keyframes: { opacity: [was ? 0 : 1] }, duration: was ? COVER.out : COVER.in, easing: "easeOut" });
    }
  });

  return (
    <View
      // In the capture phase, so pressing a button in a pane also focuses it.
      onTouchStartCapture={() => S.focus(w, props.id)}
      onMouseEnter={() => hovered.set(true)}
      onMouseLeave={() => hovered.set(false)}
      canDrop={(v) => takes(w, props.id, dragged(v))}
      onDragOver={(e) => props.onZone(zoneOf(e))}
      onDragLeave={() => props.onZone(null)}
      onDrop={(e) => {
        props.onZone(null);
        land(w, props.id, dropped(e.value), zoneOf(e));
      }}
      style={{
        position: "absolute",
        left: props.rect().x,
        top: props.rect().y,
        width: props.rect().w,
        height: props.rect().h,
        zIndex: props.layer(),
        borderRadius: RADIUS.pane,
        borderCurve: "continuous",
        overflow: "hidden",
        ...(focused() ? PANE.focused : PANE.unfocused),
        ...(props.layer() === 3
          ? {
              backgroundColor: focused() ? PANE.solid.focused : PANE.solid.unfocused,
              boxShadow: `${(focused() ? PANE.focused : PANE.unfocused).boxShadow}, ${PANE.lifted}`,
            }
          : {}),
        transitionProperty: "colors, boxShadow",
        transitionDuration: 150,
        transform: slide.transform,
        opacity: fade.opacity,
        pointerEvents: covered() ? "none" : "auto",
      }}
    >
      <View
        testID={`header:${props.id}`}
        onContextMenu={(e) => paneMenu(w, props.id, e.pagePosition)}
        onPress={(e) => e.clickCount === 2 && zoomWindow(win)}
        dragValue={{ pane: props.id }}
        dragPreview={<DragPill icon={iconOf(view()?.kind)} label={S.paneTitle(S.tab(w), props.id)} />}
        style={{ height: HEADER.height, paddingLeft: HEADER.left + under(w, props.rect()), paddingRight: HEADER.right - (HEADER.pitch - HEADER.buttons) / 2 }}
        class="flex-row items-center"
      >
        <Face id={props.id} focused={focused} hovered={hovered} />
      </View>
      <Body id={props.id} focused={focused} />
      <If when={props.zone()}>
        {(zone) => (
          <View
            style={{
              pointerEvents: "none",
              position: "absolute",
              left: zoneRect(zone(), props.rect().w, props.rect().h).x,
              top: zoneRect(zone(), props.rect().w, props.rect().h).y,
              width: zoneRect(zone(), props.rect().w, props.rect().h).w,
              height: zoneRect(zone(), props.rect().w, props.rect().h).h,
              borderRadius: RADIUS.pane,
              borderCurve: "continuous",
              ...LANDING.look,
            }}
          />
        )}
      </If>
    </View>
  );
}
