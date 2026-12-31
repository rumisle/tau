import { Text, untracked, View } from "nsh";
import { TextView } from "nsh/base";
import { arrival, z } from "tau/lines";
import { CHAT, INK, TONE } from "tau/look";
import { dark } from "tau/theme";
import * as X from "tau/transcript";
import * as S from "tau/workspace";
import { copyLink } from "./actions";
import { inked, PARTS, PLAIN, plainOf, Quotable, selecting, sizes } from "./Answer";
import { marksOf } from "./find";
import { chatOf } from "./home";
import { openAt, openLink } from "./links";
import { hereIn, marksIn, Spot, standsAt } from "./Marks";

const COLOURS = [
  ["#2f78e0", "#6aa9ff"],
  ["#c9601a", "#ff9d5c"],
  ["#2b8f55", "#5fd08c"],
  ["#8a4fd6", "#bd90ff"],
  ["#c93a78", "#ff86b4"],
  ["#16879b", "#52cbe0"],
];

export function PostView(props: { post: X.Post; follows: boolean; view: string; pane: string }) {
  const w = S.here();
  const p = () => props.post;
  const mine = () => !p().from;
  const colour = () => COLOURS[(p().from?.chat ?? 0) % COLOURS.length][dark() ? 1 : 0];
  const failed = () => (typeof p().delivery === "object" ? (p().delivery as { failed: string }).failed : undefined);
  const come = arrival(untracked(() => p().id), { translateY: [10, 0] });
  const plain = () => (marksOf(props.pane).length ? plainOf(p().text) : "");
  const words = () => (
    <Quotable view={props.view}>
      {(onSelect, quote) => (
        <Spot pane={props.pane} of={untracked(() => p().id)} text={plain()}>
          <TextView
            markdown={p().text}
            links="report"
            onLinkPress={(e) => openLink(e.url, w)}
            searchMatches={marksIn(props.pane, plain()).map(([start, end]) => ({ start, end }))}
            currentSearchMatch={standsAt(props.pane, p().entry) ? hereIn(props.pane, plain()) : null}
            selectable
            classes={mine() ? PLAIN : PARTS}
            styles={mine() ? inked(INK.on) : sizes()}
            onSelectionChange={onSelect}
            contextMenu={[{ id: "copy" }, ...(selecting() ? [{ id: "quote", label: "Quote" }] : []), { id: "copyLink" }, ...(p().entry === undefined ? [] : [{ id: "message", label: "Copy Message Link" }])]}
            onContextMenuSelect={(e) => (e.id === "quote" ? quote() : e.id === "message" && copyLink(props.view, p().entry))}
          />
        </Spot>
      )}
    </Quotable>
  );
  const time = () => <Text style={{ fontVariant: ["tabular-nums"], fontSize: CHAT.tiny, color: failed() ? INK.bad : INK.faint }}>{failed() ? `Not sent: ${failed()}` : p().delivery === "sending" ? "Sending…" : X.clock(p().at)}</Text>;
  return (
    <If
      when={!mine()}
      else={
        <View style={{ gap: z(4), ...(come ?? {}) }} class="items-end">
          <View style={{ maxWidth: "78%", paddingHorizontal: CHAT.bubble.text, paddingVertical: CHAT.bubble.above, borderRadius: CHAT.bubble.radius, borderCurve: "continuous", backgroundColor: INK.accent }}>{words()}</View>
          <View>{time()}</View>
        </View>
      }
    >
      <View style={{ gap: z(3), ...(come ?? {}) }}>
        <If when={!props.follows}>
          <View style={{ gap: z(8) }} class="flex-row items-baseline">
            <View onPress={() => chatOf(props.view) && openAt(w, chatOf(props.view)!.link.view(p().from!.chat))} role="button" accessibilityLabel={`Open ${p().from?.name}`} style={{ flexShrink: 1 }}>
              <Text style={{ numberOfLines: 1, fontSize: z(13), fontWeight: "600", color: colour() }}>{p().from?.name ?? ""}</Text>
            </View>
            {time()}
          </View>
        </If>
        {words()}
      </View>
    </If>
  );
}
