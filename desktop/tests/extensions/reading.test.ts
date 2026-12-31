import { expect, test } from "nsh/test";
import * as R from "../../../extensions/chat/reading";
import { type Place, stampOf } from "../../../extensions/chat/reading";
import type { Item } from "tau/transcript";

const opensAt = (place: Place | undefined, items: Item[], context: number) => R.opensAt(place, items.map((i) => i.id), stampOf(items), context);

const turn = (id: string, ...texts: string[]) => ({ kind: "turn", id, steps: texts.map((markdown, i) => ({ kind: "text", id: `${id}${i}`, markdown })) }) as unknown as Item;
const left = (items: Item[], over: Partial<Place> = {}): Place => ({ key: items[0].id, offset: 120, height: 600, end: true, stamp: stampOf(items), ...over });

test("a chat opens as it was left, and what came since from the last lines seen", () => {
  const was = [turn("a", "one"), turn("b", "two")];
  expect(opensAt(undefined, was, 60)).toBe("end");
  expect(opensAt(left(was), was, 60)).toBe("end");
  const more = [...was, turn("c", "three")];
  expect(opensAt(left(was, { end: false }), more, 60)).toEqual({ index: 0, offset: 120 });
  expect(opensAt(left(was), [was[0], turn("b", "two and more")], 60)).toEqual({ index: 0, offset: 660 });
  expect(opensAt(left(was), more, 60)).toEqual({ index: 0, offset: 660 });
  expect(opensAt(left(was, { low: { key: "b", offset: 90 } }), more, 60)).toEqual({ index: 1, offset: 30 });
  const asked = [turn("a", "one"), turn("q")];
  expect(opensAt(left(asked), [asked[0], turn("q", "a long answer")], 60)).toEqual({ index: 1, offset: 0 });
  expect(opensAt(left([turn("x")]), was, 60)).toBe("end");
});
