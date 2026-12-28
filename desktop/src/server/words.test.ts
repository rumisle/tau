import { expect, test } from "nsh/test";
import { plainLine } from "./words";

test("a table in a preview is its cells", () => {
  expect(plainLine("| Host | CPU |\n|---|---:|\n| a | 64 |")).toBe("Host, CPU a, 64");
  expect(plainLine("| Host | CPU | |---|---:| | a | 64 |")).toBe("Host, CPU, a, 64");
  expect(plainLine("| 列 | 值 | |---|---| | $\\text{速度}$ | 快 | 以及更多…")).toBe("列, 值, 速度, 快, 以及更多…");
  expect(plainLine("run `ls | wc`")).toBe("run ls | wc");
});
