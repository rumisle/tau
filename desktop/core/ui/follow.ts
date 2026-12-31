import type { ScrollRef } from "nsh";

export function follower() {
  let list: ScrollRef | undefined;
  let at = 0;
  return {
    ref: (r: ScrollRef) => {
      list = r;
      // It was asked to scroll before it existed.
      if (at) setTimeout(() => list?.scrollTo({ y: at, animated: false }), 0);
    },
    onScroll: (e: { offset: { y: number } }) => {
      at = e.offset.y;
    },
    /** `over`: the height of a heading to show as well, if there is room. */
    show(top: number, height: number, room: number, over = 0) {
      const to = top - over < at ? top - over : top + height > at + room ? top + height - room : at;
      if (Math.abs(to - at) < 0.5) return;
      at = Math.max(0, to);
      list?.scrollTo({ y: at, animated: false });
    },
  };
}
