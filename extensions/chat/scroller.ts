// Applies the rules in src/scroll.ts to the list: where a chat opens, following its end, and going to a match
// (docs/reading-position.md).

import { batch, effect, type ListRef, signal, untracked, type ViewRef } from "nsh";
import { currentWindow } from "nsh/desktop";
import { folds, opening, zoom } from "tau/lines";
import { CHAT } from "tau/look";
import type { Hit } from "tau/search";
import { type Row, rowOfStep } from "tau/transcript";
import * as S from "tau/workspace";
import { locate, marksOf, targetOf } from "./find";
import { chatOf, isCaughtUp } from "./home";
import { jumps } from "./links";
import * as X from "./live";
import { spotOf } from "./Marks";
import { allRead, ends, leftAt, moves, opensAt, placeOf, showsNewest, stampOf } from "./reading";
import * as Scroll from "./scroll";

/** A position is held until rows have kept their height for SETTLES ms, but no longer than HOLDS. */
const SETTLES = 300;
const HOLDS = 2000;
const SPRING = 600;
/** An animated scroll takes less. */
const SCROLLS = 500;

const frame = () => new Promise((r) => requestAnimationFrame(r));

export type Scroller = ReturnType<typeof scroller>;

/** `shown`: its tab is. While it is not, nothing here counts as read or moved. */
export function scroller(view: string, pane: string, rows: () => Row[], shown: () => boolean = () => true) {
  const win = currentWindow();
  const items = () => X.transcriptOf(view).items;
  const stamp = () => stampOf(items());
  let list: ListRef | undefined;
  let port: ViewRef | undefined;

  const left = untracked(() => placeOf(view));
  let now = Scroll.begins(!!left);
  const mode = signal(now.mode);
  const unseen = signal(false);
  const away = signal(false);
  const spare = signal(0);
  /** What of the content the list last told of is spare. */
  let spared = 0;
  const trim = () => {
    if (spare()) spare.set(Scroll.spareOf(now, spare()));
  };
  const become = (next: Scroll.Scroll) => {
    now = next;
    batch(() => {
      mode.set(next.mode);
      unseen.set(next.unseen);
      if (next.height) away.set(!Scroll.atEnd(next));
    });
  };

  let held: { put: () => void; until: number; timer?: ReturnType<typeof setTimeout> } | undefined;
  const release = () => {
    clearTimeout(held?.timer);
    held = undefined;
  };
  const hold = (h: NonNullable<typeof held>) => {
    h.put();
    if (Date.now() > h.until) return;
    clearTimeout(h.timer);
    h.timer = setTimeout(() => {
      held = undefined;
      become(Scroll.settled(now));
      void note();
    }, SETTLES);
  };
  const put = (to: { index: number; offset: number } | "end") => {
    release();
    held = { put: () => (to === "end" ? list?.scrollToEnd({ animated: false }) : list?.scrollToIndex({ index: to.index, viewOffset: -to.offset, animated: false })), until: Date.now() + HOLDS };
    hold(held);
  };

  /** Counts attempts to reach a match, so that an older one can tell it was replaced. */
  let way = 0;
  const leaveWay = () => {
    way++;
    if (now.mode === "going") become({ ...now, mode: "reading" });
  };
  const newer = () => untracked(() => !!left!.unseen || left!.stamp !== stamp());
  /** The user scrolled: stop everything automatic. */
  const take = () => {
    release();
    leaveWay();
    if (now.mode === "opening") become({ ...now, mode: "reading", unseen: newer() });
  };

  effect(() => {
    if (now.mode !== "opening" || !rows().length) return;
    const known = isCaughtUp(view);
    untracked(() => {
      const to = opensAt(left, rows().map((r) => r.id), stamp(), known ? Scroll.CONTEXT : left!.height, zoom());
      put(to);
      if (known) become({ ...now, mode: to === "end" ? "following" : "reading", unseen: to !== "end" && newer() });
    });
  });
  // The list may not have been laid out yet when the rows came.
  let met = !!left;
  effect(() => {
    if (met || !rows().length) return;
    met = true;
    if (now.mode === "following") untracked(() => put("end"));
  });

  let here = untracked(shown);
  const nodes = new Map<string, ViewRef>();
  let lowest: string | undefined;
  const lowOf = async () => {
    const id = lowest;
    const [m, p] = await Promise.all([id === undefined ? null : nodes.get(id)?.measure(), port?.measure()]);
    return id !== undefined && m && p ? { key: id, offset: Math.min(m.bounds.size.height, p.pagePosition.y + p.bounds.size.height - CHAT.bottom - m.pagePosition.y) } : undefined;
  };
  const note = async () => {
    if (now.mode === "opening" || held || !here) return;
    const end = now.mode === "following";
    const [at, low] = await Promise.all([list?.measureScrollPosition(), end ? lowOf() : undefined]);
    if (!here) return;
    const row = at && untracked(rows)[at.index];
    if (row) leftAt(view, { key: row.id, offset: at.offset, height: now.height - CHAT.bottom, ...(low ? { low } : {}), zoom: untracked(zoom), end, stamp: untracked(stamp), unseen: now.unseen || undefined });
  };

  /** While a pane resizes, stay at the end on every frame. */
  let room = 0;
  let sticks = 0;
  const stick = () => {
    const was = sticks;
    sticks = Date.now() + SPRING;
    if (was > Date.now()) return;
    // Alternates by a tenth of a point, because the list ignores a position it was already given, even after AppKit has
    // moved it.
    let off = 0;
    const tick = () => {
      if (Date.now() > sticks || now.mode !== "following") return void (sticks = 0);
      off = 0.1 - off;
      list?.scrollTo({ y: Math.max(0, now.content - room - off), animated: false });
      requestAnimationFrame(tick);
    };
    tick();
  };
  // A new zoom or detail level changes too much at once for the list to follow.
  let size: string | undefined;
  effect(() => {
    const is = `${zoom()}:${X.detailOf(pane)}`;
    // A short chat never scrolled, so its mode may not be `following` yet.
    if (size !== undefined && is !== size && now.mode !== "opening" && (now.mode === "following" || Scroll.atEnd(now))) {
      become({ ...now, mode: "following" });
      untracked(() => put("end"));
    }
    size = is;
  });
  /** The row that is opened or closed stays; what is under it moves. */
  const folding = (open: boolean) => {
    take();
    become({ ...now, mode: "reading" });
    if (!open) spare.set(now.height);
    void note();
  };
  const toEnd = () => {
    take();
    spare.set(0);
    become({ ...now, mode: "following", unseen: false, seen: undefined });
    list?.scrollToEnd({ animated: true });
  };

  /** Lines break elsewhere now. What the user had not seen is counted in points, which mean nothing any more, and the end
   * would be left behind for good. */
  const reflowed = () => {
    if (!isBehind || now.mode !== "following" || now.unseen || now.seen === undefined) return;
    become({ ...now, seen: undefined });
    put("end");
    clearTimeout(again);
    again = setTimeout(() => isBehind && become(Scroll.behind(now, true, untracked(() => CHAT.bottom))), HOLDS + SETTLES);
  };
  let again: ReturnType<typeof setTimeout> | undefined;

  let isBehind = false;
  effect(() => {
    isBehind = !S.inFront(win);
    become(Scroll.behind(now, isBehind, untracked(() => CHAT.bottom)));
    void note();
  });
  let cleared = untracked(allRead);
  effect(() => {
    if (allRead() !== cleared) become({ ...now, unseen: false });
    cleared = allRead();
  });
  effect(() => (shown() && mode() !== "opening" && !unseen() ? showsNewest(view) : undefined));
  let last: string | undefined;
  effect(() => {
    const is = stamp();
    if (last && is !== last) become(Scroll.came(now));
    last = is;
  });

  // While a press is still scrolling, the next one continues from where it goes.
  let aim: { row?: string; y?: number; until: number } | undefined;
  const aimed = () => (aim && Date.now() < aim.until ? aim : undefined);
  const byUser = (r: Row) => (r.kind === "opener" ? !!r.turn.user : r.kind === "post" && !r.post.from);
  const messageBy = async (d: 1 | -1) => {
    const at = await list?.measureScrollPosition();
    if (!at) return;
    const from = aimed()?.row;
    take();
    const mine = way;
    let all = untracked(rows);
    const next = (i: number) => {
      while (i >= 0 && i < all.length && !byUser(all[i])) i += d;
      return i;
    };
    const known = from === undefined ? -1 : all.findIndex((r) => r.id === from);
    let to = next(known >= 0 ? known + d : d > 0 || at.offset <= CHAT.top + 8 ? at.index + d : at.index);
    if (to >= all.length) return toEnd();
    const chat = chatOf(view);
    while (to < 0) {
      const first = all[0].id;
      list?.scrollTo({ y: 0, animated: true });
      await chat?.link.loadOlder(chat.id);
      if (mine !== way) return;
      all = untracked(rows);
      const was = all.findIndex((r) => r.id === first);
      if (was <= 0) return;
      to = next(was - 1);
    }
    aim = { row: all[to].id, until: Date.now() + SCROLLS };
    list?.scrollToIndex({ index: to, viewOffset: -CHAT.space.turn + CHAT.top, animated: true });
  };
  const pageBy = (d: 1 | -1) => {
    const y = (aimed()?.y ?? now.offset) + d * (now.height - CHAT.bottom - Scroll.CONTEXT);
    if (y >= now.content - now.height) return toEnd();
    take();
    aim = { y: Math.max(0, y), until: Date.now() + SCROLLS };
    list?.scrollTo({ y: aim.y, animated: true });
  };
  const toTop = () => {
    take();
    list?.scrollTo({ y: 0, animated: true });
  };
  const go = async (hit: Hit) => {
    leaveWay();
    const mine = way;
    const chat = chatOf(view);
    if (!chat || !(await chat.link.reach(chat.id, hit.entryId).catch(() => false)) || mine !== way) return;
    const place = locate(items(), hit, marksOf(pane));
    if (!place) return;
    release();
    become({ ...now, mode: "going", unseen: now.unseen || (now.mode === "opening" && !!chat.link.dialog(chat.id)?.unreadCount) });
    for (const id of place.folds) opening(id).set(true);
    if (!spotOf(pane, place.key)) list?.scrollToIndex({ index: rowOfStep(rows(), items()[place.index].id, place.key), animated: false });
    // Rows change height as they are measured, so repeat until the match stays a third down the view, or can move no
    // further.
    let [was, there, stuck] = [Number.NaN, 0, 0];
    for (let i = 0; i < 90 && mine === way && there < 5 && stuck < 5; i++) {
      await frame();
      const spot = spotOf(pane, place.key);
      const [m, p, at] = await Promise.all([spot?.node.measure(), port?.measure(), list?.measureScrollPosition()]);
      if (!m || !p || !at || mine !== way) continue;
      const y = m.pagePosition.y - p.pagePosition.y + m.bounds.size.height * spot!.share(m.bounds.size.width);
      const to = p.bounds.size.height / 3;
      if (Math.abs(y - to) < 1.5) {
        there++;
        continue;
      }
      there = 0;
      stuck = Math.abs(y - was) < 0.5 ? stuck + 1 : 0;
      was = y;
      list?.scrollToIndex({ index: at.index, viewOffset: to - y - at.offset, animated: false });
    }
    if (mine === way) take();
  };
  effect(() => {
    const hit = targetOf(pane);
    if (hit) untracked(() => void go(hit));
  });
  effect(() => {
    const to = jumps()[pane];
    if (to) untracked(() => void go({ ...to, kind: "assistant", time: 0 }));
  });

  const leave = () => {
    const p = placeOf(view);
    if (p && now.mode !== "opening") untracked(() => leftAt(view, { ...p, stamp: stamp(), unseen: now.unseen || undefined }));
  };
  effect(() => {
    const is = shown();
    if (here && !is) leave();
    here = is;
  });
  effect(() => {
    const mine = { message: messageBy, page: pageBy, top: toTop };
    moves.set(pane, mine);
    ends.set(pane, toEnd);
    folds.set(pane, folding);
    return () => {
      if (moves.get(pane) === mine) moves.delete(pane);
      if (ends.get(pane) === toEnd) ends.delete(pane);
      if (folds.get(pane) === folding) folds.delete(pane);
      release();
      sticks = 0;
      if (here) leave();
    };
  });

  return {
    follows: () => mode() === "following",
    away,
    unseen,
    spare,
    toEnd,
    reflowed,
    startsAtEnd: !left,
    list: (r: ListRef) => void (list = r),
    port: (r: ViewRef) => void (port = r),
    node(id: string, node: ViewRef) {
      nodes.set(id, node);
      return () => nodes.get(id) === node && nodes.delete(id);
    },
    /** This event comes after the scroll event that caused it. */
    lowest(id: string | undefined) {
      lowest = id;
      void note();
    },
    scrolled(e: { offset: { y: number }; size: { height: number }; contentSize: { height: number } }) {
      // Before the chat has loaded there is a placeholder, which can scroll in a low pane.
      if (!untracked(rows).length) return;
      become(Scroll.scrolled(now, { offset: e.offset.y, height: e.size.height, content: e.contentSize.height - spared }, { held: !!held || !!untracked(spare), behind: isBehind && isCaughtUp(view), foot: CHAT.bottom }));
      untracked(trim);
      void note();
    },
    grew(content: number) {
      const closed = content - untracked(spare) < now.content;
      spared = untracked(spare);
      become({ ...now, content: content - spared });
      untracked(trim);
      // What came into the empty space is on screen.
      if (untracked(spare) && now.unseen && !isBehind) become({ ...now, unseen: false });
      if (!untracked(spare) && (closed || spared) && now.mode === "reading") {
        become(Scroll.settled(now));
        void note();
      }
      if (held) hold(held);
      else if (Scroll.outgrew(now)) put("end");
    },
    resized(to: number) {
      const other = room && to !== room;
      room = to;
      if (other && now.mode === "following") stick();
    },
    take,
  };
}
