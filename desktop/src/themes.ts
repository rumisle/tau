// The themes. Each defines a ground, a wash, an ink and an accent, and `derive` computes the rest. theme.json holds the
// first one, which the app starts with.

import { setTheme, signal, Storage } from "nsh";
import app from "../theme.json";

interface Source {
  ground: string;
  wash: string;
  ink: string;
  accent: string;
}
export interface Theme {
  id: string;
  name: string;
  light: Source;
  dark: Source;
}

export const THEMES: Theme[] = [
  { id: "slate", name: "Slate", light: { ground: "#ffffff", wash: "#f4f1ee", ink: "#1d1d1f", accent: "#0a63ef" }, dark: { ground: "#0f1319", wash: "#0c0e11", ink: "#e6edf3", accent: "#3485fa" } },
  { id: "rose", name: "Rose", light: { ground: "#fffcfd", wash: "#f8ecf0", ink: "#291c21", accent: "#d3306a" }, dark: { ground: "#191115", wash: "#130c0f", ink: "#f3e7eb", accent: "#e15587" } },
  { id: "iris", name: "Iris", light: { ground: "#fdfcff", wash: "#efecf9", ink: "#211d2e", accent: "#6a45e0" }, dark: { ground: "#14111e", wash: "#0f0c17", ink: "#e9e5f6", accent: "#8b70f2" } },
  { id: "ocean", name: "Ocean", light: { ground: "#fafdfd", wash: "#e5f1f3", ink: "#152427", accent: "#0b7f93" }, dark: { ground: "#0b1618", wash: "#081012", ink: "#dcebed", accent: "#2393a7" } },
  { id: "moss", name: "Moss", light: { ground: "#fcfdfb", wash: "#eaf1e8", ink: "#1b241c", accent: "#2b8449" }, dark: { ground: "#0f1611", wash: "#0b100d", ink: "#e1ece3", accent: "#389658" } },
  { id: "amber", name: "Amber", light: { ground: "#fffdf9", wash: "#f8efde", ink: "#2b2318", accent: "#b85a08" }, dark: { ground: "#18130c", wash: "#120e08", ink: "#f2e8d9", accent: "#c8701c" } },
  { id: "paper", name: "Paper", light: { ground: "#fbf5e8", wash: "#efe3ca", ink: "#33291f", accent: "#a6472a" }, dark: { ground: "#1b1512", wash: "#15100d", ink: "#eee1d6", accent: "#d26845" } },
  { id: "graphite", name: "Graphite", light: { ground: "#ffffff", wash: "#ededee", ink: "#1c1c1e", accent: "#232427" }, dark: { ground: "#131314", wash: "#0e0e0f", ink: "#e9e9ea", accent: "#e1e2e5" } },
];

const channels = (hex: string) => [1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16));
export const mix = (a: string, b: string, share: number) => {
  const [x, y] = [channels(a), channels(b)];
  return `#${x.map((v, i) => Math.round(v + (y[i] - v) * share).toString(16).padStart(2, "0")).join("")}`;
};

export function derive(s: Source, dark: boolean): Record<string, string> {
  const ink = (share: number) => mix(s.ink, s.ground, share);
  const step = (share: number) => mix(s.ground, s.ink, share);
  const [strong, soft, quiet, faint, dim, icon] = dark ? [0.167, 0.32, 0.41, 0.49, 0.72, 0.31] : [0.13, 0.33, 0.39, 0.47, 0.7, 0.27];
  const [content, card, well, edge, track] = dark ? [0.066, 0.112, 0.108, 0.108, 0.247] : [0.027, 0.058, 0.08, 0.1, 0.19];
  return {
    ink: s.ink,
    strong: ink(strong),
    soft: ink(soft),
    quiet: ink(quiet),
    faint: ink(faint),
    dim: ink(dim),
    icon: ink(icon),
    brand: s.accent,
    // White, or the ground if the accent is very light.
    "on-brand": channels(s.accent).reduce((a, b) => a + b, 0) / 3 > 170 ? s.ground : "#ffffff",
    "brand-press": mix(s.accent, dark ? "#ffffff" : "#000000", dark ? 0.18 : 0.13),
    good: dark ? "#3fb950" : "#1f7a3b",
    bad: dark ? "#ff7b72" : "#bf3329",
    warm: dark ? "#d29922" : "#e08a2c",
    shade: dark ? s.ink : "#000000",
    raised: dark ? step(0.09) : mix(s.ground, "#ffffff", 0.6),
    pane: s.ground,
    wash: s.wash,
    behind: dark ? step(0.06) : mix(s.wash, "#ffffff", 0.45),
    solid: dark ? step(0.024) : mix(s.ground, s.wash, 0.25),
    "solid-off": dark ? step(0.005) : mix(s.ground, s.wash, 0.7),
    field: dark ? step(0.07) : mix(s.ground, "#ffffff", 0.6),
    popup: dark ? step(0.04) : s.ground,
    side: dark ? step(0.038) : s.ground,
    content: step(content),
    card: step(card),
    well: step(well),
    edge: step(edge),
    track: step(track),
    foreground: "var(--ink)",
    "muted-foreground": "var(--quiet)",
    ring: "var(--brand)",
  };
}

const KEY = "theme.v1";
export type Picked = { light: string; dark: string };
export const picked = signal<Picked>({ light: THEMES[0].id, dark: THEMES[0].id });
const byId = (id: string) => THEMES.find((t) => t.id === id) ?? THEMES[0];
function apply(to: Picked) {
  picked.set(to);
  const first = to.light === THEMES[0].id && to.dark === THEMES[0].id;
  setTheme(first ? null : { ...app, cssVars: { ...app.cssVars, light: derive(byId(to.light).light, false), dark: derive(byId(to.dark).dark, true) } });
}
export function pickTheme(to: Partial<Picked>) {
  apply({ ...picked(), ...to });
  void Storage.setItem(KEY, JSON.stringify(picked()));
}
void Storage.getItem(KEY).then((kept) => kept && apply({ ...picked(), ...JSON.parse(kept) }));
