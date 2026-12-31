import { Text, View } from "nsh";
import { currentWindow } from "nsh/desktop";
import { extension, read, shells } from "tau";
import { INK, PANE } from "tau/look";
import * as S from "tau/workspace";
import { chatInfo, chatPage } from "extensions/chat";

/** One page, the one that has the keyboard. The others stay open, for a layout that shows them. */
function OnePage() {
  const w = currentWindow().id;
  const pane = () => S.tab(w).focus;
  const page = () => S.tab(w).pages[pane()];
  /** The chat that started this one, to go back to. */
  const owner = () => {
    const info = read(chatInfo);
    const from = page().kind === "chat" ? info?.(page().key)?.owner : undefined;
    return from ? info?.(from) : undefined;
  };
  return (
    <View class="flex-1" style={{ backgroundColor: PANE.solid.focused }}>
      <View desktop={{ windowDrag: true }} class="flex-row items-center justify-center" style={{ height: 46, paddingHorizontal: 90 }}>
        <If when={owner()}>{(o) => <Text onPress={() => S.visit(w, chatPage(o().id))} accessibilityLabel={`Back to ${o().title}`} style={{ numberOfLines: 1, flexShrink: 1, fontSize: 13, color: INK.accent }}>{`${o().title}  ›  `}</Text>}</If>
        <Text style={{ numberOfLines: 1, flexShrink: 1, fontSize: 13, fontWeight: "600", color: INK.text }}>{S.paneTitle(S.tab(w), pane())}</Text>
        <S.Doing page={page()} />
      </View>
      <S.PageView page={page()} pane={pane()} focused />
    </View>
  );
}

export default extension((tau) => tau.add(shells, { open: S.visit, Draw: () => <OnePage /> }));
