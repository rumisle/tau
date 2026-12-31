import { List, Text, View } from "nsh";
import { currentWindow } from "nsh/desktop";
import { type Dragged, read, trouble } from "tau";
import { DragPill } from "tau/lines";
import { INK, QUIET, RADIUS, SPACE } from "tau/look";
import { ChatDot } from "tau/ui";
import * as S from "tau/workspace";
import { type Chat, chatPage, chats } from "extensions/chat";
import { Panes } from "extensions/panes";

const WIDTH = 256;
const TOP = 46;
const GAP = 8;
const ROW = 46;

/** The chat in the list whose tab the window shows. */
export function shown(w: string): string | undefined {
  const here = Object.values(S.tab(w).pages).flatMap((p) => (p.kind === "chat" ? [p.key] : []));
  return (read(chats) ?? []).find((c) => here.includes(c.id))?.id;
}

export function ChatList() {
  const w = currentWindow().id;
  const all = () => read(chats) ?? [];
  const alone = () => !!S.win(w).alone;
  const area = () => {
    const { w: width, h } = S.windowSizes()[w] ?? { w: 0, h: 0 };
    const left = alone() ? GAP : WIDTH;
    return { x: left, y: GAP, w: Math.max(0, width - left - GAP), h: Math.max(0, h - 2 * GAP) };
  };
  return (
    <View class="flex-1">
      <If when={!alone()}>
        <View style={{ position: "absolute", left: 0, top: 0, bottom: 0, width: WIDTH }}>
          <View desktop={{ windowDrag: true }} style={{ height: TOP }} />
          <List each={all()} keyExtractor={(c) => c.id} estimatedItemSize={ROW + 2} style={{ flex: 1 }} fadingEdgeLength={{ start: 14 }} empty={<Text style={{ padding: SPACE.page, fontSize: 12.5, color: INK.quiet }}>{trouble() ? "" : "No chats"}</Text>}>
            {(c) => <ChatRow chat={c()} on={c().id === shown(w)} onPress={() => S.visit(w, chatPage(c().id))} />}
          </List>
          <If when={trouble()}>
            {(words) => <Text style={{ numberOfLines: 2, paddingHorizontal: SPACE.page, paddingVertical: SPACE.row, fontSize: 11.5, lineHeight: 15, color: INK.quiet }}>{words()}</Text>}
          </If>
        </View>
      </If>
      <Panes area={area()} corner={alone() ? { w: 87, h: TOP } : undefined} />
    </View>
  );
}

function ChatRow(props: { chat: Chat; on: boolean; onPress: () => void }) {
  const c = () => props.chat;
  return (
    <View style={{ paddingHorizontal: SPACE.row, paddingBottom: 2 }}>
      <View onPress={props.onPress} dragValue={{ page: chatPage(c().id) } satisfies Dragged} dragPreview={<DragPill icon="chatTab" label={c().title} />} role="tab" accessibilityLabel={c().title} accessibilityState={{ selected: props.on }} style={{ height: ROW, paddingHorizontal: SPACE.row, gap: SPACE.line, borderRadius: RADIUS.row, borderCurve: "continuous", backgroundColor: props.on ? QUIET.held.backgroundColor : QUIET.rest }} hoverStyle={props.on ? {} : QUIET.hover} class="justify-center">
        <View class="flex-row items-center" style={{ gap: SPACE.part }}>
          <Text style={{ flex: 1, numberOfLines: 1, fontSize: 13, lineHeight: 17, fontWeight: props.on || c().unread ? "600" : "400", color: INK.text }}>{c().title}</Text>
          <Text style={{ fontSize: 11, color: INK.quiet }}>{when(c().at)}</Text>
        </View>
        <View class="flex-row items-center" style={{ gap: SPACE.part }}>
          <Text style={{ flex: 1, numberOfLines: 1, fontSize: 11.5, lineHeight: 15, color: INK.quiet }}>{c().line}</Text>
          <ChatDot working={c().working} unread={c().unread && !props.on} />
        </View>
      </View>
    </View>
  );
}

const DAY = 86_400_000;
/** 14:05, then Mon, then Dec 3. */
export function when(at: number, now = Date.now()): string {
  if (!at) return "";
  const [d, today] = [new Date(at), new Date(now)];
  if (d.toDateString() === today.toDateString()) return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
  const midnight = new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime();
  if (midnight - at < 6 * DAY) return ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][d.getDay()];
  return `${["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][d.getMonth()]} ${d.getDate()}`;
}
