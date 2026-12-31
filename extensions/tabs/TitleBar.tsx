// The tabs over the window.

import { batch, cleanup, createAnimatedValue, createMotion, keymap, PanResponder, signal, Text, untracked, View, type ViewRef } from "nsh";
import { currentWindow } from "nsh/desktop";
import { all, hintFor, openPopup, popupIn, runCommand } from "tau";
import { Hint, SPRING, SPRING_PHYSICS } from "tau/lines";
import { BAR, BEHIND, BUTTON, CONTROL, DROP, INK, LIFT, QUIET, SPACE, TAB } from "tau/look";
import { ChatDot, Corner, Icon, type IconName, Keycap, TabIcon, Working } from "tau/ui";
import * as S from "tau/workspace";
import { dragged } from "tau/workspace";
import { barButtons, barNotes } from "./contract";
import { barMenu, tabMenu } from "./menus";
import { commandHeld, doing, serverWords, tearCardWillChange, tearing, titleOf } from "./state";

const GAP = 2;
/** The room for tabs in each window, measured. */
const rooms = signal<Record<string, number>>({});
function widthFor(w: string, n: number) {
  const room = rooms()[w];
  return room ? Math.min(TAB.width, (room - 2 * TAB.track.inset) / Math.max(1, n) - GAP) : TAB.width;
}
/** Past either end, a dragged tab moves more slowly than the pointer. */
const PAST_END = 0.45;

function Face(props: {
  tab: () => S.Tab;
  selected: () => boolean;
  over?: () => boolean;
  away?: () => boolean;
  hovered?: () => boolean;
  onRestore?: () => void;
  onClose?: () => void;
  digit?: () => number | null;
  width: () => number;
}) {
  const win = currentWindow();
  const name = () => titleOf(props.tab());
  const slide = createMotion(
    S.enteringTab() === props.tab().id
      ? { enter: { duration: 300, keyframes: { translateX: [-(props.width() + GAP), 0] }, spring: SPRING_PHYSICS } }
      : {},
  );
  const narrow = () => props.width() < TAB.narrow;
  const working = () => doing(props.tab()).working;
  const unread = () => doing(props.tab()).unread && !working() && !props.selected();
  return (
    <View
      style={{
        transform: slide.transform,
        width: props.width(),
        height: TAB.height,
        borderRadius: TAB.height / 2,
        borderCurve: "circular",
        // Many tabs in a narrow window leave each less than that.
        paddingLeft: narrow() ? 0 : TAB.padding,
        paddingRight: narrow() ? 0 : TAB.padding,
        gap: 8,
        flexDirection: "row",
        alignItems: "center",
        ...(props.selected() && !props.away?.()
          ? S.inFront(win) ? TAB.selected : TAB.behind
          : props.over?.()
            ? TAB.dropOver
            : props.hovered?.()
              ? TAB.hovered
              : TAB.unselected),
      }}
    >
      <View style={{ opacity: props.away?.() ? TAB.away : 1, gap: 8, justifyContent: narrow() ? "center" : "flex-start" }} class="flex-1 flex-row items-center">
        <View>
          <If when={narrow() && working()} else={<TabIcon icon={S.iconOf(S.faceOf(props.tab()))} toward="right" panes={S.allPanes(props.tab()).length} drop={DROP.tab} size={Math.max(10, Math.min(18, props.width() - 4))} color={props.selected() ? INK.text : INK.quiet} />}>
            <Working />
          </If>
          <If when={(doing(props.tab()).marked && (props.selected() || !doing(props.tab()).unread)) || (narrow() && unread())}>
            <Corner right={-3} top={-3} />
          </If>
        </View>
        <If when={!narrow()}>
        <View style={{ flex: 1, minWidth: 0, overflow: "hidden", maskImage: props.hovered?.() && !props.away?.() && props.onClose && !props.digit?.() ? TAB.fadeUnderClose : TAB.fade }}>
          <Text style={{ transform: [{ translateY: -LIFT.tab }], textOverflow: "clip" }} class="line-clamp-1 text-[13px]">
            <Text class={props.selected() ? "text-ink" : "text-strong"}>{name().title}</Text>
            <Text class="text-quiet">{name().kind ? ` ${name().kind}` : ""}</Text>
          </Text>
        </View>
        </If>
        <If when={!props.hovered?.() && !props.digit?.() && !narrow()}>
          <ChatDot working={working()} unread={unread()} />
        </If>
        <If when={props.tab().muted && !props.hovered?.() && !props.digit?.()}>
          <Icon name="muted" size={14} color={INK.quiet} />
        </If>
        <If when={!props.away?.() && props.digit?.()}>
          {(n) => <Keycap text={keymap.label(`mod+${n()}`)} shown={() => commandHeld()?.on === true} />}
        </If>
        <If when={!props.away?.() && !props.digit?.() && props.hovered?.() && !narrow() && props.onClose}>
          <View
            onPress={props.onClose}
            role="button"
            accessibilityLabel="Close Tab"
            style={{ position: "absolute", right: TAB.close.right - TAB.padding, top: "50%", marginTop: -9, width: 18, height: 18 }}
            hoverStyle={QUIET.held}
            activeStyle={BUTTON.held}
            class="items-center justify-center rounded-full"
          >
            <Icon name="x" size={TAB.close.size} color={INK.icon} />
          </View>
        </If>
        <If when={props.away?.() && props.onRestore}>
          <View onPress={props.onRestore} role="button" accessibilityLabel="Restore to This Window" style={{ width: 20, height: 20, borderRadius: 10 }} hoverStyle={QUIET.hover} activeStyle={QUIET.held} class="items-center justify-center">
            <Icon name="restore" size={13} color={INK.quiet} />
          </View>
        </If>
      </View>
    </View>
  );
}

