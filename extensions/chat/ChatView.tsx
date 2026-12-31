// A chat: its transcript and the composer. Use `<If>` and `<Each>` for data that changes, never `a ? <X/> : <Y/>`: NSH
// would recreate the view each time, which rebuilt the whole turn for every streamed word.

import { cleanup, computed, createMotion, effect, type JSX, List, signal, Text, untracked, View } from "nsh";
import { all, say } from "tau";
import { SPRING_PHYSICS, z } from "tau/lines";
import { CHAT, INK, PACE, RAISED } from "tau/look";
import { type Row, rower } from "tau/transcript";
import { Corner, Icon } from "tau/ui";
import { selecting } from "./Answer";
import { DropFiles } from "./Attach";
import { carder } from "./cards";
import { CompactionView } from "./Compaction";
import { Composer } from "./Composer";
import { PostView, toolCards } from "./contract";
import { draftOf, editing, giveBack } from "./Field";
import { FindBar } from "./FindBar";
import { findOf } from "./find";
import { chatOf, infoOf, isCaughtUp, loadOlder, stateOf, titleIn } from "./home";
import * as X from "./live";
import { Away, Column } from "./parts";
import { FOLLOW } from "./scroll";
import { type Scroller, scroller } from "./scroller";
import { endEdit, TurnRow, Waiting } from "./Turn";

/** The server tells of a chat for as long as one of these shows it. */
export function ChatView(props: { chat: string; pane: string; focused: boolean; shown?: boolean }) {
  effect(() => {
    const at = chatOf(props.chat);
    return at && untracked(() => at.link.show(at.id));
  });
  const shown = computed(() => props.shown !== false);
  const view = untracked(() => props.chat);
  const leave = (now?: string) => {
    const { [view]: was, ...others } = untracked(leftWith);
    if (was !== now) leftWith.set(now === undefined ? others : { ...others, [view]: now });
  };
  effect(() => (shown() ? undefined : (untracked(() => leave(selecting() || editing()[view] ? "" : lastIn(view))), () => leave())));
  return <Drawn view={view} pane={untracked(() => props.pane)} focused={props.focused} shown={shown()} />;
}

/** What was last in a chat when its tab was left. */
const leftWith = signal<Record<string, string>>({});
const lastIn = (view: string) => {
  const chat = chatOf(view);
  return `${chat?.link.watched(chat.id)?.last?.id}`;
};
/** A chat in which nothing happens looks the same when its tab is shown again. Any other is made anew then, which shows what
 * came since. */
export const rests = (view: string) => !!infoOf(view) && !infoOf(view)!.working && !stateOf(view) && isCaughtUp(view) && [undefined, lastIn(view)].includes(leftWith()[view]);

