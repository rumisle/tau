// The colours, as "tau/theme": light or dark, and the themes to choose from. Everything is read when drawn, so it follows
// the system.

import { colorScheme, setColorScheme, setTheme, signal, Storage, token, untracked } from "nsh";
import app from "../../theme.json";
import { inkOn } from "./contrast";

export { contrast, inkOn } from "./contrast";

export const dark = () => colorScheme() === "dark";

export type Appearance = "system" | "light" | "dark";
const APPEARANCE = "appearance.v1";
export const appearance = signal<Appearance>("system");
export function setAppearance(to: Appearance) {
  appearance.set(to);
  setColorScheme(to);
  void Storage.setItem(APPEARANCE, to);
}
/** The system's appearance when the user switched away from it. Switching back to it follows the system again. */
let apart: boolean | undefined;
export function toggleDark() {
  const to = !dark();
  if (untracked(appearance) === "system") apart = !to;
  setAppearance(to === apart ? "system" : to ? "dark" : "light");
  if (to === apart) apart = undefined;
}
void Storage.getItem(APPEARANCE).then((kept) => /^(system|light|dark)$/.test(kept ?? "") && (appearance.set(kept as Appearance), setColorScheme(kept as Appearance)));

export const shade = (alpha: number) => thin("shade", dark() ? alpha * 1.25 : alpha);

export const thin = (name: Parameters<typeof token>[0], alpha: number) => faded(`${token(name)}`, alpha);
/** "#rrggbb", see-through. */
export function faded(color: string, alpha: number) {
  const n = Number.parseInt(color.slice(1, 7), 16);
  return `rgba(${n >> 16}, ${(n >> 8) & 255}, ${n & 255}, ${+alpha.toFixed(3)})`;
}
export const tint = (alpha: number) => thin("brand", alpha);

type Tree = { readonly [k: string]: unknown };
type Part<T> = { [K in keyof T]?: T[K] extends Tree ? Part<T[K]> : unknown };
const isTree = (v: unknown): v is Tree => !!v && typeof v === "object" && !Array.isArray(v);
/** Merges two sets of values, and reads the right one on each access. */
export function themed<T extends Tree>(light: T, onDark: Part<T>): T {
  const out = {};
  for (const [k, v] of Object.entries(light)) {
    const d = (onDark as Tree)[k];
    const both = isTree(v) ? themed(v, (d ?? {}) as Part<Tree>) : undefined;
    Object.defineProperty(out, k, { enumerable: true, get: () => both ?? (d !== undefined && dark() ? d : light[k]) });
  }
  return out as T;
}

// The themes. Each defines a ground, a wash, an ink and an accent, and `derive` computes the rest. theme.json holds the
// first one, which the app starts with.

