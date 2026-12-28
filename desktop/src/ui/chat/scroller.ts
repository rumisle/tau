// Applies the rules in src/scroll.ts to the list: where a chat opens, following its end, and going to a match
// (docs/reading-position.md).

import { batch, effect, type ListRef, signal, untracked, type ViewRef } from "nsh";
import { currentWindow } from "nsh/desktop";
import { locate, marksOf, targetOf } from "../../find";
import { jumps } from "../../links";
import { CHAT } from "../../look";
import { allRead, ends, leftAt, opensAt, placeOf, showsNewest, stampOf, turns } from "../../reading";
import { type Row, rowOfStep } from "../../rows";
import * as Scroll from "../../scroll";
import type { Hit } from "../../server/search";
import { chatOf, isCaughtUp } from "../../server/link";
import * as S from "../../state";
import * as X from "../../transcript";
import { zoom } from "../../zoom";
import { spotOf } from "./Marks";
import { opening } from "./parts";

/** A position is held until rows have kept their height for SETTLES ms, but no longer than HOLDS. */
const SETTLES = 300;
const HOLDS = 2000;
const SPRING = 600;

const frame = () => new Promise((r) => requestAnimationFrame(r));

export type Scroller = ReturnType<typeof scroller>;

export function scroller(view: string, pane: string, rows: () => Row[]) {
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

  const nodes = new Map<string, ViewRef>();
  let lowest: string | undefined;
  const lowOf = async () => {
    const id = lowest;
    const [m, p] = await Promise.all([id === undefined ? null : nodes.get(id)?.measure(), port?.measure()]);
    return id !== undefined && m && p ? { key: id, offset: Math.min(m.bounds.size.height, p.pagePosition.y + p.bounds.size.height - CHAT.bottom - m.pagePosition.y) } : undefined;
  };
  const note = async () => {
    if (now.mode === "opening" || held) return;
    const end = now.mode === "following";
    const [at, low] = await Promise.all([list?.measureScrollPosition(), end ? lowOf() : undefined]);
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
  const toEnd = () => {
    take();
    become({ ...now, mode: "following", unseen: false, seen: undefined });
    list?.scrollToEnd({ animated: true });
  };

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
  effect(() => (mode() !== "opening" && !unseen() ? showsNewest(view) : undefined));
  let last: string | undefined;
  effect(() => {
    const is = stamp();
    if (last && is !== last) become(Scroll.came(now));
    last = is;
  });

  const turnBy = async (d: 1 | -1) => {
    const at = await list?.measureScrollPosition();
    if (!at) return;
    take();
    const all = untracked(rows);
    let to = d > 0 ? at.index + 1 : all[at.index]?.first && at.offset <= CHAT.top + 8 ? at.index - 1 : at.index;
    while (to > 0 && to < all.length && !all[to].first) to += d;
    if (to >= all.length) toEnd();
    else if (to <= 0) list?.scrollTo({ y: 0, animated: true });
    else list?.scrollToIndex({ index: to, viewOffset: -CHAT.space.turn + CHAT.top, animated: true });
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

  effect(() => {
    turns.set(pane, turnBy);
    ends.set(pane, toEnd);
    return () => {
      if (turns.get(pane) === turnBy) turns.delete(pane);
      if (ends.get(pane) === toEnd) ends.delete(pane);
      release();
      sticks = 0;
      const p = placeOf(view);
      if (p && now.mode !== "opening") untracked(() => leftAt(view, { ...p, stamp: stamp(), unseen: now.unseen || undefined }));
    };
  });

  return {
    follows: () => mode() === "following",
    away,
    unseen,
    toEnd,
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
      become(Scroll.scrolled(now, { offset: e.offset.y, height: e.size.height, content: e.contentSize.height }, { held: !!held, behind: isBehind && isCaughtUp(view), foot: CHAT.bottom }));
      void note();
    },
    grew(content: number) {
      become({ ...now, content });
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
