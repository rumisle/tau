// A subagent, on its own among what was done, as it can outlast the turn. Pressing it opens its chat beside this one, and
// it can be dragged to where that is to be.

import { Text, untracked, View } from "nsh";
import { type Dragged, open } from "tau";
import { DragPill, duration, elapsed, Glint, Hint, z } from "tau/lines";
import { CHAT, edged, INK, over, SPACE } from "tau/look";
import { isRunning, type StepOf } from "tau/transcript";
import { Icon } from "tau/ui";
import { chatPage } from "extensions/chat";

const oneLine = (text: string) => {
  const lines = text.trim().split("\n");
  return lines.length > 1 ? `${lines[0]} …` : lines[0];
};

export function Card(props: { step: StepOf<"subagent"> }) {
  const s = () => props.step;
  const going = () => isRunning(s());
  const running = elapsed(() => (going() ? s().at : undefined));
  const c = CHAT.subagent;
  return (
    <View style={{ gap: CHAT.row.gap }} class="flex-row">
      <View style={{ width: CHAT.row.mark, height: 2 * c.mark }} class="justify-center">
        <Icon name="bot" size={CHAT.row.mark} color={going() ? INK.strong : INK.faint} />
      </View>
      <View
        testID={`subagent:${untracked(s).name}`}
        onPress={() => s().view && open(chatPage(s().view), "beside")}
        role="button"
        accessibilityLabel={`Open ${s().name}`}
        tooltip={<Hint label="Click to open, drag to split" />}
        dragValue={s().view ? ({ page: chatPage(s().view), beside: true } satisfies Dragged) : undefined}
        dragPreview={<DragPill icon="bot" label={s().name} />}
        style={{ flex: 1, minWidth: 0, paddingHorizontal: CHAT.card.text, paddingVertical: c.pad, gap: SPACE.line / 2, borderRadius: CHAT.card.radius, borderCurve: "continuous", ...edged(), backgroundColor: over(0.45) }}
        hoverStyle={{ backgroundColor: over(0.9) }}
        activeStyle={{ backgroundColor: over(0.2) }}
      >
        <View style={{ height: c.line, gap: z(8) }} class="flex-row items-center">
          <Text style={{ flexShrink: 0, fontSize: CHAT.small, fontWeight: "600", color: INK.text }}>{s().name}</Text>
          <Text style={{ numberOfLines: 1, flex: 1, fontSize: CHAT.small, color: INK.quiet }}>{oneLine(s().task)}</Text>
          <Text style={{ fontVariant: ["tabular-nums"], fontSize: CHAT.figure, color: INK.faint }}>{going() ? running() : duration(s().ms ?? 0)}</Text>
        </View>
        <If when={going()} else={<Text style={{ numberOfLines: 2, fontSize: CHAT.small, lineHeight: c.line, color: INK.strong }}>{s().result ?? "Stopped"}</Text>}>
          <View style={{ height: c.line }} class="flex-row items-center">
            <Glint text={s().doing ?? (s().view ? "Working" : "Starting")} />
          </View>
        </If>
      </View>
    </View>
  );
}
