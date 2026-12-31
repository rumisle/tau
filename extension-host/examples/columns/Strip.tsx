// The columns of a tab, and the window that scrolls along them.

import { batch, cleanup, computed, createAnimatedValue, effect, type JSX, PanResponder, reduceMotion, Scroll, type ScrollRef, signal, untracked, View } from "nsh";
import { currentWindow } from "nsh/desktop";
import { Ghost, Pane, type Room } from "extensions/panes";
import { SPRING_PHYSICS } from "tau/lines";
import * as T from "tau/tree";
import { GAP, type Rect } from "tau/tree";
import * as S from "tau/workspace";
import { least, next, move, nextPreset, type Placed, sees, settle, settled, shareOf, stops, strip, WIDTH } from "./columns";

/** How far each tab is scrolled, in each window. */
const offsets = signal<Record<string, number>>({});
const offsetOf = (w: string, t: string) => offsets()[`${w}/${t}`] ?? 0;
/** The window goes to where a column is, for `centerColumn`. */
const wish = signal<{ w: string; tab: string; pane: string } | null>(null);
export const centerColumn = (w: string) => wish.set({ w, tab: S.tab(w).id, pane: S.tab(w).focus });

const EDGE = { band: 56, most: 16 };
const LEAST = { width: 560, height: 360 };
/** As long as the panes take to move. */
const GLIDE = 420;
/** So much of a column makes it one that is seen. */
const SEEN = 0.5;

export function Strips(props: Room & { BuiltIn: (instead: Partial<Room>) => JSX.Element }) {
  const w = S.here();
  /** Panes by when they had the keyboard, the latest last. */
  let recent: string[] = [];
  effect(() => {
    const pane = S.tab(w).focus;
    recent = [...recent.filter((p) => p !== pane), pane].slice(-50);
  });
  /** The panes on the screen, if not all. */
  const seen = computed(() => {
    const [from, width] = [offsetOf(w, S.tab(w).id), props.area.w + 2 * GAP];
    const of = ({ x, w }: Rect) => (Math.min(x + w, from + width) - Math.max(x, from)) / w;
    return strip(S.tab(w), props.area).columns.flatMap((c) => (of(c.rect) >= SEEN ? c.panes : [])).join();
  });
  // What the panes needed before may have made it larger.
  currentWindow().set({ minSize: { width: Math.max(LEAST.width, untracked(() => props.least ?? 0)), height: LEAST.height } });
  S.lay(w, {
    get area() { return props.area; },
    // On the screen, not along the strip, as what floats is there too.
    rects: (t) => new Map(strip(t, props.area).columns.flatMap((c) => [...c.rects].map(([pane, r]) => [pane, { ...r, x: r.x - offsetOf(w, t.id) + props.area.x - GAP }] as const))),
    next: (t, dir) => next(t, dir, recent, props.area),
    move,
    settle,
    shows: (pane) => !!S.floatOf(S.tab(w), pane) || seen().split(",").includes(pane),
  });

  /** Tabs shown before whose pages may rest out of sight stay as they are, so that going back to them is at once. */
  let last: string[] = [];
  const REST = 3;
  const tabs = computed(() => {
    const now = S.tab(w);
    last = [...last.filter((id) => id !== now.id), now.id].slice(-1 - REST);
    const rests = (t: S.Tab) => Object.values(t.pages).every((p) => S.restsOf(p) || S.staysOf(p));
    return S.workspace().sessions.flatMap((s) => s.tabs).filter((t) => (t.id === now.id || (last.includes(t.id) && rests(t))) && !S.aloneElsewhere(w, t.id)).sort((a, b) => (a.id < b.id ? -1 : 1));
  });
  return (
    <If when={props.area.w > 0 && !S.aloneElsewhere(w, S.tab(w).id)} else={<props.BuiltIn />}>
      <Each of={tabs()} key={(t) => t.id}>{(t) => <Strip tab={t()} shown={t().id === S.tab(w).id} room={props} recent={() => recent} />}</Each>
    </If>
  );
}

