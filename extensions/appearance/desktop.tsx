import { View } from "nsh";
import { commands, extension, settingsGroups, settingsPages } from "tau";
import { setZoom, zoom, ZOOMS } from "tau/lines";
import { Choose, Picture, Row, Sketch } from "tau/settings";
import { type Appearance, appearance, setAppearance, THEMES, toggleDark } from "tau/theme";
import { Themes } from "./Themes";

const LOOKS: { value: Appearance; label: string; look: "light" | "dark" | "both" }[] = [
  { value: "system", label: "Auto", look: "both" },
  { value: "light", label: "Light", look: "light" },
  { value: "dark", label: "Dark", look: "dark" },
];

export default extension((tau) => {
  tau.add(commands, { id: "toggle", title: "Toggle Dark Mode", order: 61, finds: "Light Mode Appearance", run: toggleDark });
  tau.add(settingsGroups, {
    page: "general",
    title: "Appearance",
    beside: "Color scheme",
    order: 1,
    finds: ["Color Scheme", "Dark Mode"],
    Draw: () => (
      <View style={{ gap: 4 }} class="flex-row">
        <Each of={LOOKS}>
          {(l) => (
            <Picture label={l().label} on={appearance() === l().value} onPress={() => setAppearance(l().value)}>
              <Sketch tabs="tabs" look={l().look} />
            </Picture>
          )}
        </Each>
      </View>
    ),
  });
  tau.add(settingsGroups, {
    page: "general",
    title: "Appearance",
    order: 1.2,
    finds: ["Text Size", "Font", "Zoom"],
    Draw: () => (
      <Row label="Text size" detail="In chats">
        <Choose label="Text Size" of={ZOOMS.map((s) => ({ value: s, label: `${Math.round(s * 100)}%` }))} value={zoom()} onPick={setZoom} />
      </Row>
    ),
  });
  tau.add(settingsPages, { title: "Themes", icon: "palette", tint: ["#ff9f5a", "#e0457b"], finds: ["Accent Color", ...THEMES.map((t) => t.name)], Draw: () => <Themes /> });
});
