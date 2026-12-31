// Where the tabs are, asked at the first launch.

import { View } from "nsh";
import { SPACE } from "tau/look";
import { Button, Head, Page, Picture, Sketch, useKeys } from "tau/settings";
import { atSide, setSide } from "./state";

export function Side(props: { focused: boolean; onNext: () => void }) {
  useKeys(() => props.focused, { enter: props.onNext, left: () => setSide(false), right: () => setSide(true) });
  return (
    <Page>
      <Head icon="layers" tint={["#6fb1ff", "#0a63ef"]} title="Tab Layout" />
      <View style={{ gap: SPACE.page }} class="flex-row">
        <Each of={[{ side: false, label: "Top" }, { side: true, label: "Sidebar" }]}>
          {(l) => (
            <Picture size={2.4} label={l().label} on={atSide() === l().side} onPress={() => setSide(l().side)}>
              <Sketch size={2.4} tabs={l().side ? "sidebar" : "tabs"} />
            </Picture>
          )}
        </Each>
      </View>
      <Button label="Continue" onPress={props.onNext} />
    </Page>
  );
}
