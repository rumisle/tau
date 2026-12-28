import { Text, View } from "nsh";
import { dark } from "../../theme";
import { derive, mix, picked, pickTheme, type Theme, THEMES } from "../../themes";
import { SPACE } from "../../look";
import { Picture, PICTURE_RING } from "../Sketch";
import { Group } from "./parts";

export function Themes() {
  const list = (look: "light" | "dark") => (
    <Group title={look === "light" ? "Light Mode" : "Dark Mode"} words={dark() === (look === "dark") ? "Active" : undefined}>
      <View style={{ paddingHorizontal: SPACE.row - PICTURE_RING, paddingVertical: SPACE.row, rowGap: SPACE.row }} class="flex-row flex-wrap justify-between">
        <Each of={THEMES} key={(t) => t.id}>
          {(t) => (
            <Picture label={t().name} on={picked()[look] === t().id} onPress={() => pickTheme({ [look]: t().id })}>
              <Swatch theme={t()} dark={look === "dark"} />
            </Picture>
          )}
        </Each>
      </View>
    </Group>
  );
  return (
    <>
      {list("light")}
      {list("dark")}
    </>
  );
}

function Swatch(props: { theme: Theme; dark: boolean }) {
  const c = () => derive(props.dark ? props.theme.dark : props.theme.light, props.dark);
  const line = (width: number, share: number) => <View style={{ width, height: 3, borderRadius: 1.5, backgroundColor: mix(c().pane, c().ink, share) }} />;
  return (
    <View style={{ width: 98, height: 62, padding: 9, backgroundColor: c().pane, boxShadow: `inset 0 0 0 1px ${c().edge}`, borderRadius: 11 }} class="justify-between">
      <View class="flex-row items-start justify-between">
        <Text style={{ fontSize: 15, lineHeight: 18, fontWeight: "600", color: c().ink }}>Aa</Text>
        <View style={{ width: 34, height: 11, borderRadius: 5.5, backgroundColor: mix(c().pane, c().ink, 0.1) }} />
      </View>
      <View class="flex-row items-end justify-between">
        <View style={{ gap: 4 }}>
          {line(46, 0.34)}
          {line(30, 0.34)}
        </View>
        <View style={{ width: 13, height: 13, borderRadius: 6.5, backgroundColor: c().brand }} />
      </View>
    </View>
  );
}
