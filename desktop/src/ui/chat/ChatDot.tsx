import { token, untracked, View } from "nsh";
import { beat } from "../../beat";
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

/** Three dots that light up in turn. */
export function Working(props: { color?: string }) {
  const turn = beat(1200, 5);
  /** 1 when it is dot n's turn, 0 when it is another's. */
  const lit = (n: number) => Math.max(0, 1 - Math.abs(((3 * turn() - n + 4.5) % 3) - 1.5));
  return (
    <View style={{ gap: 2 }} class="flex-row items-center">
      <Each of={[0, 1, 2]}>{(n) => <View style={{ width: 4, height: 4, borderRadius: 2, backgroundColor: props.color ?? INK.accent, opacity: 0.35 + 0.65 * lit(untracked(n)) }} />}</Each>
    </View>
  );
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