function Drawn(props: { pane: string; view: string; focused: boolean; shown: boolean }) {
  const withCards = carder((call) => {
    const at = untracked(() => chatOf(props.view));
    return at?.link.call(at.id, call);
  });
  const items = computed(() => withCards(X.transcriptOf(props.view).items, all(toolCards)));
  const rowsNow = rower();
  const rows = computed(() => rowsNow(items()));
  const pointed = signal<string | undefined>(undefined);
  // Every row asks, for every word of an answer.
  const lastTurn = computed(() => items().findLast((i) => i.kind === "turn")?.id);
  /** A pane shows one chat all its life; another chat gets a new one. */
  const at = untracked(() => scroller(props.view, props.pane, rows, () => props.shown));
  const width = signal(CHAT.column);
  // The message was edited on another device. Keep what was written here.
  effect(() => {
    const id = editing()[props.view];
    if (!id || !isCaughtUp(props.view) || !items().length || items().some((i) => i.id === id)) return;
    untracked(() => {
      const draft = endEdit(props.view);
      if (!draft) return;
      giveBack(props.view, draft.text(), draft.files().filter((f) => f.path));
      say("The message was edited elsewhere. Yours is in the field.");
    });
  });
  const replaced = (row: Row) => {
    const id = editing()[props.view];
    if (!id || row.of === id) return false;
    const of = (x: string) => items().findIndex((i) => i.id === x);
    return of(row.of) > of(id);
  };
  // Clicking in the transcript without selecting keeps the keyboard in the field.
  const toField = () =>
    setTimeout(() => {
      if (!findOf(props.pane) && !selecting() && !editing()[props.view]) draftOf(props.view).focus();
    }, 0);
  const gap = (row: Row, at: number) => (at === 0 || !row.first ? 0 : row.kind === "post" ? (row.follows ? CHAT.space.more : CHAT.space.post) : CHAT.space.turn);
  return (
    <DropFiles view={props.view}>
    <View class="flex-1" onLayout={(e) => (e.bounds.size.width !== width() && at.reflowed(), width.set(e.bounds.size.width))}>
      <View class="flex-1" onLayout={(e) => at.resized(e.bounds.size.height)} ref={at.port} onTouchEnd={toField} onWheel={at.take}>
        <List
          ref={at.list}
          testID="transcript"
          each={rows()}
          keyExtractor={(r) => r.id}
          onViewableItemsChange={({ viewableItems }) => at.lowest(viewableItems.reduce((a, b) => (a && a.index > b.index ? a : b), viewableItems[0])?.key)}
          initialScrollAtEnd={at.startsAtEnd}
          maintainVisibleContentPosition={at.follows() ? { autoscrollToBottomThreshold: FOLLOW, animated: true } : {}}
          estimatedItemSize={90}
          fadingEdgeLength={{ start: CHAT.fade.start, end: CHAT.fade.end }}
          loadMoreAtStartThreshold={3}
          onLoadMoreAtStart={() => loadOlder(props.view)}
          onScroll={at.scrolled}
          onContentSizeChange={(e) => at.grew(e.size.height)}
          style={{ flex: 1 }}
          contentStyle={{ paddingTop: CHAT.top }}
          empty={<Empty view={props.view} />}
          footer={
            <Column pane={width()}>
              <Waiting view={props.view} pane={props.pane} />
              <View style={{ height: CHAT.bottom + at.spare() }} />
            </Column>
          }
        >
          {(row, n) => (
            <Column pane={width()}>
              <View
                onMouseEnter={() => pointed.set(untracked(row).of)}
                onMouseLeave={() => pointed.set(undefined)}
                style={{ paddingTop: gap(row(), n()), opacity: replaced(row()) ? 0.35 : 1, pointerEvents: replaced(row()) ? "none" : "auto", ...PACE.fades }}
              >
                {/* The list reuses rows, so this keys them by what they show. */}
                <Each of={[row()]} key={(r) => r.id}>
                  {(r) => (
                    <Known id={untracked(r).id} at={at}>
                      <If when={asPost(r())}>{(p) => <PostView post={p().post} follows={p().follows} chat={props.view} pane={props.pane} />}</If>
                      <If when={asCompaction(r())}>{(c) => <CompactionView item={c().compaction} view={props.view} pane={props.pane} />}</If>
                      <If when={r().kind !== "post" && r().kind !== "compaction"}>
                        <TurnRow row={r()} view={props.view} pane={props.pane} last={r().of === lastTurn()} hovered={pointed() === r().of} />
                      </If>
                    </Known>
                  )}
                </Each>
              </View>
            </Column>
          )}
        </List>
        <If when={findOf(props.pane)}>
          <FindBar pane={props.pane} view={props.view} focused={props.focused} />
        </If>
        <If when={at.away()}>
          <Down fresh={at.unseen()} onPress={at.toEnd} />
        </If>
      </View>
      <Column pane={width()}>
        <If when={stateOf(props.view)}>
          {(state) => (
            <View style={{ height: z(24) }} class="items-center justify-center">
              <Away words={state()} size={CHAT.tiny} />
            </View>
          )}
        </If>
        <Composer view={props.view} focused={props.focused} shown={props.shown} onSend={at.toEnd} />
        <View style={{ height: CHAT.composer.below }} />
      </Column>
    </View>
    </DropFiles>
  );
}

const asPost = (r: Row) => (r.kind === "post" ? r : undefined);
const asCompaction = (r: Row) => (r.kind === "compaction" ? r : undefined);

function Known(props: { id: string; at: Scroller; children: JSX.Element }) {
  let gone = () => {};
  cleanup(() => gone());
  return <View ref={(n) => (gone = untracked(() => props.at.node(props.id, n)))}>{props.children}</View>;
}

function Empty(props: { view: string }) {
  const title = () => titleIn(props.view);
  const rise = createMotion({ enter: { spring: SPRING_PHYSICS, keyframes: { opacity: [0, 1], translateY: [8, 0] } } });
  return (
    <View style={{ paddingTop: "30%", gap: z(6), ...rise.style }} class="items-center">
      <Text style={{ fontSize: z(15), fontWeight: "600", color: INK.text }}>{title()}</Text>
      <Text style={{ fontSize: CHAT.small, color: INK.quiet }}>{X.live.of(props.view) ? "No messages yet" : ""}</Text>
    </View>
  );
}

function Down(props: { fresh: boolean; onPress: () => void }) {
  const rise = createMotion({ enter: { spring: SPRING_PHYSICS, keyframes: { opacity: [0, 1], scale: [0.85, 1] } } });
  return (
    <View style={{ position: "absolute", left: 0, right: 0, bottom: z(10), pointerEvents: "box-none", ...rise.style }} class="items-center">
      <View
        onPress={props.onPress}
        role="button"
        accessibilityLabel="Scroll to Bottom"
        style={{ width: z(30), height: z(30), borderRadius: z(15), ...RAISED.high }}
        hoverStyle={{ backgroundColor: INK.raised }}
        activeStyle={{ opacity: 0.7 }}
        class="items-center justify-center"
      >
        <Icon name="arrowDown" size={z(14)} color={INK.strong} />
        <If when={props.fresh}>
          <Corner right={0} top={0} />
        </If>
      </View>
    </View>
  );
}
