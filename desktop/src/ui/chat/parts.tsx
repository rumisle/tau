// Shared parts of a chat, and how times and amounts are written.

import { batch, computed, Clipboard, createMotion, effect, signal, Text, untracked, View, type JSX } from "nsh";
import { Collapsible } from "nsh/base";
import { CHAT, CONTROL, INK, OFF, PACE, QUIET, RADIUS } from "../../look";
import { z } from "../../zoom";
import { SPRING_PHYSICS } from "../../motion";
import { linkNamed } from "../../server/link";
import { openSettings } from "../../settings";
import * as X from "../../transcript";
import { Icon, type IconName } from "../Icon";
import { Hint } from "../TitleBar";

/** Updates only as often as its text changes. */
export function elapsed(since: () => number | undefined, tenths = true): () => string {
  const words = signal("");
  let timer: ReturnType<typeof setTimeout> | undefined;
  const tell = (from: number) => {
    const ms = Math.max(0, Date.now() - from);
    const step = tenths && ms < 60_000 ? 100 : 1000;
    words.set(ms < 1000 ? "" : ms < 60_000 && !tenths ? `${Math.floor(ms / 1000)}s` : ms < 60_000 ? `${(Math.floor(ms / 100) / 10).toFixed(1)}s` : duration(ms));
    timer = setTimeout(() => tell(from), step - (ms % step));
  };
  effect(() => {
    clearTimeout(timer);
    const from = since();
    if (from !== undefined) untracked(() => tell(from));
  });
  effect(() => () => clearTimeout(timer));
  return words;
}

export function Column(props: { pane: number; children: JSX.Element }) {
  return (
    <View style={{ paddingHorizontal: Math.max(CHAT.pad.least, Math.min(CHAT.pad.most, props.pane * 0.05)), pointerEvents: "box-none" }} class="items-center">
      <View style={{ width: "100%", maxWidth: CHAT.column, pointerEvents: "box-none" }}>{props.children}</View>
    </View>
  );
}

export function Away(props: { words: string; name?: string; size: number }) {
  return (
    <Text style={{ numberOfLines: 1, fontSize: props.size, color: INK.quiet }}>
      {props.words}
      <If when={props.name && linkNamed(props.name)?.status() === "refused"}>
        {"  "}
        <Text style={{ color: INK.accent }} onPress={() => openSettings("server", props.name)}>Change Token…</Text>
      </If>
    </Text>
  );
}

export function arrival(id: string, keyframes: Record<string, number[]>) {
  if (!X.fresh.delete(id)) {
    return undefined;
  }
  return createMotion({ enter: { spring: SPRING_PHYSICS, keyframes: { opacity: [0, 1], ...keyframes } } }).style;
}

const openings = new Map<string, ReturnType<typeof signal<boolean | null>>>();
/** null: the user has not touched it. Kept while the row is off screen. */
export function opening(id: string) {
  let s = openings.get(id);
  if (!s) {
    s = signal<boolean | null>(null);
    openings.set(id, s);
  }
  return s;
}

/** By pane: told before a row in it opens or closes. */
export const folds = new Map<string, (open: boolean) => void>();
/** Opens or closes a row for the user, whose line stays under the pointer. */
export const fold = (pane: string, row: ReturnType<typeof opening>, open: boolean) =>
  batch(() => {
    folds.get(pane)?.(open);
    row.set(open);
  });

export function Mark(props: { icon?: IconName; strong?: boolean; chevron: boolean; open: boolean }) {
  const turn = createMotion({ initial: { rotate: props.open ? 90 : 0 } });
  effect(() => {
    turn.play({ keyframes: { rotate: [props.open ? 90 : 0] }, spring: SPRING_PHYSICS });
  });
  const chevron = () => !props.icon || props.chevron;
  return (
    <View style={{ width: CHAT.row.mark, height: CHAT.row.mark }}>
      <If when={props.icon}>
        {(icon) => (
          <View style={{ position: "absolute", opacity: chevron() ? 0 : 1, ...PACE.fades }}>
            <Icon name={icon()} size={CHAT.row.mark} color={props.strong ? INK.strong : INK.faint} />
          </View>
        )}
      </If>
      <View style={{ position: "absolute", left: z(1), top: z(1), opacity: chevron() ? 1 : 0, transform: [{ rotate: turn.rotate }], ...PACE.fades }}>
        <Icon name="chevron" size={CHAT.row.mark - z(2)} color={INK.quiet} />
      </View>
    </View>
  );
}

export function Row(props: {
  name: string;
  face: (hot: () => boolean, open: () => boolean) => JSX.Element;
  time?: string;
  bad?: boolean;
  opens: boolean;
  open: boolean;
  onToggle: () => void;
  content: JSX.Element;
}) {
  const hovered = signal(false);
  const hot = () => props.opens && hovered();
  // Created when first opened, as a long chat has thousands of steps.
  const made = computed((was: boolean | undefined) => !!was || (props.open && props.opens));
  return (
    <Collapsible
      open={props.open && props.opens}
      reveal
      revealSpring={SPRING_PHYSICS}
      style={{ marginHorizontal: -CHAT.row.reach }}
      content={<View style={{ paddingHorizontal: CHAT.row.reach }}><If when={made()}>{props.content}</If></View>}
    >
      <View
        onPress={() => props.opens && props.onToggle()}
        onMouseEnter={() => hovered.set(true)}
        onMouseLeave={() => hovered.set(false)}
        role={props.opens ? "button" : undefined}
        accessibilityLabel={props.name}
        style={{
          height: CHAT.row.height,
          paddingHorizontal: CHAT.row.reach,
          gap: z(10),
          borderRadius: z(RADIUS.row),
          borderCurve: "continuous",
        }}
        hoverStyle={props.opens ? QUIET.hover : {}}
        activeStyle={props.opens ? QUIET.held : {}}
        class="flex-row items-center"
      >
        <View style={{ flex: 1, minWidth: 0, height: CHAT.row.height }} class="flex-row items-center">
          {props.face(hot, () => props.open && props.opens)}
        </View>
        <Text style={{ fontVariant: ["tabular-nums"], fontSize: CHAT.figure, color: props.bad ? INK.bad : INK.faint }}>
          {props.time ?? ""}
        </Text>
      </View>
    </Collapsible>
  );
}

