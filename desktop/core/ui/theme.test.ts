import { expect, test } from "nsh/test";
import app from "../../theme.json";
import { derive, mix, THEMES } from "./theme";

test("theme.json is the first theme", () => {
  expect(app.cssVars.light).toEqual(derive(THEMES[0].light, false));
  expect(app.cssVars.dark).toEqual(derive(THEMES[0].dark, true));
});

function contrast(a: string, b: string) {
  const l = (hex: string) => {
    const [r, g, b] = [1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const [x, y] = [l(a), l(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
}

test("in every theme its text reads on its grounds, what stands on its accent there, and the accent on its pane", () => {
  const weak = THEMES.flatMap((t) =>
    ([["light", t.light, false], ["dark", t.dark, true]] as const).flatMap(([look, source, dark]) => {
      const c = derive(source, dark);
      return [
        ["ink", contrast(c.ink, c.pane), 9],
        ["soft", contrast(c.soft, c.pane), 4.2],
        ["quiet", contrast(c.quiet, c.card), 2.6],
        ["on the accent", contrast(c["on-brand"], c.brand), dark ? 3.55 : 4.5],
        ["accent", contrast(c.brand, c.pane), dark ? 3.1 : 4.5],
        ["bad", contrast(c.bad, c.pane), 4.5],
        ["good", contrast(c.good, c.pane), 4.5],
      ].flatMap(([what, is, least]) => (is < least ? [`${t.name} ${look}: ${what} ${(is as number).toFixed(2)}`] : []));
    }),
  );
  expect(weak).toEqual([]);
  expect(mix("#000000", "#ffffff", 0.5)).toBe("#808080");
});
