import { expect, test } from "nsh/test";
import { clock } from "./turns";

test("a time says its day when that is another", () => {
  const at = (days: number) => {
    const d = new Date();
    return new Date(d.getFullYear(), d.getMonth(), d.getDate() + days, 9, 5).getTime();
  };
  expect([-1, 0, 1].map((n) => clock(at(n)))).toEqual(["Yesterday 09:05", "09:05", "Tomorrow 09:05"]);
  expect(clock(at(3))).toMatch(/^[A-Z][a-z]+ \d+( \d+)?, 09:05$/);
});