function Leaving(props: { tabs: S.Tab[]; width: number }) {
  const fade = createMotion({ enter: { duration: TAB.leave.duration, easing: "linear", keyframes: { opacity: [1, 0] } } });
  return (
    <View
      style={{
        position: "absolute",
        left: TAB.track.inset,
        top: TAB.track.inset,
        right: TAB.track.inset,
        bottom: TAB.track.inset,
        overflow: "hidden",
        pointerEvents: "none",
        opacity: fade.opacity,
      }}
    >
      {props.tabs.map((t, i) => (
        <View style={{ position: "absolute", left: i * (props.width + GAP), top: 0 }}>
          <Face tab={() => t} selected={() => false} width={() => props.width} />
        </View>
      ))}
    </View>
  );
}

function Tabs(props: { slot: () => number | null }) {
  const w = S.here();
  const width = () => widthFor(w, S.session(w).tabs.length);
  const pitch = () => width() + GAP;
  const here = currentWindow();
  const dragging = signal<string | null>(null);
  const paneOver = signal<string | null>(null);
  const x = createAnimatedValue(0);
  let from = 0;
  let index = 0;
  // `off`: the tab has left the bar.
  const tear = (off: boolean) => {
    const t = tearing();
    if (t && t.off !== off) {
      tearCardWillChange();
      tearing.set({ ...t, off });
    }
  };

  const pan = (tab: () => S.Tab, at: () => number) =>
    PanResponder.create({
      onMoveShouldSetPanResponder: (_, g) => Math.hypot(g.dx, g.dy) > 4,
      onPanResponderGrant: (e) => {
        from = at();
        index = from;
        x.set(from * pitch());
        S.selectTab(w, from);
        dragging.set(tab().id);
        // The card exists from the start, hidden, so that it can grow out of the tab.
        const { pageX, pageY } = e;
        const start = { x: pageX, y: pageY };
        tearing.set({ w, tab: tab().id, x: pageX, y: pageY, from: start, grab: { x: width() / 2, y: TAB.height / 2 }, off: false });
        row?.measure().then((m) => {
          const t = tearing();
          if (m && t) {
            const grab = { x: pageX - (m.pagePosition.x + TAB.track.inset + from * pitch()), y: pageY - (m.pagePosition.y + TAB.track.inset) };
            tearing.set({ ...t, grab });
          }
        });
      },
      onPanResponderMove: (e, g) => {
        const size = S.windowSizes()[w];
        const out = !!size && (e.pageY < 0 || e.pageY > BAR || e.pageX < 0 || e.pageX > size.w);
        const t = tearing();
        if (t) {
          tearing.set({ ...t, x: e.pageX, y: e.pageY });
        }
        const off = out && S.session(w).tabs.length > 1;
        tear(off);
        if (off) {
          return;
        }
        const count = S.session(w).tabs.length;
        const free = from * pitch() + g.dx;
        const last = (count - 1) * pitch();
        const left = free < 0 ? free * PAST_END : free > last ? last + (free - last) * PAST_END : free;
        x.set(left);
        const to = Math.max(0, Math.min(count - 1, Math.floor((left + width() / 2 + GAP / 2) / pitch())));
        if (to !== index) {
          S.moveTab(w, index, to);
          index = to;
        }
      },
      onPanResponderRelease: (e) => {
        const t = tearing();
        const origin = here.state()?.contentBounds.origin;
        if (t?.off && origin) {
          batch(() => {
            tearing.set(null);
            dragging.set(null);
            S.tabToWindow(w, t.tab, { at: { x: origin.x + e.pageX - t.grab.x, y: origin.y + e.pageY - t.grab.y }, stay: true });
          });
          return;
        }
        tearing.set(null);
        land();
      },
      onPanResponderTerminate: () => {
        tearing.set(null);
        land();
      },
    });
  const land = () => {
    x.spring(index * pitch(), SPRING_PHYSICS).then(() => dragging.set(null));
  };

  const draggedTab = () => S.session(w).tabs.find((t) => t.id === dragging());
  let row: ViewRef | undefined;
  cleanup(S.onTabBarChange(() => row?.animateLayout(SPRING)));
  // When a window changes session, the old tabs fade out while the new ones come in.
  const leaving = signal<{ tabs: S.Tab[] } | null>(null);
  let arriving = false;
  cleanup(
    S.onSessionChange(w, (left) => {
      row?.animateLayout(SPRING);
      const l = { tabs: left.tabs };
      leaving.set(l);
      arriving = true;
      setTimeout(() => leaving() === l && leaving.set(null), TAB.leave.duration);
      setTimeout(() => (arriving = false), 0);
    }),
  );
  const arrive = () =>
    createMotion(
      arriving
        ? { enter: { delay: TAB.arrive.delay, duration: TAB.arrive.duration, easing: "easeInOut", keyframes: { opacity: [0, 1] } } }
        : {},
    );
  return (
    <View
      ref={(r) => (row = r)}
      style={{
        marginLeft: TAB.track.left,
        padding: TAB.track.inset,
        borderRadius: TAB.height / 2 + TAB.track.inset,
        borderCurve: "circular",
        backgroundColor: TAB.track.backgroundColor,
      }}
      class="flex-row items-center"
    >
      <If when={props.slot() !== null}>
        <View style={{ position: "absolute", left: TAB.track.inset + props.slot()! * pitch() - GAP / 2 - 1, top: 5, bottom: 5, width: 2, borderRadius: 1, zIndex: 4, backgroundColor: INK.accent, pointerEvents: "none" }} />
      </If>
      <Each of={S.session(w).tabs} key={(t) => t.id}>
        {(tab, at) => {
          const p = pan(tab, at);
          const fade = arrive();
          const hovered = signal(false);
          return (
            <View
              testID={`tab:${tab().id}`}
              {...p.panHandlers}
              canDrop={(v) => !!dragged(v).pane && tab().id !== S.tab(w).id}
              onDragEnter={() => paneOver.set(tab().id)}
              onDragLeave={() => paneOver() === tab().id && paneOver.set(null)}
              onDrop={(e) => {
                paneOver.set(null);
                S.moveToTab(w, dragged(e.value).pane!, tab().id);
              }}
              onPress={() => S.show(w, S.session(w).id, tab().id)}
              onMouseEnter={() => hovered.set(true)}
              onMouseLeave={() => hovered.set(false)}
              onAuxClick={(e) => e.button === "middle" && S.closeTab(w, tab().id)}
              // The pointer can leave while the menu is open, without an event.
              onContextMenu={(e) => tabMenu(w, tab().id, e.pagePosition).then(() => hovered.set(false))}
              tooltip={dragging() ? undefined : <Hint label={`${titleOf(tab()).title} ${titleOf(tab()).kind}`.trim()} />}
              role="tab"
              accessibilityState={{ selected: S.tab(w).id === tab().id }}
              accessibilityLabel={titleOf(tab()).title}
              style={{
                marginRight: at() === S.session(w).tabs.length - 1 ? 0 : GAP,
                opacity: dragging() === tab().id && !tearing()?.off ? 0 : 1,
                // Below the tab it slides out from.
                zIndex: S.enteringTab() === tab().id ? 0 : 1,
              }}
            >
              <View style={{ opacity: fade.opacity }}>
              <Face
                tab={tab}
                width={width}
                selected={() => S.tab(w).id === tab().id}
                over={() => paneOver() === tab().id}
                away={() => !!S.aloneElsewhere(w, tab().id) || (tearing()?.off === true && tearing()?.tab === tab().id)}
                hovered={() => hovered() && !dragging()}
                onRestore={() => S.restoreTab(w, tab().id)}
                onClose={() => S.closeTab(w, tab().id)}
                digit={() => (commandHeld()?.w !== w ? null : at() < 8 ? at() + 1 : at() === S.session(w).tabs.length - 1 ? 9 : null)}
              />
              </View>
              <If when={at() > 0 && S.tab(w).id !== tab().id && S.session(w).tabs[at() - 1]?.id !== S.tab(w).id}>
                <View
                  style={{
                    position: "absolute",
                    left: -(GAP + TAB.separator.width) / 2,
                    top: (TAB.height - TAB.separator.height) / 2,
                    width: TAB.separator.width,
                    height: TAB.separator.height,
                    backgroundColor: TAB.separator.color,
                    opacity: fade.opacity,
                  }}
                />
              </If>
            </View>
          );
        }}
      </Each>
      <If when={leaving()}>
        {(l) => <Leaving tabs={l().tabs} width={widthFor(w, l().tabs.length)} />}
      </If>
      <If when={tearing()?.off ? undefined : draggedTab()}>
        {(tab) => (
          <View style={{ position: "absolute", left: TAB.track.inset, top: TAB.track.inset, zIndex: 2, transform: [{ translateX: x }], pointerEvents: "none" }}>
            <Face tab={tab} selected={() => true} width={width} />
          </View>
        )}
      </If>
    </View>
  );
}

