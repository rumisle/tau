import { createMotion, signal, Text, untracked, View } from "nsh";
import { Collapsible, TextView } from "nsh/base";
import { CHAT, INK, QUIET, RADIUS, RULE, TONE } from "../../look";
import { z } from "../../zoom";
import { SPRING_PHYSICS } from "../../motion";
import * as M from "../../models";
import * as X from "../../transcript";
import { Icon } from "../Icon";
import { PARTS, sizes } from "./Answer";
import { Ring } from "./Context";
import { elapsed, fold, Glint, Mark, opening, tokens } from "./parts";

export function CompactionView(props: { item: X.Compaction; view: string; pane: string }) {
  const chosen = opening(untracked(() => props.item.id));
  const open = () => !!chosen();
  const c = () => props.item;
  /** It was done before this appeared, so nothing animates. */
  const was = !!untracked(() => props.item.done);
  return (
    <Collapsible open={open() && !!c().done} reveal revealSpring={SPRING_PHYSICS} content={<If when={c().done}>{(d) => <Summary done={d()} window={M.choiceOf(props.view).model.window} />}</If>}>
      <View style={{ gap: z(8) }} class="flex-row items-center">
        <View style={{ height: RULE.width, flex: 1, backgroundColor: RULE.color }} />
        <If when={c().unused} else={<If when={c().done} else={<Compacting since={c().since} />}><Compacted enters={!was} open={open()} onPress={() => fold(props.pane, chosen, !open())} /></If>}>
          {(why) => (
            <View style={{ height: CHAT.row.height, flexShrink: 1, paddingHorizontal: CHAT.row.reach }} class="justify-center">
              <Text style={{ numberOfLines: 1, fontSize: CHAT.small, color: INK.quiet }}>{why()}</Text>
            </View>
          )}
        </If>
        <View style={{ height: RULE.width, flex: 1, backgroundColor: RULE.color }} />
      </View>
    </Collapsible>
  );
}

function Compacted(props: { open: boolean; enters: boolean; onPress: () => void }) {
  const fade = createMotion(!untracked(() => props.enters) ? {} : { enter: { duration: 240, easing: "easeOut", keyframes: { opacity: [0, 1], scale: [0.96, 1] } } });
  const hovered = signal(false);
  return (
    <View
      onPress={props.onPress}
      onMouseEnter={() => hovered.set(true)}
      onMouseLeave={() => hovered.set(false)}
      role="button"
      accessibilityLabel="Context compacted"
      style={{ height: CHAT.row.height, paddingHorizontal: CHAT.row.reach, borderRadius: z(RADIUS.row), borderCurve: "continuous", gap: z(6), ...fade.style }}
      hoverStyle={QUIET.hover}
      activeStyle={QUIET.held}
      class="flex-row items-center"
    >
      <Mark icon="layers" chevron={hovered() || props.open} open={props.open} />
      <Text style={{ fontSize: CHAT.small, color: INK.quiet }}>Context compacted</Text>
    </View>
  );
}

function Compacting(props: { since: number }) {
  const running = elapsed(() => props.since);
  return (
    <View style={{ height: CHAT.row.height, paddingHorizontal: CHAT.row.reach, gap: z(6) }} class="flex-row items-center">
      <Icon name="layers" size={CHAT.row.mark} color={INK.strong} />
      <Glint text="Compacting context" />
      <Text style={{ fontVariant: ["tabular-nums"], fontSize: CHAT.figure, color: INK.faint }}>
        {running()}
      </Text>
    </View>
  );
}

function Summary(props: { done: NonNullable<X.Compaction["done"]>; window: number }) {
  const d = () => props.done;
  const figure = () => ({ fontVariant: ["tabular-nums" as const], fontSize: CHAT.figure, color: INK.soft });
  return (
    <View style={{ marginTop: z(6), paddingHorizontal: CHAT.card.text, paddingTop: z(10), paddingBottom: CHAT.card.text, gap: z(10), borderRadius: CHAT.card.radius, borderCurve: "continuous", backgroundColor: TONE.well }}>
      <View style={{ gap: z(6) }} class="flex-row items-center">
        <If when={d().before}>
          {(before) => (
            <View style={{ gap: z(6) }} class="flex-row items-center">
              <Ring share={before() / props.window} />
              <Text style={figure()}>{tokens(before())}</Text>
            </View>
          )}
        </If>
        <If when={d().after}>
          {(after) => (
            <View style={{ gap: z(6) }} class="flex-row items-center">
              <Icon name="arrowRight" size={z(12)} color={INK.faint} />
              <Ring share={after() / props.window} />
              <Text style={figure()}>{tokens(after())}</Text>
            </View>
          )}
        </If>
        <Text style={figure()}>{`tokens${d().cost === undefined ? "" : `, $${d().cost!.toFixed(2)}`}`}</Text>
        <View class="flex-1" />
        <Text style={{ fontVariant: ["tabular-nums"], fontSize: CHAT.tiny, color: INK.faint }}>
          {d().time}
        </Text>
      </View>
      <TextView markdown={d().summary} selectable classes={{ ...PARTS, root: "text-strong" }} styles={{ ...sizes(), root: { fontSize: z(12.5), lineHeight: z(19) } }} />
    </View>
  );
}
