// The design system (docs/desktop-design.md).

import type { MacOsBackdropMaterial } from "nsh";
import { token } from "nsh";
import { dark, shade, themed, thin, tint } from "./theme";
import { MAC } from "../system";
import { zoomed } from "./zoom";

export const INK = {
  get text() { return token("ink"); },
  get strong() { return token("strong"); },
  get soft() { return token("soft"); },
  get quiet() { return token("quiet"); },
  get faint() { return token("faint"); },
  get dim() { return token("dim"); },
  get icon() { return token("icon"); },
  get accent() { return token("brand"); },
  get on() { return token("on-brand"); },
  get press() { return token("brand-press"); },
  get good() { return token("good"); },
  get bad() { return token("bad"); },
  get warm() { return token("warm"); },
  get added() { return token("good"); },
  get removed() { return token("bad"); },
  get raised() { return token("raised"); },
};
export const over = (alpha: number) => thin("raised", alpha);

// --- Shared sizes and states

export const SPACE = {
  /** Two lines of one thing. */
  line: 2,
  /** Small things in a group. */
  group: 4,
  /** A small icon and its label. */
  near: 6,
  /** An icon and its label in a row; buttons side by side. */
  part: 8,
  /** A card's rows and its edge. */
  row: 10,
  /** Text and the edge of its box. Use two less when an icon comes first. */
  text: 14,
  /** A page and its edge. */
  page: 20,
  /** Between sections of a page. */
  section: 30,
};

/** One-line controls are capsules and need no radius. Something in another's corner uses `within`. */
export const RADIUS = {
  popup: 14,
  card: 12,
  pane: 10,
  row: 9,
  box: 6,
  mark: 4,
};
export const within = (outer: number, gap: number) => Math.max(0, outer - gap);

/** An edge goes around something raised; a rule goes between things. An edge is always a border, because macOS does not
 * draw a shadow without blur. */
export const EDGE = { width: 0.5, get color() { return shade(0.12); } };
export const RULE = { width: 1, get color() { return shade(0.08); } };
export const edged = () => ({ borderWidth: EDGE.width, borderColor: EDGE.color });

const grounds = (rest: () => string, hover: () => string, held: () => string) => ({
  get rest() { return rest(); },
  get hover() { return { backgroundColor: hover() }; },
  get held() { return { backgroundColor: held() }; },
});
/** No background until hovered: rows, icons. */
export const QUIET = grounds(() => "transparent", () => shade(0.05), () => shade(0.09));
/** A standalone button. */
export const BUTTON = grounds(() => shade(0.07), () => shade(0.11), () => shade(0.15));
/** The main action. */
export const PRIMARY = grounds(() => `${token("brand")}`, () => `${token("brand-press")}`, () => `${token("brand-press")}`);
/** A destructive action. */
export const DANGER = grounds(() => thin("bad", 0.13), () => thin("bad", 0.2), () => thin("bad", 0.26));
/** For `disabledStyle`. */
export const OFF = { opacity: 0.4 };

export const CONTROL = {
  /** In a row or a header. */
  small: { height: 24, icon: 13 },
  /** In the composer or on a page. */
  medium: { height: 28, icon: 16 },
  /** In the title bar and the sidebar. */
  bar: { height: 30, icon: 17 },
  /** A page's main button. */
  large: { height: 34, icon: 16 },
  /** A page's text field. */
  field: { height: 40, icon: 16 },
};
export const ICON = { lead: 15, more: 13, check: 14 };

/** Not fully opaque, because macOS draws no shadow behind an opaque view. */
const raised = (drop: string, alpha: number) => ({ ...edged(), backgroundColor: over(0.99), boxShadow: `${drop} rgba(0, 0, 0, ${+(dark() ? alpha * 2.4 : alpha).toFixed(3)})` });
export const RAISED = {
  /** Fields and keys. */
  get low() { return raised("0 1px 3px", 0.07); },
  /** The selected segment. */
  get picked() { return dark() ? { backgroundColor: thin("ink", 0.16) } : raised("0 1px 3px", 0.07); },
  /** Things that float: drags, tooltips. */
  get high() { return raised("0 4px 14px", 0.14); },
};
/** Notices and the photo viewer, dark in both appearances. */
export const DARK = {
  ink: "#ffffff",
  quiet: "rgba(255, 255, 255, 0.7)",
  notice: { borderRadius: 18, borderCurve: "continuous" as const, backgroundColor: "rgba(40, 40, 43, 0.92)", boxShadow: "0 6px 24px rgba(0, 0, 0, 0.2)" },
  room: "rgba(20, 20, 22, 0.86)",
  button: grounds(() => "rgba(255, 255, 255, 0.1)", () => "rgba(255, 255, 255, 0.2)", () => "rgba(255, 255, 255, 0.3)"),
};
/** Where a drag will land. */
export const LANDING = { get look() { return { borderWidth: 1, borderColor: INK.accent, backgroundColor: tint(0.12) }; } };

