import { expect, test } from "nsh/test";
import { COMMANDS } from "./commands";
import { menuBar } from "./menu";
import * as S from "./state";

test("every command is in the menu bar, once, with its keys", () => {
  S.sessionOn("main", "a:1");
  S.newSession("main", "second");
  type Item = { label?: string; shortcut?: string; submenu?: Item[] };
  const items = (menuBar() as Item[]).flatMap((m) => m.submenu ?? []);
  const named: Record<string, string> = { "Toggle Vertical Tabs": "Vertical Tabs", "Toggle Sidebar": "Show Sidebar", "Toggle Dark Mode": "Dark Mode", "Close Pane": "Close" };
  const missing = COMMANDS.filter((c) => items.filter((i) => i.label === (named[c.label] ?? c.label)).length !== 1);
  expect(missing.map((c) => c.label)).toEqual([]);
  const keys = items.flatMap((i) => i.shortcut ?? []);
  expect(new Set(keys).size).toBe(keys.length);
});
