import { createMotion, Text, untracked, View, type ViewStyle } from "nsh";
import { Window } from "nsh/desktop";
import { SPRING_PHYSICS } from "../base/motion";
import { said } from "../base/notice";
import * as S from "./state";
import { DARK, SPACE } from "../base/look";

/** Shows a notice in the window it belongs to. `settings`: in that of the settings, which may be closed by then. */
export function Notice(props: { settings?: true }) {
  const w = untracked(() => props.settings) ? undefined : S.here();
  const at = () => (said()!.at === "settings" ? (Window.get("settings") ? undefined : S.workspace().windows[0].id) : S.win(said()!.at).id);
  const mine = () => (said() && at() === w ? [said()!] : []);
  const place = () => (w === undefined ? { left: 0, right: 0, bottom: 28 } : { left: S.areas()[w]?.x ?? 0, ...(S.areas()[w] ? { width: S.areas()[w].w } : { right: 0 }), bottom: 172 });
  return (
    <Each of={mine()}>
      {(s) => <Line text={s().text} act={s().act} place={place()} />}
    </Each>
  );
}

function Line(props: { text: string; act?: { label: string; run: () => void }; place: ViewStyle }) {
  const come = createMotion({ enter: { spring: SPRING_PHYSICS, keyframes: { opacity: [0, 1], translateY: [10, 0] } } });
  return (
    <View style={{ position: "absolute", ...props.place, zIndex: 25, pointerEvents: "box-none", ...come.style }} class="items-center">
      <View onPress={() => said.set(null)} style={{ maxWidth: 560, paddingHorizontal: SPACE.text + 2, paddingVertical: 9, ...DARK.notice, gap: SPACE.text }} class="flex-row items-center">
        <Text style={{ numberOfLines: 2, fontSize: 12.5, lineHeight: 17, color: DARK.ink }}>{props.text}</Text>
        <If when={props.act}>
          {(a) => (
            <View onPress={() => (said.set(null), a().run())} hitSlop={8} role="button" accessibilityLabel={a().label} style={{ opacity: 0.75 }} hoverStyle={{ opacity: 1 }}>
              <Text style={{ fontSize: 12.5, lineHeight: 17, fontWeight: "600", color: DARK.ink }}>{a().label}</Text>
            </View>
          )}
        </If>
      </View>
    </View>
  );
}
