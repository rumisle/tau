// A small drawing of the window, for choosing a layout or an appearance.

import { type JSX, Text, untracked, View } from "nsh";
import { INK } from "../look";
import { MAC } from "../system";
import { dark } from "../theme";

type Tabs = "tabs" | "sidebar";
const LOOKS = {
  light: { ground: "#e3e8ee", line: "rgba(40, 60, 90, 0.16)", lit: "#ffffff", pane: "#ffffff", ink: "rgba(40, 60, 90, 0.18)" },
  dark: { ground: "#20262d", line: "rgba(230, 237, 243, 0.16)", lit: "#59616b", pane: "#0f1418", ink: "rgba(230, 237, 243, 0.24)" },
};
const PICTURE = { width: 73, height: 57 };
const WINDOW = { width: 50, height: 40 };

export function Sketch(props: { tabs: Tabs; look?: "light" | "dark" | "both"; size?: number }) {
  const n = untracked(() => props.size ?? 1);
  const look = () => props.look ?? (dark() ? "dark" : "light");
  const [width, height] = [WINDOW.width * n, WINDOW.height * n];
  return (
    <View style={{ width: PICTURE.width * n, height: PICTURE.height * n, backgroundImage: "linear-gradient(to bottom right, #1badff, #0a7cf2 55%, #0560cf)" }} class="items-center justify-center">
      <View style={{ width, height, borderRadius: 5 * n, borderCurve: "continuous", overflow: "hidden", boxShadow: `0 ${n}px ${4 * n}px rgba(0, 20, 60, 0.35)` }}>
        <Small tabs={props.tabs} look={look() === "dark" ? "dark" : "light"} n={n} />
        <If when={look() === "both"}>
          <View style={{ position: "absolute", left: width / 2, top: 0, width: width / 2, height, overflow: "hidden" }}>
            <View style={{ position: "absolute", left: -width / 2, top: 0 }}>
              <Small tabs={props.tabs} look="dark" n={n} />
            </View>
          </View>
        </If>
      </View>
    </View>
  );
}

function Small(props: { tabs: Tabs; look: "light" | "dark"; n: number }) {
  const { n, tabs } = untracked(() => ({ n: props.n, tabs: props.tabs }));
  const c = () => LOOKS[props.look];
  const dots = MAC && (
    <View style={{ gap: 1.5 * n }} class="flex-row items-center">
      <Each of={["#ff5f57", "#febc2e", "#28c840"]}>{(d) => <View style={{ width: 3 * n, height: 3 * n, borderRadius: 1.5 * n, backgroundColor: d() }} />}</Each>
    </View>
  );
  const tab = (lit: boolean, width: number) => <View style={{ width: width * n, height: 4 * n, borderRadius: 2 * n, backgroundColor: lit ? c().lit : c().line }} />;
  const words = (width: number) => <View style={{ width: width * n, height: 2 * n, borderRadius: n, backgroundColor: c().ink }} />;
  return (
    <View style={{ width: WINDOW.width * n, height: WINDOW.height * n, padding: 3 * n, gap: 3 * n, backgroundColor: c().ground, flexDirection: tabs === "tabs" ? "column" : "row" }}>
      {tabs === "tabs" ? (
        <View style={{ height: 4 * n, gap: 2 * n }} class="flex-row items-center">
          {dots}
          {tab(true, 13)}
          {tab(false, 13)}
        </View>
      ) : (
        <View style={{ width: 14 * n, gap: 2 * n }}>
          {dots && <View style={{ paddingBottom: n }}>{dots}</View>}
          {tab(true, 14)}
          {tab(false, 14)}
          {tab(false, 14)}
        </View>
      )}
      <View style={{ flex: 1, padding: 4 * n, gap: 2.5 * n, borderRadius: 3 * n, backgroundColor: c().pane }}>
        {words(tabs === "tabs" ? 26 : 13)}
        {words(tabs === "tabs" ? 32 : 16)}
        {words(tabs === "tabs" ? 18 : 9)}
      </View>
    </View>
  );
}

export const PICTURE_RING = 4;
export function Picture(props: { label: string; on: boolean; size?: number; onPress: () => void; children: JSX.Element }) {
  const n = untracked(() => props.size ?? 1);
  const radius = 11 * (n > 1 ? 1.35 : 1);
  return (
    <View onPress={props.onPress} role="radio" accessibilityState={{ checked: props.on }} accessibilityLabel={props.label} style={{ gap: 4 }} class="items-center">
      <View style={{ padding: PICTURE_RING / 2, borderRadius: radius + PICTURE_RING, borderCurve: "continuous", borderWidth: PICTURE_RING / 2, borderColor: props.on ? INK.accent : "transparent" }}>
        <View style={{ borderRadius: radius, borderCurve: "continuous", overflow: "hidden" }}>{props.children}</View>
      </View>
      <Text style={{ fontSize: n > 1 ? 12.5 : 11.5, lineHeight: 15, fontWeight: props.on ? "500" : "400", color: props.on ? INK.text : INK.soft }}>{props.label}</Text>
    </View>
  );
}
