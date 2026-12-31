// A widget in the chat it was made in. It looks and works as a subagent's card: pressed it opens beside, and it can be
// dragged to where it is to be.

import { Text, View } from "nsh";
import { type Dragged, open, read } from "tau";
import { DragPill, Glint, Hint, z } from "tau/lines";
import { CHAT, edged, INK, over, SPACE } from "tau/look";
import { Icon } from "tau/ui";
import type { Call } from "extensions/chat";
import { type Made, widgetPage, widgets } from "./contract";

export function Card(props: { call: Call }) {
  const made = () => props.call.result?.details as Made | undefined;
  const id = () => made()?.widget ?? (props.call.args.id as string | undefined);
  const it = () => read(widgets)?.find((x) => x.id === id());
  const name = () => it()?.name ?? (props.call.args.name as string | undefined) ?? "Widget";
  const written = () => String(props.call.args.html ?? "").length;
  const page = () => (it() ? widgetPage(it()!.id) : undefined);
  const c = CHAT.subagent;
  return (
    <View style={{ gap: CHAT.row.gap }} class="flex-row">
      <View style={{ width: CHAT.row.mark, height: 2 * c.mark }} class="justify-center">
        <Icon name="layers" size={CHAT.row.mark} color={made() ? INK.faint : INK.strong} />
      </View>
      <View
        testID={`widget-card:${id() ?? ""}`}
        onPress={() => page() && open(page()!, "beside")}
        role="button"
        accessibilityLabel={`Open ${name()}`}
        tooltip={page() ? <Hint label="Click to open, drag to split" /> : undefined}
        dragValue={page() ? ({ page: page()!, beside: true } satisfies Dragged) : undefined}
        dragPreview={<DragPill icon="layers" label={name()} />}
        style={{ flex: 1, minWidth: 0, paddingHorizontal: CHAT.card.text, paddingVertical: c.pad, gap: SPACE.line / 2, borderRadius: CHAT.card.radius, borderCurve: "continuous", ...edged(), backgroundColor: over(0.45) }}
        hoverStyle={{ backgroundColor: over(0.9) }}
        activeStyle={{ backgroundColor: over(0.2) }}
      >
        <View style={{ height: c.line, gap: z(8) }} class="flex-row items-center">
          <Text style={{ flex: 1, numberOfLines: 1, fontSize: CHAT.small, fontWeight: "600", color: INK.text }}>{name()}</Text>
        </View>
        <View style={{ height: c.line }} class="flex-row items-center">
          <If when={made()} else={<Glint text={props.call.args.action === "edit" ? "Editing" : written() > 1000 ? `Writing, ${Math.round(written() / 1000)} KB` : "Writing"} />}>
            {(m) => <Text style={{ fontSize: CHAT.small, color: INK.quiet }}>{it() ? (m().version > 1 ? `Widget, version ${m().version}` : "Widget") : "Removed"}</Text>}
          </If>
        </View>
      </View>
    </View>
  );
}
