import { expect, test } from "nsh/test";
import { canStep, go, leave, place, step } from "./settings";

test("the settings go back the way they came, and never to what is gone", () => {
  go("memory");
  go("memory", "a");
  step(-1);
  expect(place()).toEqual({ page: "memory", item: undefined });
  step(1);
  expect(place().item).toBe("a");
  leave("memory");
  expect([place().item, canStep(1)]).toEqual([undefined, false]);
  step(-1);
  expect([place().page, canStep(-1)]).toEqual(["general", false]);
  go("usage");
  expect(canStep(1)).toBe(false);
  go("usage");
  step(-1);
  expect(place().page).toBe("general");
});
