import { Canvas, createMotion, effect, signal, Text, View, type JSX } from "nsh";
import { HoverCard } from "nsh/base";
import { BUTTON, CARD, CHAT, CONTROL, INK, OFF, QUIET, SPACE } from "../../look";
import { money } from "../../server/usage";
import { pressed, z } from "../../zoom";
import { SPRING_PHYSICS } from "../../motion";
import * as C from "../../chat";
import * as M from "../../models";
import * as X from "../../transcript";
import { tokens } from "./parts";
import { shade } from "../../theme";

/** Above this, tau starts to compact on its own. */
const NEARLY = 0.8;

export function Ring(props: { share: number; size?: number }) {
  const size = () => props.size ?? CHAT.ring.size;
  const width = () => (CHAT.ring.width / CHAT.ring.size) * size() * (props.size ? 0.8 : 1);
  const fill = createMotion({ initial: { scaleX: props.share } });
  effect(() => {
    fill.play({ keyframes: { scaleX: [Math.min(1, props.share)] }, spring: SPRING_PHYSICS });
  });
  return (
    <Canvas
      style={{ width: size(), height: size() }}
      draw={(cx) => {
        const c = size() / 2;
        const r = (size() - width()) / 2;
        cx.lineWidth = width();
        cx.lineCap = "round";
        cx.strokeStyle = shade(0.11);
        cx.beginPath();
        cx.arc(c, c, r, 0, 2 * Math.PI);
        cx.stroke();
        cx.strokeStyle = props.share > NEARLY ? INK.warm : INK.quiet;
        cx.beginPath();
        cx.arc(c, c, r, -Math.PI / 2, fill.scaleX.interpolate({ inputRange: [0, 1], outputRange: [-Math.PI / 2, 1.5 * Math.PI] }));
        cx.stroke();
      }}
    />
  );
}

export function ContextRing(props: { view: string }) {
  const usage = () => X.transcriptOf(props.view).usage;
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
    const items = X.transcriptOf(props.view).items;
    return !X.runningTurn(props.view) && items.length > 0 && items[items.length - 1].kind === "turn";
  };
  return (
    <View
      onPress={() => C.compact(props.view)}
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
