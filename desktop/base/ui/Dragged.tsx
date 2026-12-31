import { Text, View } from "nsh";
import { CONTROL, INK, RAISED, SPACE } from "../look";
import { Icon, type IconName } from "./Icon";

export function DragPill(props: { icon: IconName; label: string }) {
  return (
    <View style={{ height: CONTROL.medium.height, maxWidth: 260, paddingLeft: SPACE.text - 2, paddingRight: SPACE.text, gap: SPACE.near, borderRadius: CONTROL.medium.height / 2, ...RAISED.high }} class="flex-row items-center">
      <Icon name={props.icon} size={14} color={INK.text} />
      <Text style={{ numberOfLines: 1, flexShrink: 1, fontSize: 12.5, color: INK.text }}>{props.label}</Text>
    </View>
  );
}