export const GLASS = { material: "titlebar" as MacOsBackdropMaterial, get wash() { return thin("wash", dark() ? 0.55 : 0.45); }, get behind() { return thin("behind", 0.86); } };
/** How far a window's controls fade when it is not in front. */
export const BEHIND = 0.5;

export const PANE = themed({
  lifted: "0 0 44px rgba(0, 0, 0, 0.2)",
  solid: { get focused() { return token("solid"); }, get unfocused() { return token("solid-off"); } },
  focused: {
    get backgroundColor() { return thin("pane", dark() ? 0.78 : 0.6); },
    boxShadow:
      "inset 0 2px 3px -1px rgba(255, 255, 255, 0.7), inset 0 -1px 0 rgba(255, 255, 255, 1), inset 0 -9px 7px -6px rgba(255, 255, 255, 0.9), 0 0 0 1px rgba(0, 0, 0, 0.07), 0 0 10px rgba(0, 0, 0, 0.15)",
  },
  unfocused: {
    get backgroundColor() { return thin("pane", dark() ? 0.55 : 0.43); },
    boxShadow:
      "inset 0 2px 3px -1px rgba(255, 255, 255, 0.6), inset 0 -1px 0 rgba(255, 255, 255, 0.95), inset 0 -9px 7px -6px rgba(255, 255, 255, 0.85), 0 0 0 1px rgba(0, 0, 0, 0.035), 0 0 10px rgba(0, 0, 0, 0.075)",
  },
}, {
  lifted: "0 0 44px rgba(0, 0, 0, 0.55)",
  focused: {
    boxShadow: "inset 0 1px 0 rgba(255, 255, 255, 0.09), 0 0 0 1px rgba(255, 255, 255, 0.07), 0 0 10px rgba(0, 0, 0, 0.4)",
  },
  unfocused: {
    boxShadow: "inset 0 1px 0 rgba(255, 255, 255, 0.05), 0 0 0 1px rgba(255, 255, 255, 0.045), 0 0 10px rgba(0, 0, 0, 0.25)",
  },
});

export const BAR = 46;
/** Windows has the window's buttons on the right, where a pane has its own. Without a title bar, panes start below them. */
export const STRIP = MAC ? 0 : 36;
export const KEYCAP_FADE = { in: 100, out: 80 };
/** Optical offsets for icons. */
export const DROP = { tab: 0, row: 1.8, header: 0.5 };
export const LIFT = { tab: 1, session: 1 };
export const SIDEBAR = 240;
export const SIDE = {
  controls: { x: 18, y: 18 },
  line: MAC ? 25 : STRIP / 2,
  /** The x of each button's centre. */
  toggle: MAC ? 107 : 27,
  buttons: [156, 186, 215.5],
  /** Where a pane's header starts to clear the window buttons. */
  clear: 123,
  clearAlone: 87,
  top: STRIP || 44,
  host: 32,
  label: 25.5,
  row: 32,
  sessionGap: 6.5,
  hostGap: 14.5,
  inset: 20,
  pill: { left: 10, right: 10, height: 30 },
  get hovered() { return QUIET.hover.backgroundColor; },
  actions: [190, 214],
  bottom: 25,
  update: 36,
};
export const CONTROLS = { x: 16, y: 16 };

