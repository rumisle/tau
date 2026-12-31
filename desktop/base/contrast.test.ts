import { expect, test } from "nsh/test";
import { contrast, inkOn } from "./contrast";
import { derive, THEMES } from "./themes";

test("contrast is APCA's", () => {
  expect(Math.round(contrast("#000000", "#ffffff") * 10) / 10).toBe(106);
  expect(Math.round(contrast("#ffffff", "#000000") * 10) / 10).toBe(107.9);
  expect(Math.round(contrast("#888888", "#ffffff") * 10) / 10).toBe(63.1);
});

test("what stands on a colour can be read, in every theme and on any other", () => {
  for (const t of THEMES)
    for (const dark of [false, true]) {
      const c = derive(dark ? t.dark : t.light, dark);
      expect(contrast(c["on-brand"], c.brand)).toBeGreaterThan(65);
    }
  expect([inkOn("#ec4c8f"), inkOn("#ffcc00")]).toEqual(["#ffffff", "#1d1d1f"]);
});
