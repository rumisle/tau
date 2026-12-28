// The parts the setup pages are made of.

import { createMotion, effect, keymap, signal, Text, untracked, View, type JSX } from "nsh";
import { popup } from "../commands";
import { BUTTON, CONTROL, INK, PRIMARY, QUIET, RAISED, SPACE } from "../look";
import { SPRING_PHYSICS } from "../motion";
import { Icon, type IconName } from "./Icon";
import { Input } from "./Input";

export const WIDTH = 420;

export function Page(props: { children: JSX.Element }) {
  const come = createMotion({ enter: { spring: SPRING_PHYSICS, keyframes: { opacity: [0, 1], translateX: [28, 0] } } });
  return (
    <View style={{ flex: 1, paddingHorizontal: SPACE.page, paddingBottom: SPACE.section }} class="items-center justify-center">
      <View style={{ width: "100%", maxWidth: WIDTH, gap: SPACE.page, ...come.style }} class="items-center">
        {props.children}
      </View>
    </View>
  );
}

export function Tile(props: { icon: IconName; tint: [string, string]; size?: number }) {
  const size = () => props.size ?? 64;
  return (
    <View
      style={{
        width: size(),
        height: size(),
        borderRadius: size() * 0.235,
        borderCurve: "continuous",
        backgroundImage: `linear-gradient(to bottom, ${props.tint[0]}, ${props.tint[1]})`,
        boxShadow: "inset 0 1px 0 rgba(255, 255, 255, 0.35), 0 4px 14px rgba(0, 0, 0, 0.14)",
      }}
      class="items-center justify-center"
    >
      <Icon name={props.icon} size={size() * 0.54} color="#ffffff" />
    </View>
  );
}

export function Head(props: { icon?: IconName; tint?: [string, string]; title: string; words?: string; bad?: boolean }) {
  return (
    <>
      {props.icon ? <Tile icon={props.icon} tint={props.tint!} /> : null}
      <View style={{ gap: SPACE.part }} class="items-center">
        <Text style={{ fontSize: 21, lineHeight: 27, fontWeight: "600", letterSpacing: -0.2, textAlign: "center", color: INK.text }}>{props.title}</Text>
        <If when={props.words}>
          <Text style={{ fontSize: 13.5, lineHeight: 19, textAlign: "center", color: props.bad ? INK.bad : INK.soft }}>{props.words}</Text>
        </If>
      </View>
    </>
  );
}

export function Button(props: { label: string; quiet?: boolean; onPress: () => void }) {
  return (
    <View
      onPress={props.onPress}
      role="button"
      accessibilityLabel={props.label}
      style={{ height: CONTROL.large.height, minWidth: 132, paddingHorizontal: SPACE.page, borderRadius: CONTROL.large.height / 2, backgroundColor: (props.quiet ? BUTTON : PRIMARY).rest }}
      hoverStyle={(props.quiet ? BUTTON : PRIMARY).hover}
      activeStyle={(props.quiet ? BUTTON : PRIMARY).held}
      class="items-center justify-center"
    >
      <Text style={{ fontSize: 13.5, fontWeight: "500", color: props.quiet ? INK.strong : INK.on }}>{props.label}</Text>
    </View>
  );
}

export function Later(props: { label: string; onPress: () => void }) {
  return (
    <View onPress={props.onPress} role="button" accessibilityLabel={props.label} style={{ height: CONTROL.medium.height, paddingHorizontal: SPACE.text - 2, borderRadius: CONTROL.medium.height / 2 }} hoverStyle={QUIET.hover} activeStyle={QUIET.held} class="justify-center">
      <Text style={{ fontSize: 12.5, color: INK.soft }}>{props.label}</Text>
    </View>
  );
}

export function Field(props: {
  id?: string;
  value: string;
  onChange: (value: string) => void;
  onPaste?: (text: string) => void;
  onSubmit: () => void;
  onStep?: (d: 1 | -1) => void;
  placeholder: string;
  masked?: boolean;
  autoFocus?: boolean;
  action?: { label: string; run: () => void };
}) {
  const within = signal(false);
  const step = untracked(() => props.onStep);
  if (step) useKeys(within, { up: () => step(-1), down: () => step(1) }, "always");
  return (
    <View
      style={{ alignSelf: "stretch", height: CONTROL.field.height, paddingLeft: SPACE.text, paddingRight: 5, gap: SPACE.part, borderRadius: CONTROL.field.height / 2, ...RAISED.low }}
      class="flex-row items-center"
    >
      <Input
        testID={props.id}
        value={props.value}
        placeholder={props.placeholder}
        masked={props.masked}
        autoFocus={props.autoFocus}
        autoCapitalize="none"
        autoCorrect={false}
        submitBehavior="submit"
        onPaste={(e) => props.onPaste?.(e.text)}
        onChange={(e) => props.onChange(e.value)}
        onSubmit={props.onSubmit}
        onFocus={() => within.set(true)}
        onBlur={() => within.set(false)}
        class="flex-1 text-[13.5px]"
      />
      <If when={props.action}>
        {(a) => (
          <View onPress={a().run} role="button" accessibilityLabel={a().label} style={{ height: CONTROL.field.height - 10, paddingHorizontal: SPACE.text, borderRadius: CONTROL.field.height / 2 - 5, backgroundColor: PRIMARY.rest }} hoverStyle={PRIMARY.hover} activeStyle={PRIMARY.held} class="justify-center">
            <Text style={{ fontSize: 12.5, fontWeight: "500", color: INK.on }}>{a().label}</Text>
          </View>
        )}
      </If>
    </View>
  );
}

/** Bound only while the pane has the focus and no menu is open. */
export function useKeys(on: () => boolean, keys: Record<string, () => void>, when?: "always") {
  effect(() => {
    if (on() && !popup()) return keymap.bind(keys, when && { when });
  });
}
