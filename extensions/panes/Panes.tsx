// The panes of the tab a window shows.

import { computed, effect, PanResponder, signal, untracked, View } from "nsh";
import { type Divider as DividerInfo, GAP, type Rect } from "tau/tree";
import * as T from "tau/tree";
import * as S from "tau/workspace";
import { AwayCard } from "./Away";
import type { Room } from "./contract";
import { growWindow } from "./grow";
import { Ghost, Pane, type Zone } from "./Pane";

/** Follows the pointer without animation. */
function Divider(props: { divider: () => DividerInfo }) {
  const w = S.here();
  let start = 0.5;
  const pan = PanResponder.create({
    onStartShouldSetPanResponder: () => true,
    onPanResponderGrant: () => {
      const split = T.at(S.tab(w).tree, props.divider().path);
      start = split.kind === "split" ? split.ratio : 0.5;
    },
    onPanResponderMove: (_, g) => {
      const d = props.divider();
      const room = (d.axis === "row" ? d.span.w : d.span.h) - GAP;
      S.resize(w, d.path, d.span, start + (d.axis === "row" ? g.dx : g.dy) / room);
    },
  });
  return (
    <View
      testID={`divider:${props.divider().path}`}
      {...pan.panHandlers}
      style={{
        position: "absolute",
        left: props.divider().rect.x,
        top: props.divider().rect.y,
        width: props.divider().rect.w,
        height: props.divider().rect.h,
        zIndex: 3,
        cursor: props.divider().axis === "row" ? "col-resize" : "row-resize",
      }}
    />
  );
}

/** So many pages of other tabs stay. */
const STAY = 6;
/** And so many panes of the tabs shown last rest. */
const REST = 3;

/** Drawn as siblings, so that they keep what they hold wherever they move. */
export function Panes(props: Room) {
  const w = S.here();
  const zone = signal<{ pane: string; zone: Zone } | null>(null);
  const area = () => props.area;
  effect(() => {
    const a = area();
    untracked(() => S.areas.set({ ...S.areas(), [w]: a }));
  });
  growWindow(w, props);
  const laid = () => T.layout(S.tab(w).tree, area());
  /** By tab and pane, the latest shown last. */
  let shown: string[] = [];
  let rested: { key: string; page: string; area: string }[] = [];
  /** What is drawn: the panes of this tab, and those of others whose page stays. */
  const drawn = computed(() => {
    const t = S.tab(w);
    const of = (t: S.Tab) => S.allPanes(t).map((pane) => ({ key: `${t.id}/${pane}`, tab: t, pane }));
    const now = S.aloneElsewhere(w, t.id) ? [] : of(t);
    const others = S.workspace().sessions.flatMap((s) => s.tabs).filter((x) => x.id !== t.id && !S.aloneElsewhere(w, x.id));
    const stay = others.flatMap(of).filter((x) => shown.includes(x.key) && S.staysOf(x.tab.pages[x.pane]));
    shown = [...shown.filter((key) => stay.some((x) => x.key === key)), ...now.map((x) => x.key)].slice(-(STAY + now.length));
    // Only what shows the same page in the same room is as it was.
    const room = JSON.stringify(area());
    const pageOf = (x: { tab: S.Tab; pane: string }) => `${x.tab.pages[x.pane]?.kind}:${x.tab.pages[x.pane]?.key}`;
    const rest = others.flatMap(of).filter((x) => S.restsOf(x.tab.pages[x.pane]) && rested.some((r) => r.key === x.key && r.page === pageOf(x) && r.area === room));
    rested = [...rested.filter((r) => rest.some((x) => x.key === r.key)), ...now.map((x) => ({ key: x.key, page: pageOf(x), area: room }))].slice(-(REST + now.length));
    // Always in the same order, as a view that changes its place is taken out of the window and put in again.
    return [...stay.filter((x) => shown.includes(x.key)), ...rest.filter((x) => rested.some((r) => r.key === x.key)), ...now].sort((a, b) => (a.tab.id < b.tab.id ? -1 : a.tab.id > b.tab.id ? 1 : 0));
  });
  const rectOf = (t: S.Tab, pane: string): Rect => {
    const f = S.floatOf(t, pane);
    return f ? S.floatRect(f, area()) : t.zoom === pane ? area() : (T.layout(t.tree, area()).panes.get(pane) ?? area());
  };

  return (
    <View style={{ position: "absolute", left: 0, top: 0, right: 0, bottom: 0, pointerEvents: "box-none" }}>
      <If when={area().w > 0 && S.aloneElsewhere(w, S.tab(w).id)}>
        <AwayCard area={area()} />
      </If>
      <If when={area().w > 0}>
        <Each of={drawn()} key={(x) => x.key}>
          {(x) => (
            <Pane
              id={untracked(x).pane}
              tab={() => x().tab}
              rect={() => rectOf(x().tab, x().pane)}
              under={() => (props.corner && rectOf(x().tab, x().pane).y < props.corner.h && rectOf(x().tab, x().pane).x < props.corner.w ? props.corner.w - rectOf(x().tab, x().pane).x : 0)}
              layer={() => (S.floatOf(x().tab, x().pane) ? 3 : (x().tab.zoom ?? x().tab.raised) === x().pane ? 2 : 1)}
              zone={() => (zone()?.pane === x().pane ? zone()!.zone : null)}
              onZone={(z) => zone.set(z ? { pane: x().pane, zone: z } : zone()?.pane === x().pane ? null : zone())}
            />
          )}
        </Each>
      </If>
      <If when={area().w > 0 && !S.aloneElsewhere(w, S.tab(w).id)}>
        <If when={S.ghost()}>{(g) => <Ghost id={g().pane} rect={g().rect} />}</If>
        <If when={!S.tab(w).zoom}>
          <Each of={laid().dividers} key={(d) => d.path}>
            {(d) => <Divider divider={d} />}
          </Each>
        </If>
      </If>
    </View>
  );
}
