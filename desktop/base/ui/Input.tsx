// A one-line text field without decoration, and the button that clears one.

import { type JSX, View } from "nsh";
import { Input as Native, type InputProps } from "nsh/base";
import { INK } from "../look";
import { Icon } from "./Icon";

export function Input(props: InputProps & { class?: string }): JSX.Element {
  return <Native {...props} class={`border-0 bg-transparent p-0 text-[13px] text-ink caret-brand shadow-none placeholder:text-quiet dark:bg-transparent ${props.class ?? ""}`} />;
}

export function Clear(props: { onPress: () => void }) {
  return (
    <View onPress={props.onPress} hitSlop={8} role="button" accessibilityLabel="Clear" style={{ width: 15, height: 15, borderRadius: 7.5, backgroundColor: INK.quiet }} hoverStyle={{ backgroundColor: INK.soft }} activeStyle={{ backgroundColor: INK.strong }} class="items-center justify-center">
      <Icon name="x" size={10} color={INK.raised} />
    </View>
  );
}
