// A tab outside its window: the card that follows the pointer while it is dragged out, and the card shown in its old
// place.

import { createAnimatedValue, effect, Text, untracked, View, type ViewRef } from "nsh";
import { CONTROL, INK, PANE, QUIET, RADIUS, RAISED, SPACE, TAB, within } from "../look";
import { SPRING } from "../motion";
import * as S from "../state";
import * as T from "../tree";
import { Icon, iconOf, TabIcon } from "./Icon";
import { Later } from "./Page";
import { Press } from "./settings/parts";

export function TearCard() {
  const w = S.here();
  // Depends on whether there is a card, not on the tear itself, which changes with every move.
  return (
    <If when={S.tearing()?.w === w}>
      <Card tear={() => S.tearing()!} />
    </If>
  );
}

const QUARTER = 4;

function Card(props: { tear: () => S.Tear }) {
  const { w, tab: id, from } = untracked(props.tear);
  const tab = () => S.session(w).tabs.find((t) => t.id === id);
  const size = () => S.windowSizes()[w] ?? { w: 1600, h: 900 };
  const grown = () => props.tear().off;
  const width = () => (grown() ? size().w / QUARTER : TAB.width);
  const height = () => (grown() ? size().h / QUARTER + TAB.height : TAB.height);
  let ref: ViewRef | undefined;
  // Moved by a transform, so that following the pointer needs no layout.
  const dx = createAnimatedValue(0);
  const dy = createAnimatedValue(0);
  effect(() => {
    dx.set(props.tear().x - from.x);
    dy.set(props.tear().y - from.y);
  });
  S.onTearCardChange(() => ref?.animateLayout(SPRING));
  const body = () => ({ x: 6, y: 0, w: size().w / QUARTER - 12, h: size().h / QUARTER - 6 });
  return (
    <View
      ref={(r) => (ref = r)}
      style={{
        position: "absolute",
        left: from.x - props.tear().grab.x,
        top: from.y - props.tear().grab.y,
        opacity: grown() ? 1 : 0,
        transform: [{ translateX: dx }, { translateY: dy }],
        width: width(),
        height: height(),
        borderRadius: grown() ? RADIUS.pane : TAB.height / 2,
        borderCurve: "continuous",
        overflow: "hidden",
        zIndex: 20,
        pointerEvents: "none",
        ...RAISED.high,
      }}
    >
      <If when={tab()}>
        {(t) => (
          <>
            <View style={{ height: TAB.height, paddingLeft: TAB.padding, gap: 8 }} class="flex-row items-center">
              <TabIcon icon={iconOf(S.faceOf(t())?.kind)} toward="right" panes={S.allPanes(t()).length} drop={0} size={18} color={INK.text} />
              <Text class="line-clamp-1 shrink text-[13px] text-ink">
                {S.tabTitle(t()).title}
                <Text class="text-quiet">{S.tabTitle(t()).kind ? ` ${S.tabTitle(t()).kind}` : ""}</Text>
              </Text>
            </View>
            <View style={{ flex: 1, opacity: grown() ? 1 : 0 }}>
              <Each of={[...T.layout(t().tree, body()).panes.values()]}>
                {(r) => (
                  <View
                    style={{
                      position: "absolute",
                      left: r().x,
                      top: r().y,
                      width: r().w,
                      height: r().h,
                      borderRadius: within(RADIUS.pane, 6),
                      ...PANE.focused,
                    }}
                  />
                )}
              </Each>
            </View>
          </>
        )}
      </If>
    </View>
  );
}

export function AwayCard() {
  const w = S.here();
  const t = () => S.tab(w);
  const view = () => S.tabTitle(t());
  return (
    <View
      style={{
        position: "absolute",
        left: S.area(w).x,
        top: S.area(w).y,
        width: S.area(w).w,
        height: S.area(w).h,
        borderRadius: RADIUS.pane,
        borderCurve: "continuous",
        ...PANE.focused,
      }}
      class="items-center justify-center"
    >
      <View
        onPress={() => S.leaveCard(w)}
        role="button"
        accessibilityLabel="Close"
        style={{ position: "absolute", top: 6, right: 6, width: CONTROL.small.height, height: CONTROL.small.height, borderRadius: CONTROL.small.height / 2 }}
        hoverStyle={QUIET.hover}
        activeStyle={QUIET.held}
        class="items-center justify-center"
      >
        <Icon name="x" size={CONTROL.small.icon} color={INK.icon} />
      </View>
      <TabIcon icon={iconOf(S.faceOf(t())?.kind)} toward="up" panes={S.allPanes(t()).length} drop={0} size={30} color={INK.strong} />
      <Text class="mt-3 text-[13px] font-semibold text-strong">
        {view()?.title}
        <Text class="font-normal text-quiet">{view().kind ? ` ${view().kind}` : ""}</Text>
      </Text>
      <Text class="mt-1 text-[12.5px] text-quiet">This tab is open in another window</Text>
      <View style={{ marginTop: SPACE.text, gap: SPACE.group }} class="items-center">
        <Press label="Go to Window" onPress={() => S.goToWindow(w, t().id)} />
        <Later label="Restore to This Window" onPress={() => S.restoreTab(w, t().id)} />
      </View>
    </View>
  );
}
