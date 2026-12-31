// A pane: its header, its page, and what can be dropped on it.

import { computed, createMotion, effect, signal, Text, untracked, View } from "nsh";
import { currentWindow, type WindowRef } from "nsh/desktop";
import { hintFor } from "tau";
import { DragPill, Hint, SPRING_PHYSICS } from "tau/lines";
import { DROP, HEADER, INK, LANDING, OFF, PANE, QUIET, RADIUS } from "tau/look";
import { tint } from "tau/theme";
import type { Dir, Rect } from "tau/tree";
import { Icon, type IconName } from "tau/ui";
import * as S from "tau/workspace";
import { type Dragged, dragged } from "tau/workspace";
import { paneMenu } from "./menu";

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

/** Tabs, and pages that say so, can only go beside a pane, not replace it. */
const zoneOf = (e: { value: unknown; x: number; y: number; width: number; height: number }) =>
  zoneAt(e.x, e.y, e.width, e.height, !!dragged(e.value).pane || (!!dragged(e.value).page && !dragged(e.value).beside));

function takes(w: string, id: string, v: Dragged) {
  if (v.tab) return v.tab !== S.tab(w).id && S.session(w).tabs.some((t) => t.id === v.tab);
  return v.pane ? v.pane !== id && S.allPanes(S.tab(w)).includes(v.pane) : !!v.page;
}
function land(w: string, id: string, v: Dragged, zone: Zone) {
  if (v.pane) return S.drop(w, v.pane, id, zone);
  if (v.tab) return zone !== "swap" && S.mergeTab(w, v.tab, zone, id);
  if (v.page) zone === "swap" ? S.openIn(w, v.page, id) : S.openAt(w, v.page, id, zone);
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
      tooltip={<Hint label={props.label} keys={props.keys && hintFor(props.keys)} end={props.end} />}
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

/** A pane's header. The buttons show while the pane is focused or hovered. */
function Face(props: { id: string; tab: () => S.Tab; focused: () => boolean; hovered: () => boolean }) {
  const w = S.here();
  const page = () => props.tab().pages[props.id];
  const focused = props.focused;
  const zoomed = () => props.tab().zoom === props.id;
  const floating = () => !!S.floatOf(props.tab(), props.id);
  const alone = () => S.allPanes(props.tab()).length < 2;
  const shown = () => focused() || props.hovered();
  const on = (f: (w: string) => void) => () => {
    S.focus(w, props.id);
    f(w);
  };
  return (
    <>
      <Icon name={S.iconOf(page())} size={14} drop={DROP.header} color={focused() ? INK.text : INK.quiet} />
      <Text style={{ marginLeft: 6, flexShrink: 1, minWidth: 0 }} class="line-clamp-1 text-[13px]">
        <Text class={focused() ? "text-ink" : "text-quiet"}>{S.paneTitle(props.tab(), props.id)}</Text>
        <Text class="text-quiet">{S.whatOf(page()) ? ` ${S.whatOf(page())}` : ""}</Text>
      </Text>
      <S.Doing page={page()} />
      <View class="flex-1" />
      <View style={{ opacity: shown() ? 1 : 0, transitionProperty: "opacity", transitionDuration: 120, flexShrink: 0, width: shown() ? undefined : 0, overflow: "hidden" }} class="flex-row">
        <If when={!zoomed()} else={<HeaderButton end icon="minimize" label="Unzoom Pane" keys="panes/zoom" lit onPress={on(S.toggleZoom)} />}>
          <HeaderButton icon="columns" label="Split Right" keys="panes/split-right" onPress={on((w) => S.splitFocused(w, "right"))} />
          <HeaderButton icon="rows" label="Split Down" keys="panes/split-down" onPress={on((w) => S.splitFocused(w, "down"))} />
          <HeaderButton icon="float" label={floating() ? "Dock Pane" : "Float Pane"} keys="panes/float" lit={floating()} disabled={alone()} onPress={on(S.toggleFloat)} />
          <HeaderButton end icon="maximize" label="Zoom Pane" keys="panes/zoom" disabled={!S.canZoom(w)} onPress={on(S.toggleZoom)} />
        </If>
        <HeaderButton end icon="x" label={alone() ? "Close Tab" : "Close Pane"} keys="panes/close" disabled={!S.canClose(w)} onPress={on(S.closeFocused)} />
      </View>
    </>
  );
}

/** Left behind for a moment when a pane floats. */
export function Ghost(props: { id: string; rect: Rect }) {
  const w = S.here();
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
        <Face id={props.id} tab={() => S.tab(w)} focused={() => true} hovered={() => false} />
      </View>
    </View>
  );
}

function zoomWindow(win: WindowRef) {
  win.setMode(win.state()?.mode === "maximized" ? "normal" : "maximized");
}

export function Pane(props: {
  id: string;
  /** The one it is in, which is not on screen while its page stays. */
  tab: () => S.Tab;
  rect: () => Rect;
  /** 1 in the tree, 2 raised, 3 floating. */
  layer: () => number;
  zone: () => Zone | null;
  onZone: (zone: Zone | null) => void;
  /** How far its header must move in to clear the window's buttons. */
  under: () => number;
}) {
  const w = S.here();
  const win = currentWindow();
  const focused = () => props.tab().focus === props.id;
  const shown = computed(() => props.tab().id === S.tab(w).id);
  /** The last one, while it closes. */
  let last = untracked(() => props.tab().pages[props.id]);
  const page = () => (last = props.tab().pages[props.id] ?? last);
  const hovered = signal(false);
  const covered = () => !!props.tab().zoom && props.tab().zoom !== props.id;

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
        land(w, props.id, dragged(e.value), zoneOf(e));
      }}
      style={{
        position: "absolute",
        // Hidden only, a page is not laid out again when it comes back.
        ...(shown() ? {} : S.restsOf(page()) ? { visibility: "hidden" as const } : { display: "none" as const }),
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
        dragPreview={<DragPill icon={S.iconOf(page())} label={S.paneTitle(props.tab(), props.id)} />}
        style={{ height: HEADER.height, paddingLeft: HEADER.left + props.under(), paddingRight: HEADER.right - (HEADER.pitch - HEADER.buttons) / 2 }}
        class="flex-row items-center"
      >
        <Face id={props.id} tab={props.tab} focused={focused} hovered={hovered} />
      </View>
      <S.PageView page={page()} pane={props.id} focused={focused()} shown={shown()} />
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