const SESSION = { height: CONTROL.bar.height, pad: 10 };

const TITLE_BUTTON = { w: 33, h: CONTROL.bar.height };

function Button(props: { icon: IconName; label: string; keys?: string; end?: boolean; lit?: boolean; dot?: boolean; onPress?: () => void }) {
  const hovered = signal(false);
  return (
    <View
      onPress={props.onPress}
      onMouseEnter={() => hovered.set(true)}
      onMouseLeave={() => hovered.set(false)}
      role="button"
      accessibilityLabel={props.label}
      tooltip={<Hint label={props.label} keys={props.keys} end={props.end} />}
      style={{
        width: TITLE_BUTTON.w,
        height: TITLE_BUTTON.h,
        borderRadius: TITLE_BUTTON.h / 2,
        backgroundColor: props.lit ? QUIET.held.backgroundColor : QUIET.rest,
      }}
      hoverStyle={props.lit ? {} : QUIET.hover}
      activeStyle={QUIET.held}
      class="items-center justify-center"
    >
      <Icon name={props.icon} size={CONTROL.bar.icon} color={hovered() || props.lit ? INK.text : INK.icon} />
      <If when={props.dot}>
        <NewsDot />
      </If>
    </View>
  );
}
export const NewsDot = () => <Corner right={4} top={3} ring={1} />;