/** A highlight moves over the text by sliding a window over a darker copy of it. */
export function Glint(props: { text: string; size?: number; medium?: boolean }) {
  const width = signal(0);
  const window = createMotion();
  const text = createMotion();
  effect(() => {
    const w = width();
    if (!w) return;
    const band = CHAT.band;
    const timing = { duration: PACE.glint, iterations: "infinite" as const, easing: "linear" as const };
    window.play({ keyframes: { translateX: [-band, w + band, w + band] }, ...timing });
    text.play({ keyframes: { translateX: [band, -w - band, -w - band] }, ...timing });
  });
  const face = () => ({ numberOfLines: 1, fontSize: props.size ?? CHAT.small, fontWeight: props.medium ? ("500" as const) : ("400" as const) });
  return (
    <View onLayout={(e) => width.set(e.bounds.size.width)} style={{ flexShrink: 1, minWidth: 0 }}>
      <Text style={{ ...face(), color: INK.quiet }}>{props.text}</Text>
      <View
        style={{
          position: "absolute",
          top: 0,
          bottom: 0,
          left: 0,
          width: CHAT.band,
          overflow: "hidden",
          maskImage: "linear-gradient(to right, transparent, black 50%, transparent)",
          transform: window.transform,
          pointerEvents: "none",
        }}
      >
        <Text style={{ ...face(), color: INK.text, position: "absolute", left: 0, top: 0, width: width() + 2, transform: text.transform }}>{props.text}</Text>
      </View>
    </View>
  );
}

export function IconButton(props: { icon: IconName; label: string; onPress?: () => void; disabled?: boolean }) {
  return (
    <View
      onPress={() => props.onPress?.()}
      disabled={props.disabled}
      role="button"
      accessibilityLabel={props.label}
      tooltip={<Hint label={props.label} />}
      style={{ width: z(24), height: z(24), borderRadius: z(12) }}
      hoverStyle={QUIET.hover}
      activeStyle={QUIET.held}
      disabledStyle={OFF}
      class="items-center justify-center"
    >
      <Icon name={props.icon} size={z(CONTROL.small.icon)} color={INK.quiet} />
    </View>
  );
}

export function CopyButton(props: { text: () => string; label?: string }) {
  const done = signal(false);
  let back: ReturnType<typeof setTimeout> | undefined;
  const sheets = createMotion();
  const check = createMotion({ initial: { opacity: 0, scale: 0.4 } });
  const turn = (on: boolean) => {
    done.set(on);
    sheets.play({ keyframes: { opacity: [on ? 0 : 1], scale: [on ? 0.4 : 1] }, spring: SPRING_PHYSICS });
    check.play({ keyframes: { opacity: [on ? 1 : 0], scale: [on ? 1 : 0.4] }, spring: SPRING_PHYSICS });
  };
  const copy = () => {
    void Clipboard.writeText(props.text());
    turn(true);
    clearTimeout(back);
    back = setTimeout(() => turn(false), PACE.copied);
  };
  return (
    <View
      onPress={copy}
      role="button"
      accessibilityLabel={done() ? "Copied" : (props.label ?? "Copy")}
      tooltip={<Hint label={done() ? "Copied" : "Copy"} />}
      style={{ width: z(24), height: z(24), borderRadius: z(12) }}
      hoverStyle={QUIET.hover}
      activeStyle={QUIET.held}
      class="items-center justify-center"
    >
      <View style={sheets.style}>
        <Icon name="copy" size={z(CONTROL.small.icon)} color={INK.quiet} />
      </View>
      <View style={{ position: "absolute", ...check.style }}>
        <Icon name="check" size={z(14)} color={INK.accent} />
      </View>
    </View>
  );
}

export function duration(ms: number) {
  if (ms < 100) return `${Math.round(ms)}ms`;
  const seconds = ms / 1000;
  if (seconds < 10) return `${seconds.toFixed(1)}s`;
  const s = Math.round(seconds);
  if (s < 60) return `${s}s`;
  if (s < 3600) return `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, "0")}s`;
  return `${Math.floor(s / 3600)}h ${String(Math.floor((s % 3600) / 60)).padStart(2, "0")}m`;
}

export function tokens(n: number) {
  if (n < 1000) return `${n}`;
  if (n < 10_000) return `${(n / 1000).toFixed(1)}k`.replace(".0k", "k");
  if (n < 1_000_000) return `${Math.round(n / 1000)}k`;
  if (n < 1_000_000_000) return `${n < 100_000_000 ? (n / 1_000_000).toFixed(1).replace(".0", "") : Math.round(n / 1_000_000)}M`;
  return `${(n / 1_000_000_000).toFixed(1).replace(".0", "")}B`;
}

export const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
