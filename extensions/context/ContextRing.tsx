import { signal, Text, View, type JSX } from "nsh";
import { HoverCard } from "nsh/base";
import { read } from "tau";
import { money, pressed, tokens } from "tau/lines";
import { BUTTON, CARD, CONTROL, INK, OFF, QUIET, SPACE } from "tau/look";
import * as M from "tau/models";
import { Ring } from "tau/ui";
import { actions, items, usage as usageOf } from "extensions/chat";

export function ContextRing(props: { view: string }) {
  const usage = () => read(usageOf)?.(props.view) ?? { tokens: 0, cost: 0, cached: 0 };
  const window = () => M.choiceOf(props.view).model.window;
  const share = () => usage().tokens / window();
  const open = signal(false);
  return (
    <HoverCard
      open={open()}
      onOpenChange={(e) => open.set(e.open)}
      openDelay={120}
      closeDelay={160}
      placement="top"
      align="end"
      offset={8}
      popupStyle={{ ...CARD.popup }}
      popupStartingStyle={CARD.away}
      popupEndingStyle={CARD.away}
      popupMacos={CARD.macos}
      trigger={
        <View role="button" accessibilityLabel={`Context ${Math.round(share() * 100)}% full`} style={{ width: pressed(CONTROL.medium.height), height: pressed(CONTROL.medium.height), borderRadius: pressed(CONTROL.medium.height) / 2, backgroundColor: open() ? QUIET.held.backgroundColor : QUIET.rest }} hoverStyle={open() ? {} : QUIET.hover} class="items-center justify-center">
          <Ring share={share()} />
        </View>
      }
    >
      <View style={{ width: 236, padding: SPACE.text, gap: SPACE.row }}>
        <View style={{ gap: SPACE.row }} class="flex-row items-center">
          <Ring share={share()} size={38} />
          <View>
            <Text style={{ fontVariant: ["tabular-nums"], fontSize: 17, lineHeight: 21, fontWeight: "600", color: INK.text }}>{`${Math.round(share() * 100)}%`}</Text>
            <Text style={{ fontVariant: ["tabular-nums"], fontSize: 12, lineHeight: 16, color: INK.quiet }}>{`${tokens(usage().tokens)} of ${tokens(window())} tokens`}</Text>
          </View>
        </View>
        <View style={{ gap: SPACE.group }}>
          <Figure name="Read from cache">{`${Math.round(usage().cached * 100)}%`}</Figure>
          <Figure name="Cost of this chat">{money(usage().cost)}</Figure>
        </View>
        <Compact view={props.view} />
      </View>
    </HoverCard>
  );
}

function Figure(props: { name: string; children: JSX.Element }) {
  return (
    <View class="flex-row justify-between">
      <Text style={{ fontSize: 12, lineHeight: 17, color: INK.quiet }}>{props.name}</Text>
      <Text style={{ fontVariant: ["tabular-nums"], fontSize: 12, lineHeight: 17, color: INK.text }}>{props.children}</Text>
    </View>
  );
}

function Compact(props: { view: string }) {
  const can = () => {
    const last = read(items)?.(props.view).at(-1);
    return last?.kind === "turn" && !!last.ended;
  };
  return (
    <View
      onPress={() => read(actions)?.compact(props.view)}
      disabled={!can()}
      role="button"
      accessibilityLabel="Compact Context"
      style={{ marginTop: SPACE.group, height: CONTROL.medium.height, borderRadius: CONTROL.medium.height / 2, backgroundColor: BUTTON.rest }}
      hoverStyle={BUTTON.hover}
      activeStyle={BUTTON.held}
      disabledStyle={OFF}
      class="items-center justify-center"
    >
      <Text style={{ fontSize: 12.5, fontWeight: "500", color: INK.text }}>Compact Context</Text>
    </View>
  );
}
