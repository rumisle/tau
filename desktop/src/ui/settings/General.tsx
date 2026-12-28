import { openUrl, Text, View } from "nsh";
import { hintOf } from "../../commands";
import { INK, RULE, SPACE } from "../../look";
import { failed } from "../../notice";
import { allowed, askToNotify, notifying, setNotifying } from "../../server/notify";
import { order, setOrder } from "../../recent";
import * as S from "../../state";
import { type Appearance, appearance, setAppearance } from "../../theme";
import { setZoom, zoom, ZOOMS } from "../../zoom";
import { Picture, PICTURE_RING, Sketch } from "../Sketch";
import { Choose, Group, Press, Row, Toggle } from "./parts";

const LOOKS: { value: Appearance; label: string; look: "light" | "dark" | "both" }[] = [
  { value: "system", label: "Auto", look: "both" },
  { value: "light", label: "Light", look: "light" },
  { value: "dark", label: "Dark", look: "dark" },
];
const TABS = [
  { value: "tabs" as const, label: "Top" },
  { value: "sidebar" as const, label: "Sidebar" },
];
const ORDERS = [
  { value: "bar" as const, label: "The next tab" },
  { value: "used" as const, label: "The last used tab" },
];
const SYSTEM_NOTIFICATIONS = "x-apple.systempreferences:com.apple.Notifications-Settings.extension";

export function General() {
  const heading = (words: string) => <Text style={{ paddingLeft: PICTURE_RING, paddingBottom: SPACE.near, fontSize: 12.5, lineHeight: 16, fontWeight: "500", color: INK.soft }}>{words}</Text>;
  return (
    <>
      <Group title="Appearance">
        <View style={{ paddingHorizontal: SPACE.row - PICTURE_RING, paddingTop: SPACE.row, paddingBottom: SPACE.row }} class="flex-row">
          <View>
            {heading("Color scheme")}
            <View style={{ gap: 4 }} class="flex-row">
              <Each of={LOOKS}>
                {(l) => (
                  <Picture label={l().label} on={appearance() === l().value} onPress={() => setAppearance(l().value)}>
                    <Sketch tabs={S.style()} look={l().look} />
                  </Picture>
                )}
              </Each>
            </View>
          </View>
          <View class="flex-1 items-center">
            <View style={{ flex: 1, width: RULE.width, backgroundColor: RULE.color }} />
          </View>
          <View>
            {heading("Tab layout")}
            <View style={{ gap: 4 }} class="flex-row">
              <Each of={TABS}>
                {(t) => (
                  <Picture label={t().label} on={S.style() === t().value} onPress={() => S.setStyle(t().value)}>
                    <Sketch tabs={t().value} />
                  </Picture>
                )}
              </Each>
            </View>
          </View>
        </View>
        <Row label="Text size" detail="In chats">
          <Choose label="Text Size" of={ZOOMS.map((s) => ({ value: s, label: `${Math.round(s * 100)}%` }))} value={zoom()} onPick={setZoom} />
        </Row>
      </Group>
      <Group title="Tabs">
        <Row label={`${hintOf("Next Tab") ?? "Next Tab"} goes to`}>
          <Choose label="Next Tab goes to" of={ORDERS} value={order()} onPick={setOrder} />
        </Row>
      </Group>
      <Group title="Notifications">
        <Row label="When a chat finishes" detail={allowed() === "denied" ? "Turned off in System Settings" : undefined}>
          <If
            when={allowed() === "denied"}
            else={<Toggle label="When a chat finishes" on={allowed() === "granted" && notifying()} onChange={(on) => (setNotifying(on), on && allowed() !== "granted" && void askToNotify())} />}
          >
            <Press label="Open System Settings" onPress={() => void openUrl(SYSTEM_NOTIFICATIONS).catch(failed("Couldn't open System Settings"))} />
          </If>
        </Row>
      </Group>
    </>
  );
}
