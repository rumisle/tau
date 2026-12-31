import { Text, View } from "nsh";
import { SPACE } from "tau/look";
import { Group, Picture, PICTURE_RING } from "tau/settings";
import { dark, derive, mix, picked, pickTheme, type Theme, THEMES } from "tau/theme";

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

/** A window in the theme's colours, with one pane. */
function Swatch(props: { theme: Theme; dark: boolean }) {
  const c = () => derive(props.dark ? props.theme.dark : props.theme.light, props.dark);
  const line = (width: number) => <View style={{ width, height: 3, borderRadius: 1.5, backgroundColor: mix(c().pane, c().ink, 0.34) }} />;
  return (
    <View style={{ width: 98, height: 62, padding: 7, paddingTop: 13, backgroundImage: `linear-gradient(150deg, ${c().wash}, ${c().glow})`, boxShadow: `inset 0 0 0 1px ${c().edge}`, borderRadius: 11 }}>
      <View style={{ position: "absolute", left: 8, top: 5, width: 26, height: 5, borderRadius: 2.5, backgroundColor: mix(c().wash, c().ink, 0.22) }} />
      <View style={{ paddingHorizontal: 7, paddingVertical: 6, backgroundColor: c().pane, borderRadius: 6 }} class="flex-1 justify-between">
        <View class="flex-row items-start justify-between">
          <Text style={{ fontSize: 13, lineHeight: 15, fontWeight: "600", color: c().ink }}>Aa</Text>
          <View style={{ width: 24, height: 9, borderRadius: 4.5, backgroundColor: mix(c().pane, c().brand, props.dark ? 0.3 : 0.2) }} />
        </View>
        <View class="flex-row items-end justify-between">
          <View style={{ gap: 3 }}>
            {line(38)}
            {line(24)}
          </View>
          <View style={{ width: 9, height: 9, borderRadius: 4.5, backgroundColor: c().brand }} />
        </View>
      </View>
    </View>
  );
}
