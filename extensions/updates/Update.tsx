import { Text, View } from "nsh";
import { relaunch, updateReady } from "tau";
import { Hint } from "tau/lines";
import { CONTROL, INK, PRIMARY, SPACE } from "tau/look";

/** Relaunches into the version that is downloaded. */
export function Update(props: { label: string; height?: number }) {
  const height = () => props.height ?? CONTROL.small.height;
  return (
    <View
      onPress={relaunch}
      role="button"
      accessibilityLabel="Relaunch to Update"
      tooltip={<Hint label={`Relaunch into tau ${updateReady()}. Agents keep running.`} />}
      style={{ height: height(), paddingHorizontal: SPACE.text - 2, borderRadius: height() / 2, backgroundColor: PRIMARY.rest }}
      hoverStyle={PRIMARY.hover}
      activeStyle={PRIMARY.held}
      class="items-center justify-center"
    >
      <Text style={{ numberOfLines: 1, fontSize: 12.5, fontWeight: "500", color: INK.on }}>{props.label}</Text>
    </View>
  );
}