export const TAB = themed({
  width: 240,
  narrow: 84,
  height: 30,
  padding: 10,
  selected: {
    backgroundColor: "rgba(255, 255, 255, 0.5)",
    boxShadow:
      "inset 0 1px 0 rgba(255, 255, 255, 0.8), inset 0 -1px 0 rgba(255, 255, 255, 0.7), 0 0 0 1px rgba(0, 0, 0, 0.12), 0 1px 4px rgba(0, 0, 0, 0.08)",
  },
  /** Selected, in a window that is not in front. */
  behind: { backgroundColor: "rgba(255, 255, 255, 0.6)", boxShadow: "0 0 0 1px rgba(0, 0, 0, 0.09)" },
  unselected: { backgroundColor: "rgba(0, 0, 0, 0)", boxShadow: "none" },
  leave: { duration: 100 },
  arrive: { delay: 135, duration: 170 },
  /** A tab that is open in its own window. */
  away: 0.45,
  hovered: { backgroundColor: "rgba(0, 0, 0, 0.06)", boxShadow: "none" },
  close: { size: 15, right: 8 },
  /** With a pane dragged over it. */
  dropOver: { backgroundColor: "rgba(255, 255, 255, 0.45)", boxShadow: "0 0 0 1px rgba(0, 0, 0, 0.06)" },
  track: { backgroundColor: "rgba(0, 0, 0, 0.085)", inset: 2, left: 16.5 },
  fade: "linear-gradient(to left, transparent, black 14px)",
  fadeUnderClose: "linear-gradient(to left, transparent 16px, black 34px)",
  room: 10,
  separator: { width: 1, height: 16, color: "rgba(0, 0, 0, 0.13)" },
}, {
  behind: { backgroundColor: "rgba(255, 255, 255, 0.07)", boxShadow: "0 0 0 1px rgba(230, 237, 243, 0.12)" },
  selected: {
    backgroundColor: "rgba(255, 255, 255, 0.13)",
    boxShadow: "inset 0 1px 0 rgba(255, 255, 255, 0.12), 0 0 0 1px rgba(255, 255, 255, 0.07), 0 1px 4px rgba(0, 0, 0, 0.35)",
  },
  hovered: { backgroundColor: "rgba(255, 255, 255, 0.07)" },
  dropOver: { backgroundColor: "rgba(255, 255, 255, 0.16)", boxShadow: "0 0 0 1px rgba(255, 255, 255, 0.1)" },
  track: { backgroundColor: "rgba(0, 0, 0, 0.24)" },
  separator: { color: "rgba(255, 255, 255, 0.13)" },
});

export const HEADER = { height: 36, left: 13, buttons: 13, pitch: 24, right: 11.5 };

/** Windows draws a window's edge itself. */
export const RIM = !MAC ? {} : themed({
  borderRadius: 16,
  boxShadow:
    "inset 0 1px 0 rgba(255, 255, 255, 0.95), inset 0 3px 3px -2px rgba(255, 255, 255, 0.35), inset 0 -1px 0 rgba(255, 255, 255, 0.75)",
}, {
  boxShadow: "inset 0 0 0 1px rgba(255, 255, 255, 0.1), inset 0 1px 0 rgba(255, 255, 255, 0.12)",
});

/** The hairline is a border, because a shadow without blur is not drawn around a view with a backdrop. */
const GLASS_PANEL = {
  ground: () => (MAC ? thin("popup", dark() ? 0.72 : 0.35) : token("popup")),
  shadow: () => `0 10px 32px rgba(0, 0, 0, ${dark() ? 0.43 : 0.18})`,
};

export const MENU = themed({
  row: 28,
  tabRow: 42,
  footer: 32,
  rows: 15,
  field: 30,
  heading: { fontSize: 11, fontWeight: "600" as const, get color() { return INK.quiet; } },
  pad: SPACE.part,
  highlightRadius: RADIUS.row,
  get highlight() { return INK.accent; },
  get rule() { return RULE.color; },
  material: "headerView" as const,
  panel: {
    padding: 5,
    borderRadius: RADIUS.popup,
    borderCurve: "continuous" as const,
    overflow: "hidden" as const,
    borderWidth: EDGE.width,
    get borderColor() { return EDGE.color; },
    get backgroundColor() { return GLASS_PANEL.ground(); },
    get boxShadow() { return GLASS_PANEL.shadow(); },
  },
  fieldLook: {
    marginBottom: SPACE.part,
    paddingHorizontal: SPACE.part,
    gap: SPACE.part,
    borderRadius: RADIUS.row,
    borderCurve: "continuous" as const,
    get backgroundColor() { return shade(0.05); },
  },
}, {});

