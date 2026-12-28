import { PanResponder, signal, View } from "nsh";
import * as S from "../state";
import * as T from "../tree";
import type { Divider as DividerInfo, Rect } from "../tree";
import { AwayCard } from "./Away";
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
      const room = (d.axis === "row" ? d.span.w : d.span.h) - T.GAP;
      S.resize(w, d.path, d.span, start + (d.axis === "row" ? g.dx : g.dy) / room);
    },
  });
  return (
    <View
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

/** The panes of the current tab, drawn as siblings. */
export function Workspace() {
  const w = S.here();
  const zone = signal<{ pane: string; zone: Zone } | null>(null);
  const area = () => S.area(w);
  const laid = () => T.layout(S.tab(w).tree, area());
  const rectOf = (pane: string): Rect => {
    const t = S.tab(w);
    const f = S.floatOf(t, pane);
    return f ? S.floatRect(f, area()) : t.zoom === pane ? area() : (laid().panes.get(pane) ?? area());
  };

  return (
    <View style={{ position: "absolute", left: 0, top: 0, right: 0, bottom: 0, pointerEvents: "box-none" }}>
      <If when={area().w > 0 && S.aloneElsewhere(w, S.tab(w).id)}>
        <AwayCard />
      </If>
      <If when={area().w > 0 && !S.aloneElsewhere(w, S.tab(w).id)}>
        <Each of={S.allPanes(S.tab(w))} key={(pane) => `${S.tab(w).id}/${pane}`}>
          {(pane) => (
            <Pane
              id={pane()}
              rect={() => rectOf(pane())}
              layer={() => (S.floatOf(S.tab(w), pane()) ? 3 : (S.tab(w).zoom ?? S.tab(w).raised) === pane() ? 2 : 1)}
              zone={() => (zone()?.pane === pane() ? zone()!.zone : null)}
              onZone={(z) => zone.set(z ? { pane: pane(), zone: z } : zone()?.pane === pane() ? null : zone())}
            />
          )}
        </Each>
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
