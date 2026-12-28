import { expect, test } from "nsh/test";
import { COMMANDS, keyOf, usedBy } from "./commands";
import { canonical, record, recorded, unfit } from "./keys";

test("a keystroke is written one way, whoever wrote it", () => {
  expect(canonical("Shift+Command+D")).toBe(canonical("mod+shift+d"));
  expect(canonical("option+ctrl+=")).toBe("ctrl+alt+plus");
});

test("no two commands start with the same keys, and none with keys it could not record", () => {
  const keys = COMMANDS.flatMap((c) => c.keys.map(canonical));
  expect(keys.filter((k, i) => keys.indexOf(k) !== i)).toEqual([]);
  expect(COMMANDS.flatMap((c) => c.keys).map(unfit).filter(Boolean)).toEqual([]);
});

test("a recorded shortcut takes the command's own place, one taken away leaves none, and a reset brings it back", () => {
  record({ "New Tab": "ctrl+j" });
  expect([keyOf("New Tab"), usedBy("ctrl+j")?.label, usedBy("mod+t")]).toEqual(["ctrl+j", "New Tab", undefined]);
  record({ "New Tab": "" });
  expect(keyOf("New Tab")).toBe(undefined);
  record({ "New Tab": undefined });
  expect([keyOf("New Tab"), Object.keys(recorded())]).toEqual(["mod+t", []]);
});