export const TYPE = { mono: "ui-monospace" };
/** For a window's root. macOS makes letters bolder by default, about a fifth, more so on dark. */
export const LETTERS = { fontSmoothing: "antialiased" } as const;

/** Sizes in chats, which follow the zoom. */
export const CHAT = zoomed({
  column: 700,
  pad: { least: 14, most: 28 },
  top: 22,
  bottom: 64,
  text: 13.5,
  line: 20,
  small: 12.5,
  figure: 11.5,
  tiny: 11,
  code: 12,
  card: { radius: RADIUS.card, text: SPACE.text, icon: SPACE.text - 2 },
  space: { turn: 36, steer: 24, post: 18, more: 5, work: 8, answer: 10 },
  meta: { height: 24, gap: 5 },
  row: { height: 28, mark: 14, gap: 8, reach: 8 },
  subagent: { pad: 8, line: 19, mark: 0.5 + 8 + 9.5 },
  /** Longer output scrolls. */
  output: 17 * 14 + 16,
  rise: 22,
  roll: 14,
  fade: { start: 26, end: 34 },
  band: 56,
  ring: { size: 15, width: 2.2 },
  bubble: { radius: 18, text: SPACE.text, above: 8.5 },
  composer: {
    below: 16,
    radius: 20,
    text: SPACE.text,
    inset: 6,
    most: 200,
    button: 28,
  },
});

export const TONE = themed({
  user: "rgba(118, 118, 128, 0.12)",
  get ghost() { return shade(0.16); },
  get thread() { return RULE.color; },
  get rule() { return RULE.color; },
  get well() { return shade(0.035); },
  added: "rgba(52, 168, 83, 0.13)",
  removed: "rgba(229, 72, 59, 0.11)",
  quote: { get bar() { return tint(0.6); }, get ground() { return tint(dark() ? 0.13 : 0.07); }, get words() { return tint(dark() ? 0.2 : 0.11); } },
  found: { other: "rgba(255, 204, 0, 0.3)", here: "rgba(255, 179, 0, 0.62)" },
  /** The same on a colour, where these would be mud. */
  foundOn: { other: "#ffe28a", here: "#ffb300", ink: "#1d1d1f" },
  field: {
    focused: { get backgroundColor() { return thin("field", 0.94); }, get borderColor() { return EDGE.color; }, boxShadow: "0 4px 16px rgba(0, 0, 0, 0.07)" },
    unfocused: { get backgroundColor() { return thin("field", 0.62); }, get borderColor() { return RULE.color; }, boxShadow: "none" },
  },
}, {
  user: "rgba(230, 237, 243, 0.085)",
  added: "rgba(76, 194, 116, 0.16)",
  removed: "rgba(255, 111, 99, 0.15)",
  field: {
    focused: { boxShadow: "0 4px 16px rgba(0, 0, 0, 0.25)" },
  },
});

export const PACE = {
  fades: { transitionProperty: "opacity", transitionDuration: 130 } as const,
  copied: 1400,
  rollOut: 160,
  /** How a streaming answer is revealed (docs/streaming.md): over at most `spread` ms, at least `floor` characters per
   * second. `room` is the time constant of its growing height. */
  reveal: { spread: 350, floor: 40, room: 55 },
};

/** The colours are read when drawn. Spread this object, or they stay those of the scheme it was made in. */
export const CARD = {
  popup: {
    borderRadius: RADIUS.popup,
    borderCurve: "continuous" as const,
    overflow: "hidden" as const,
    borderWidth: EDGE.width,
    get borderColor() { return EDGE.color; },
    get backgroundColor() { return GLASS_PANEL.ground(); },
    get boxShadow() { return GLASS_PANEL.shadow(); },
    transitionProperty: "opacity, transform",
    transitionDuration: 130,
  },
  away: { opacity: 0, transform: [{ translateY: 5 }, { scale: 0.98 }] },
  macos: { backdrop: { material: MENU.material, blending: "withinWindow" as const, state: "active" as const } },
  models: { width: 292, list: 288, /** From this many models on, recent ones are listed first. */ many: 7 },
};
