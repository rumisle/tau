import { expect, test } from "nsh/test";
import { ceiling, change, dayBefore, dayName, modelName, money, repliesOf } from "../../../extensions/usage/report";

test("money, changes and names, as tau writes them", () => {
  expect([0, 0.0042, 4.2, 1234.5].map(money)).toEqual(["$0", "$0.0042", "$4.20", "$1,234.50"]);
  expect([change(112, 100), change(95, 100), change(5, 0)]).toEqual(["+12%", "\u22125%", undefined]);
  expect([modelName("fireworks/accounts/fireworks/models/kimi-k3"), modelName("tau/compaction")]).toEqual(["kimi-k3", "Compaction"]);
  expect([repliesOf("a/b", 1), repliesOf("tau/cache-warming", 1200)]).toEqual(["1 answer", "1,200 refreshes"]);
  expect(dayName("2026-10-01")).toBe("Oct 1");
  expect(["2026-03-01", "2027-01-01"].map(dayBefore)).toEqual(["2026-02-28", "2026-12-31"]);
});

test("a chart's top is a round number over its largest value", () => {
  expect([0, 0.7, 3.2, 41, 1000].map(ceiling)).toEqual([0, 1, 5, 50, 1000]);
});
