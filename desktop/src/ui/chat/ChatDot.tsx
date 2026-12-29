import { createMotion, token, untracked, View } from "nsh";
import { INK } from "../../look";
import { round } from "../../motion";
import { dark } from "../../theme";

export function ChatDot(props: { working: boolean; unread: boolean; color?: string }) {
  return (
    <If when={props.working} else={<If when={props.unread}><View style={{ ...DOT, backgroundColor: props.color ?? INK.accent }} /></If>}>
      <Working color={props.color} />
    </If>
  );
}
const DOT = { width: 7, height: 7, borderRadius: 3.5 };

/** Three dots that light up in turn. */
export function Working(props: { color?: string }) {
  return (
    <View style={{ gap: 2 }} class="flex-row items-center">
      <Each of={[0, 1, 2]}>{(n) => <Dot at={untracked(n)} color={props.color} />}</Each>
    </View>
  );
}

const REST = 0.4;
function Dot(props: { at: number; color?: string }) {
  // Twelve steps a round: each dot lights up for two, one step after the dot before.
  const opacity = Array.from({ length: 13 }, (_, step) => (step === untracked(() => props.at) + 1 ? 1 : REST));
  const light = createMotion({ initial: { opacity: REST } });
  light.play({ keyframes: { opacity }, ...round() });
  return <View style={{ width: 4, height: 4, borderRadius: 2, backgroundColor: props.color ?? INK.accent, ...light.style }} />;
}

/** Two circles, because the background of a rounded border shows past its corners. */
export function Corner(props: { right: number; top: number; ring?: number }) {
  const ring = () => (dark() ? 1 : (props.ring ?? 1.5));
  return (
    <View style={{ position: "absolute", right: props.right, top: props.top, width: 8, height: 8, padding: ring(), borderRadius: 4, backgroundColor: dark() ? "transparent" : token("field") }}>
      <View style={{ width: 8 - 2 * ring(), height: 8 - 2 * ring(), borderRadius: 4 - ring(), backgroundColor: INK.accent }} />
    </View>
  );
}
