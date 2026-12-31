import { expect, test } from "nsh/test";
import type { FileRef } from "../../../extensions/chat/file";
import { album } from "../../../extensions/chat/Files";

const photo = (width: number, height: number): FileRef => ({ name: "p", photo: true, type: "image/png", width, height });

test("photos stand in rows that fill the width, one alone in its own shape and never larger than it is", () => {
  const rows = album([photo(1200, 800), photo(600, 900), photo(1000, 1000), photo(1600, 900)], 400, 150);
  expect(rows.map((r) => r.length)).toEqual([3, 1]);
  expect(Math.round(rows[0].reduce((n, p) => n + p.w, 0) + 6)).toBe(400);
  expect(new Set(rows[0].map((p) => Math.round(p.h))).size).toBe(1);
  expect(album([photo(40, 40)], 400, 150)[0][0]).toMatchObject({ w: 40, h: 40 });
  expect(Math.round(album([photo(3000, 1000)], 400, 150)[0][0].w)).toBe(400);
  const [[wide]] = album([photo(2000, 400)], 400, 150);
  expect(wide.w / wide.h).toBeCloseTo(5);
});