function Strip(props: { tab: S.Tab; shown: boolean; room: Room; recent: () => string[] }) {
  const w = S.here();
  const id = untracked(() => props.tab.id);
  const t = () => props.tab;
  const area = () => props.room.area;
  /** What the window sees of the strip: from its one edge to the other. */
  const view = () => area().w + 2 * GAP;
  const left = () => area().x - GAP;
  /** Where the first column stands while one is made wider, so that its edge stays under the pointer. */
  const resizing = signal<number | undefined>(undefined);
  const laid = computed(() => strip(t(), area(), resizing()));
  const offset = () => offsetOf(w, id);
  const setOffset = (x: number) => x !== untracked(offset) && offsets.set({ ...untracked(offsets), [`${w}/${id}`]: x });

  // --- Scrolling. The native scroll view goes there at once, and the strip in it comes from where it was on the spring that
  // panes move on, so that a column that opens and the window that goes to it are one movement.

  let list: ScrollRef | undefined;
  const scrolled = createAnimatedValue(untracked(offset));
  const glide = createAnimatedValue(0);
  let ahead = 0;
  /** The strip is at least so long, while the window may be past its new end. */
  const room = signal(0);
  let resting: ReturnType<typeof setTimeout> | undefined;
  cleanup(() => clearTimeout(resting));
  function go(to: number, slowly = true) {
    const from = untracked(offset);
    if (Math.abs(to - from) < 0.5) return;
    clearTimeout(resting);
    room.set(Math.max(from, to) + untracked(view));
    resting = setTimeout(() => batch(() => (room.set(0), base.set(untracked(offset)))), GLIDE);
    if (slowly && !untracked(reduceMotion)) {
      ahead += to - from;
      glide.setOffset(ahead);
      void glide.spring(-ahead, SPRING_PHYSICS);
    }
    list?.scrollTo({ x: to, animated: false });
    setOffset(to);
  }

  /** While a button is down the strip stays where it is, or what was pressed would move away from under the pointer. */
  const held = signal(false);
  let was = { order: "", area: "", focus: "" };
  effect(() => {
    const now = { order: JSON.stringify([laid().columns.map((c) => [c.panes, c.rect.w]), t().zoom]), area: `${area().w}`, focus: t().focus };
    if (resizing() !== undefined || (held() && now.order === was.order)) return;
    const [again, first] = [now.area !== was.area, !was.order];
    const same = now.order === was.order && now.focus === was.focus && !again;
    was = now;
    if (!same) untracked(() => go(sees(laid(), now.focus, offset(), view()), !again && !first && props.shown));
  });
  effect(() => {
    const it = wish();
    if (it?.w !== w || it.tab !== id) return;
    untracked(() => {
      wish.set(null);
      const c = laid().columns.find((c) => c.panes.includes(it.pane))?.rect;
      if (c) go(Math.max(0, Math.min(laid().length - view(), c.x + c.w / 2 - view() / 2)));
    });
  });
  /** Scrolled by hand until the column with the keyboard was gone, that goes to one that is there. */
  function rested() {
    base.set(untracked(offset));
    const [from, to] = [untracked(offset), untracked(offset) + view()];
    const of = ({ x, w }: Rect) => (Math.min(x + w, to) - Math.max(x, from)) / w;
    const { columns } = untracked(laid);
    const { focus } = untracked(t);
    const mine = columns.find((c) => c.panes.includes(focus));
    if (!mine || of(mine.rect) >= SEEN || !untracked(() => props.shown)) return;
    const best = columns.reduce((a, b) => (of(b.rect) > of(a.rect) ? b : a));
    S.focus(w, props.recent().findLast((p) => best.panes.includes(p)) ?? best.panes[0]);
  }

  // --- What is dragged to an edge scrolls the strip there

  let pull = 0;
  let frame: number | undefined;
  cleanup(() => frame !== undefined && cancelAnimationFrame(frame));
  const pulled = () => {
    frame = undefined;
    if (!pull) return;
    go(Math.max(0, Math.min(untracked(laid).length - untracked(view), untracked(offset) + pull)), false);
    frame = requestAnimationFrame(pulled);
  };
  let pointer = 0;
  /** `x`: in the window. Undefined when it left a pane, or was let go. */
  function draggedAt(pane: string, x: number | undefined) {
    if (x === undefined) {
      const r = untracked(() => rectOf(pane));
      const there = pointer + untracked(offset);
      // The strip moved the pane away from under it, and nothing tells of the next one before the pointer moves.
      if (pull && (there < r.x || there > r.x + r.w)) return;
    } else pointer = x;
    const [near, far] = x === undefined ? [EDGE.band, EDGE.band] : [x, untracked(view) - x];
    const by = near < EDGE.band ? -(1 - near / EDGE.band) : far < EDGE.band ? 1 - far / EDGE.band : 0;
    pull = by * EDGE.most;
    if (pull && frame === undefined) frame = requestAnimationFrame(pulled);
    if (x === undefined) held.set(false);
  }
  function letGo() {
    pull = 0;
    held.set(false);
  }

  // --- What floats stays where it is on the screen, among the others, so that it keeps what it holds as it comes and goes.

  const base = signal(untracked(offset));
  const still = scrolled.sub(glide);
  const rectOf = (pane: string): Rect => {
    const f = S.floatOf(t(), pane);
    if (f) return { ...S.floatRect(f, area()), x: S.floatRect(f, area()).x - left() + base() };
    return laid().columns.find((c) => c.rects.has(pane))?.rects.get(pane) ?? area();
  };
  const under = (pane: string) => {
    const { corner } = props.room;
    if (!corner) return 0;
    const r = rectOf(pane);
    const x = r.x - (S.floatOf(t(), pane) ? base() : offset()) + left();
    return r.y < corner.h && x < corner.w && x + r.w > corner.w ? corner.w - x : 0;
  };

  /** Between a column and the next one, or below the last pane but one of a stack. */
  const Handle = (props: { id: string; axis: T.Axis; rect: Rect; onStart: () => number; onMove: (from: number, by: number) => void; onTwice?: () => void }) => {
    let from = 0;
    const end = () => S.moving(() => resizing.set(undefined));
    const pan = PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onPanResponderGrant: () => {
        from = props.onStart();
        resizing.set(untracked(laid).columns[0].rect.x);
      },
      onPanResponderMove: (_, g) => props.onMove(from, props.axis === "row" ? g.dx : g.dy),
      onPanResponderRelease: end,
      onPanResponderTerminate: end,
    });
    let pressed = 0;
    return (
      <View
        testID={props.id}
        {...pan.panHandlers}
        onTouchEnd={() => {
          if (Date.now() - pressed < 350) props.onTwice?.();
          pressed = Date.now();
        }}
        style={{ position: "absolute", left: props.rect.x, top: props.rect.y, width: props.rect.w, height: props.rect.h, zIndex: 3, cursor: props.axis === "row" ? "col-resize" : "row-resize" }}
      />
    );
  };
  const widen = (c: Placed, share: number) => S.keepWith(w, WIDTH, Object.fromEntries(c.panes.map((p) => [p, Math.min(1, Math.max(least(c, area().w), share))])));

  const all = computed(() => S.allPanes(t()).toSorted());
  return (
    <View
      onTouchStartCapture={() => held.set(true)}
      onTouchEndCapture={letGo}
      onMouseMove={(e) => e.pressedButton === null && (pull || untracked(held)) && letGo()}
      style={{ position: "absolute", left: left(), top: 0, width: view(), bottom: 0, pointerEvents: "box-none", visibility: props.shown ? "visible" : "hidden" }}
    >
      <Scroll
        ref={(r) => (list = r)}
        testID={`strip:${id}`}
        horizontal
        scrollbar={false}
        contentOffset={{ x: untracked(offset) }}
        scrollValue={scrolled}
        snapToOffsets={stops(laid(), view())}
        decelerationRate="fast"
        onScroll={(e) => setOffset(e.offset.x)}
        onScrollEnd={rested}
        // It takes every click in it, so it must not reach over the tabs.
        style={{ position: "absolute", left: 0, top: area().y, right: 0, bottom: 0 }}
      >
        <View style={{ width: Math.max(laid().length, room(), resizing() === undefined ? 0 : untracked(offset) + view()), height: area().h + GAP }}>
          <View style={{ position: "absolute", left: 0, top: -area().y, right: 0, bottom: 0, transform: [{ translateX: glide }] }}>
            <Each of={all()} key={(p) => p}>
              {(p) => {
                const pane = untracked(p);
                const floats = () => !!S.floatOf(t(), pane);
                const zoomed = () => !!t().zoom && t().zoom !== pane && !floats() && !!laid().columns.find((c) => c.panes.includes(pane))?.panes.includes(t().zoom!);
                return <Pane id={pane} tab={t()} rect={rectOf(pane)} under={under(pane)} covered={zoomed()} shift={floats() ? still.sub(base()) : undefined} onDragOver={(x) => draggedAt(pane, x === undefined ? x : untracked(() => rectOf(pane).x - offset() + x))} />;
              }}
            </Each>
            <Each of={laid().columns} key={(c) => c.path}>
              {(c) => (
                <Handle
                  id={`edge:${c().path}`}
                  axis="row"
                  rect={{ x: c().rect.x + c().rect.w, y: c().rect.y, w: GAP, h: c().rect.h }}
                  onStart={() => c().rect.w}
                  onMove={(from, by) => laid().columns.length > 1 && widen(c(), (from + by + GAP) / (area().w + GAP))}
                  onTwice={() => S.moving(() => widen(c(), nextPreset(shareOf(t(), c()))))}
                />
              )}
            </Each>
            <Each of={t().zoom ? [] : laid().columns.flatMap((c) => c.dividers.map((d) => ({ ...d, path: c.path + d.path })))} key={(d) => d.path}>
              {(d) => (
                <Handle
                  id={`divider:${d().path}`}
                  axis="column"
                  rect={d().rect}
                  onStart={() => {
                    if (settled(t()) !== t().tree) S.arrange(w, settled(t()));
                    const at = T.at(settled(t()), d().path);
                    return at.kind === "split" ? at.ratio : 0.5;
                  }}
                  onMove={(from, by) => S.resize(w, d().path, d().span, from + by / (d().span.h - GAP))}
                />
              )}
            </Each>
          </View>
        </View>
      </Scroll>
      <If when={props.shown ? S.ghost() : null}>{(g) => <Ghost id={g().pane} rect={{ ...g().rect, x: g().rect.x - left() }} />}</If>
    </View>
  );
}