interface Source {
  ground: string;
  /** The window around the panes, which goes slowly over to `glow`, if there is one. */
  wash: string;
  glow?: string;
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
  { id: "slate", name: "Slate", light: { ground: "#ffffff", wash: "#ededee", ink: "#1d1d1f", accent: "#0a63ef" }, dark: { ground: "#0f1319", wash: "#1d242d", ink: "#e6edf3", accent: "#3485fa" } },
  { id: "rose", name: "Rose", light: { ground: "#fffcfd", wash: "#f7e6ec", ink: "#291c21", accent: "#d3306a" }, dark: { ground: "#191115", wash: "#2d2026", ink: "#f3e7eb", accent: "#e15587" } },
  { id: "iris", name: "Iris", light: { ground: "#fdfcff", wash: "#ebe7f8", ink: "#211d2e", accent: "#6a45e0" }, dark: { ground: "#14111e", wash: "#252132", ink: "#e9e5f6", accent: "#8b70f2" } },
  { id: "ocean", name: "Ocean", light: { ground: "#fafdfd", wash: "#deeef0", ink: "#152427", accent: "#0b7f93" }, dark: { ground: "#0b1618", wash: "#18272a", ink: "#dcebed", accent: "#2393a7" } },
  { id: "moss", name: "Moss", light: { ground: "#fcfdfb", wash: "#e4eee3", ink: "#1b241c", accent: "#2b8449" }, dark: { ground: "#0f1611", wash: "#1d2720", ink: "#e1ece3", accent: "#389658" } },
  { id: "amber", name: "Amber", light: { ground: "#fffdf9", wash: "#f6ebd8", ink: "#2b2318", accent: "#b85a08" }, dark: { ground: "#18130c", wash: "#2b2318", ink: "#f2e8d9", accent: "#c8701c" } },
  { id: "paper", name: "Paper", light: { ground: "#fbf5e8", wash: "#eddec5", ink: "#33291f", accent: "#a6472a" }, dark: { ground: "#1b1512", wash: "#2e231f", ink: "#eee1d6", accent: "#d26845" } },
  { id: "graphite", name: "Graphite", light: { ground: "#ffffff", wash: "#e7e7e8", ink: "#1c1c1e", accent: "#232427" }, dark: { ground: "#131314", wash: "#272728", ink: "#e9e9ea", accent: "#e1e2e5" } },
  { id: "osmanthus", name: "Osmanthus", light: { ground: "#fffbf2", wash: "#f8ebcd", glow: "#e6ecd0", ink: "#3a3021", accent: "#a5620c" }, dark: { ground: "#121b17", wash: "#1c2e29", glow: "#403924", ink: "#e5e1d3", accent: "#f1cc79" } },
  { id: "plum-rain", name: "Plum Rain", light: { ground: "#f9fafb", wash: "#d9e4ea", glow: "#e6deee", ink: "#2b3541", accent: "#4a639e" }, dark: { ground: "#121a22", wash: "#1e2e38", glow: "#3c384e", ink: "#dae2ea", accent: "#aecaee" } },
  { id: "celadon", name: "Celadon", light: { ground: "#f8fbf8", wash: "#d4e8dd", glow: "#e8ecd6", ink: "#25372f", accent: "#2f745c" }, dark: { ground: "#0f1c1a", wash: "#19302f", glow: "#2b4234", ink: "#d7e5de", accent: "#9edabf" } },
  { id: "firefly", name: "Firefly", light: { ground: "#fafbf2", wash: "#e6edc9", glow: "#d5e6e8", ink: "#2d3526", accent: "#58720c" }, dark: { ground: "#131924", wash: "#20283a", glow: "#30412a", ink: "#dde4d8", accent: "#dbe882" } },
  { id: "persimmon", name: "Persimmon", light: { ground: "#fffaf6", wash: "#fadfcd", glow: "#e3ebe4", ink: "#3f2f28", accent: "#bb4a1a" }, dark: { ground: "#0e1c1c", wash: "#183031", glow: "#543425", ink: "#eadfd3", accent: "#fbb68c" } },
  { id: "taro-milk", name: "Taro Milk", light: { ground: "#fcfafd", wash: "#e9dff1", glow: "#f6e7da", ink: "#3b3245", accent: "#7d52a3" }, dark: { ground: "#1b1621", wash: "#30293e", glow: "#4a3340", ink: "#e6deea", accent: "#dabeed" } },
  { id: "jellyfish", name: "Jellyfish", light: { ground: "#f9faff", wash: "#d9e4fc", glow: "#f4dcf0", ink: "#2a3052", accent: "#5560cc" }, dark: { ground: "#151727", wash: "#20294a", glow: "#4f2e54", ink: "#dee0ed", accent: "#c5c4fb" } },
  { id: "first-light", name: "First Light", light: { ground: "#fffbfa", wash: "#ffdfd0", glow: "#d8e4fb", ink: "#3a3341", accent: "#b34a6c" }, dark: { ground: "#171725", wash: "#252945", glow: "#563242", ink: "#e8dee6", accent: "#f9b5c3" } },
  { id: "blue-porcelain", name: "Blue Porcelain", light: { ground: "#fcfdfe", wash: "#dde7f5", glow: "#f0eee6", ink: "#1c2a48", accent: "#1f52ad" }, dark: { ground: "#111828", wash: "#1c2c4b", glow: "#21404e", ink: "#dbe2ee", accent: "#abc9fa" } },
  { id: "seaglass", name: "Seaglass", light: { ground: "#f7fcfb", wash: "#c9e9e5", glow: "#dbe4f8", ink: "#203739", accent: "#0c747c" }, dark: { ground: "#0c1c1d", wash: "#163232", glow: "#2a3b54", ink: "#d3e6e5", accent: "#80dbcf" } },
  { id: "cat-nap", name: "Cat Nap", light: { ground: "#fdfaf7", wash: "#eee2d6", glow: "#f7dada", ink: "#3b302b", accent: "#a94d5c" }, dark: { ground: "#1d1716", wash: "#302826", glow: "#463338", ink: "#eadeda", accent: "#f3b9c2" } },
  { id: "sesame", name: "Sesame", light: { ground: "#fbfaf8", wash: "#e9e5de", glow: "#dce2e4", ink: "#2e2c2a", accent: "#6a5947" }, dark: { ground: "#1a1817", wash: "#2b2825", glow: "#313b40", ink: "#e5e1da", accent: "#d7c8b2" } },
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
  /** Closer to the theme's own letters, so that it is at home in each. */
  const tuned = (color: string) => mix(color, s.ink, 0.14);
  return {
    ink: s.ink,
    strong: ink(strong),
    soft: ink(soft),
    quiet: ink(quiet),
    faint: ink(faint),
    dim: ink(dim),
    icon: ink(icon),
    brand: s.accent,
    "on-brand": inkOn(s.accent, ["#ffffff", dark ? s.ground : s.ink]),
    "brand-press": mix(s.accent, dark ? "#ffffff" : "#000000", dark ? 0.18 : 0.13),
    good: tuned(dark ? "#3fb950" : "#1f7a3b"),
    bad: tuned(dark ? "#ff7b72" : "#bf3329"),
    warm: tuned(dark ? "#d29922" : "#e08a2c"),
    shade: dark ? s.ink : "#000000",
    raised: dark ? step(0.09) : mix(s.ground, "#ffffff", 0.6),
    pane: s.ground,
    wash: s.wash,
    glow: s.glow ?? s.wash,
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

const THEME = "theme.v1";
type Picked = { light: string; dark: string };
export const picked = signal<Picked>({ light: THEMES[0].id, dark: THEMES[0].id });
const byId = (id: string) => THEMES.find((t) => t.id === id) ?? THEMES[0];
function apply(to: Picked) {
  picked.set(to);
  const first = to.light === THEMES[0].id && to.dark === THEMES[0].id;
  setTheme(first ? null : { ...app, cssVars: { ...app.cssVars, light: derive(byId(to.light).light, false), dark: derive(byId(to.dark).dark, true) } });
}
export function pickTheme(to: Partial<Picked>) {
  apply({ ...picked(), ...to });
  void Storage.setItem(THEME, JSON.stringify(picked()));
}
void Storage.getItem(THEME).then((kept) => kept && apply({ ...picked(), ...JSON.parse(kept) })).catch(() => {});
