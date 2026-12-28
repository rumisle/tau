import { createMotion, token, View } from "nsh";
import { INK } from "../../look";
import { dark } from "../../theme";

export function ChatDot(props: { working: boolean; unread: boolean; color?: string }) {
  return (
    <If when={props.working} else={<If when={props.unread}><View style={{ ...DOT, backgroundColor: props.color ?? INK.accent }} /></If>}>
      <Working color={props.color} />
    </If>
  );
}
const DOT = { width: 7, height: 7, borderRadius: 3.5 };

function Working(props: { color?: string }) {
  const pulse = createMotion({ enter: { duration: 1400, iterations: "infinite", easing: "easeInOut", keyframes: { opacity: [1, 0.4, 1], scale: [1, 0.8, 1] } } });
  return <View style={{ ...DOT, backgroundColor: props.color ?? INK.accent, ...pulse.style }} />;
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
