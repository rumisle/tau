// Where a tab was that is open in a window of its own.

import { Text, View } from "nsh";
import { CONTROL, INK, PANE, QUIET, RADIUS, SPACE } from "tau/look";
import type { Rect } from "tau/tree";
import { Icon, Later, Press, TabIcon } from "tau/ui";
import * as S from "tau/workspace";

export function AwayCard(props: { area: Rect }) {
  const w = S.here();
  const t = () => S.tab(w);
  const what = () => (t().title ? "" : S.whatOf(S.faceOf(t())));
  return (
    <View
      style={{
        position: "absolute",
        left: props.area.x,
        top: props.area.y,
        width: props.area.w,
        height: props.area.h,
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
      <TabIcon icon={S.iconOf(S.faceOf(t()))} toward="up" panes={S.allPanes(t()).length} drop={0} size={30} color={INK.strong} />
      <Text class="mt-3 text-[13px] font-semibold text-strong">
        {S.tabTitle(t())}
        <Text class="font-normal text-quiet">{what() ? ` ${what()}` : ""}</Text>
      </Text>
      <Text class="mt-1 text-[12.5px] text-quiet">This tab is open in another window</Text>
      <View style={{ marginTop: SPACE.text, gap: SPACE.group }} class="items-center">
        <Press label="Go to Window" onPress={() => S.goToWindow(w, t().id)} />
        <Later label="Restore to This Window" onPress={() => S.restoreTab(w, t().id)} />
      </View>
    </View>
  );
}
