import { expect, test } from "nsh/test";
import { canonical } from "./keys";

test("a keystroke is written one way, whoever wrote it", () => {
  expect(canonical("Shift+Command+D")).toBe(canonical("mod+shift+d"));
  expect(canonical("option+ctrl+=")).toBe("ctrl+alt+plus");
});
