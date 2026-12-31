// The card that follows the pointer while a tab is dragged out of its window.

import { createAnimatedValue, effect, Text, untracked, View, type ViewRef } from "nsh";
import { SPRING } from "tau/lines";
import { INK, PANE, RADIUS, RAISED, TAB, within } from "tau/look";
import * as T from "tau/tree";
import { TabIcon } from "tau/ui";
import * as S from "tau/workspace";
import { onTearCardChange, type Tear, tearing, titleOf } from "./state";

export function TearCard() {
  const w = S.here();
  // Depends on whether there is a card, not on the tear itself, which changes with every move.
  return (
    <If when={tearing()?.w === w}>
      <Card tear={() => tearing()!} />
    </If>
  );
}

const QUARTER = 4;

function Card(props: { tear: () => Tear }) {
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
  onTearCardChange(() => ref?.animateLayout(SPRING));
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
              <TabIcon icon={S.iconOf(S.faceOf(t()))} toward="right" panes={S.allPanes(t()).length} drop={0} size={18} color={INK.text} />
              <Text class="line-clamp-1 shrink text-[13px] text-ink">
                {titleOf(t()).title}
                <Text class="text-quiet">{titleOf(t()).kind ? ` ${titleOf(t()).kind}` : ""}</Text>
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