export function TitleBar() {
  const win = currentWindow();
  const w = win.id;
  const slot = signal<number | null>(null);
  const slotAt = (x: number) => {
    const count = S.session(w).tabs.length;
    return Math.max(0, Math.min(count, Math.round((x - TAB.track.left - TAB.track.inset) / (widthFor(w, count) + GAP))));
  };
  return (
    <View
      desktop={{ windowDrag: true }}
      testID="title-bar"
      style={{ height: BAR, paddingLeft: win.titleBar().left + 12, paddingRight: win.titleBar().right + 9, opacity: S.inFront(win) ? 1 : BEHIND }}
      class="flex-row items-center"
    >
      <View
        onPress={(e) => (S.oneSession() ? barMenu(w, e.pagePosition) : openPopup(w, "tabs.sessions"))}
        onContextMenu={(e) => barMenu(w, e.pagePosition)}
        role="button"
        accessibilityLabel={S.oneSession() ? "Server" : "Change Session"}
        tooltip={S.oneSession() ? undefined : <Hint label="Change Session" keys={hintFor("tabs/change-session")} />}
        style={{
          height: SESSION.height,
          paddingHorizontal: SESSION.pad,
          marginLeft: -SESSION.pad,
          marginRight: -SESSION.pad,
          borderRadius: SESSION.height / 2,
          backgroundColor: popupIn(w, "tabs.sessions") ? QUIET.held.backgroundColor : QUIET.rest,
        }}
        hoverStyle={popupIn(w, "tabs.sessions") ? {} : QUIET.hover}
        activeStyle={QUIET.held}
        class="flex-row items-center gap-2"
      >
        <Icon name="server" size={20} color={INK.icon} />
        <View style={{ transform: [{ translateY: -LIFT.session }] }}>
          <Text class="text-[12.5px] font-semibold leading-[14px] text-icon">{S.oneSession() ? serverWords() : S.session(w).name}</Text>
          <If when={!S.oneSession()}>
            <Text class="text-[11px] leading-[13px] text-quiet">{serverWords()}</Text>
          </If>
        </View>
      </View>
      <View
        class="flex-1 flex-row items-center self-stretch"
        desktop={{ windowDrag: true }}
        onContextMenu={(e) => barMenu(w, e.pagePosition)}
        canDrop={(v) => !!dragged(v).page && !dragged(v).beside}
        onDragOver={(e) => slot.set(slotAt(e.x))}
        onDragLeave={() => slot.set(null)}
        onDrop={(e) => {
          const at = slot();
          slot.set(null);
          S.tabFor(w, dragged(e.value).page!, undefined, S.session(w).tabs[at ?? 99]?.id);
        }}
        onLayout={({ bounds }) => rooms.set({ ...rooms(), [w]: bounds.size.width - TAB.track.left })}
      >
        <Tabs slot={slot} />
      </View>
      <View style={{ marginLeft: TAB.room }} class="flex-row items-center">
        <Each of={all(barNotes).filter((n) => n.shown())}>{(n) => <View style={{ marginRight: SPACE.part }}>{untracked(n).Draw({ side: false })}</View>}</Each>
        <Each of={all(barButtons)}>{(b) => <Button icon={b().icon} label={b().label} keys={hintFor(b().command)} lit={b().lit?.(w)} dot={b().dot?.()} onPress={() => runCommand(b().command, w)} />}</Each>
        <Button icon="plus" label="New Tab" keys={hintFor("tabs/new")} end onPress={() => S.newTab(w)} />
      </View>
    </View>
  );
}
