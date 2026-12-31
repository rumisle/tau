import { computed, effect, Overlay, Scroll, signal, Text, untracked, View, type ViewRef } from "nsh";
import { INK, MENU } from "tau/look";
import { clock } from "tau/transcript";
import { ChatDot, moved } from "tau/ui";
import { chatOf, isAtWork, titleOf } from "./home";
import type { Draft } from "./Field";

const MOST = 6;

export function Names(props: { view: string; draft: Draft; query: string; over: ViewRef | null }) {
  const draft = untracked(() => props.draft);
  const at = signal(0);
  const members = computed(() => {
    const channel = chatOf(props.view);
    const words = props.query.toLowerCase();
    return (channel?.link.watched(channel.id)?.members ?? []).flatMap((id) => {
      const d = channel!.link.dialog(id);
      return d && titleOf(d).toLowerCase().includes(words) ? [d] : [];
    });
  });
  const pick = (i = at()) => {
    const d = members()[i];
    if (d) draft.name(d.conversation.id, titleOf(d));
  };
  effect(() => {
    const none = !members().length;
    untracked(() => {
      at.set(0);
      draft.nobody(none);
    });
  });
  draft.names = { step: (d) => at.set((at() + d + members().length) % Math.max(1, members().length)), pick };
  effect(() => () => {
    draft.names = null;
  });
  return (
    <If when={members().length}>
      <Overlay anchor={props.over} placement="top" align="start" offset={8}>
        <View style={{ width: 280, ...MENU.panel }} macos={{ backdrop: { material: MENU.material, blending: "withinWindow", state: "active" } }}>
          <Scroll style={{ maxHeight: MOST * MENU.row }}>
            <Each of={members()} key={(d) => d.conversation.id}>
              {(d, i) => (
                <View
                  onPress={() => pick(i())}
                  onMouseMove={(e) => moved(e) && at.set(i())}
                  role="option"
                  accessibilityLabel={titleOf(d())}
                  style={{ height: MENU.row, paddingHorizontal: MENU.pad, gap: MENU.pad, borderRadius: MENU.highlightRadius, backgroundColor: at() === i() ? MENU.highlight : "transparent" }}
                  class="flex-row items-center"
                >
                  <Text style={{ flex: 1, numberOfLines: 1, fontSize: 13, color: at() === i() ? INK.on : INK.text }}>{titleOf(d())}</Text>
                  {/* Members with the same name are told apart by when they last wrote. */}
                  <If when={members().filter((x) => titleOf(x) === titleOf(d())).length > 1 ? d().last : undefined}>
                    {(last) => <Text style={{ fontVariant: ["tabular-nums"], fontSize: 12, color: at() === i() ? INK.on : INK.quiet }}>{clock(last().timestamp)}</Text>}
                  </If>
                  <ChatDot working={isAtWork(chatOf(props.view)!.link, d())} unread={false} color={at() === i() ? INK.on : undefined} />
                </View>
              )}
            </Each>
          </Scroll>
        </View>
      </Overlay>
    </If>
  );
}
