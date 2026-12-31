// The controls, as "tau/ui".

import { Canvas, createMotion, effect, Text, View } from "nsh";
import { Tooltip } from "nsh/base";
import { SPRING_PHYSICS } from "../base/motion";
import { shade } from "../base/theme";
import { CHAT, CONTROL, edged, INK, KEYCAP_FADE, over, QUIET, RADIUS, RAISED, SPACE } from "../base/look";
export { Icon, type IconName, PALETTE, TabIcon } from "../base/ui/Icon";
export { moved, windowButtons } from "./pointer";
export { ChatDot, Corner, Working } from "../base/ui/chat/ChatDot";
export { ProviderLogo, providerName } from "./provider";
export { follower } from "../base/ui/follow";
export { INSTALLER, MOD_KEY, NOTIFICATION_SETTINGS, SHOW_FILE, SYSTEM_SETTINGS } from "../base/system";
export { Clear, Input } from "../base/ui/Input";
export { Badge, Choose, Group, Press, Row, Rule, Segments, SEGMENTS, SET, Sheet, Toggle } from "../base/ui/settings/parts";

/** Above this, tau starts to compact on its own. */
const NEARLY = 0.8;

/** How full something is. */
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

export function Keycap(props: { text: string; shown?: () => boolean }) {
  const fade = createMotion({ enter: { duration: KEYCAP_FADE.in, easing: "easeOut", keyframes: { opacity: [0, 1] } } });
  effect(() => {
    if (props.shown && !props.shown()) {
      fade.play({ duration: KEYCAP_FADE.out, easing: "easeIn", keyframes: { opacity: [1, 0] } });
    }
  });
  return (
    <View
      style={{ opacity: fade.opacity, height: 17, minWidth: 22, paddingHorizontal: SPACE.group, borderRadius: RADIUS.mark, ...edged(), backgroundColor: over(0.6) }}
      class="items-center justify-center"
    >
      <Text class="text-[10.5px] text-soft">{props.text}</Text>
    </View>
  );
}

export function Hint(props: { label: string; keys?: string; end?: boolean }) {
  return (
    <Tooltip placement="bottom" align={props.end ? "end" : "center"} offset={9} style={{ minHeight: CONTROL.small.height, paddingHorizontal: SPACE.part, gap: SPACE.near, borderRadius: RADIUS.mark + SPACE.group, ...RAISED.high }} class="flex-row items-center">
      <Text class="text-[12px] text-strong">{props.label}</Text>
      <If when={props.keys}>{(k) => <Keycap text={k()} />}</If>
    </Tooltip>
  );
}

/** The lesser of two buttons. */
export function Later(props: { label: string; onPress: () => void }) {
  return (
    <View onPress={props.onPress} role="button" accessibilityLabel={props.label} style={{ height: CONTROL.medium.height, paddingHorizontal: SPACE.text - 2, borderRadius: CONTROL.medium.height / 2 }} hoverStyle={QUIET.hover} activeStyle={QUIET.held} class="justify-center">
      <Text style={{ fontSize: 12.5, color: INK.soft }}>{props.label}</Text>
    </View>
  );
}
