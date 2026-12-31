import { createMotion, effect, type JSX, signal, Text, token, untracked, View, type ViewRef } from "nsh";
import { AlertDialog } from "nsh/base";
import { Menu as NativeMenu } from "nsh/desktop";
import { BUTTON, CONTROL, DANGER, edged, ICON, INK, OFF, PRIMARY, QUIET, RADIUS, RAISED, RULE, SPACE, within } from "../../look";
import { SPRING_PHYSICS } from "../../motion";
import { dark } from "../../theme";
import { mix } from "../../themes";
import { Icon, type IconName } from "../Icon";
import { Clear, Input } from "../Input";

export const SET = {
  get side() { return token("side"); },
  get content() { return token("content"); },
  get card() { return token("card"); },
  get field() { return token("well"); },
  get track() { return token("track"); },
  get knob() { return dark() ? "#e6e8ea" : "#ffffff"; },
};
export const SIDE = 215;
const PAD = SPACE.row;

export const Sheet = (props: { children: JSX.Element }) => <View style={{ gap: SPACE.section, paddingHorizontal: SPACE.page, paddingTop: SPACE.row, paddingBottom: SPACE.section }}>{props.children}</View>;

export function Group(props: { title?: string; words?: string; note?: string; children: JSX.Element }) {
  return (
    <View>
      <If when={props.title}>
        <View style={{ paddingHorizontal: PAD, paddingBottom: SPACE.part, gap: SPACE.line }}>
          <Text style={{ fontSize: 13, lineHeight: 17, fontWeight: "600", color: INK.text }}>{props.title}</Text>
          <If when={props.words}>
            <Text style={{ fontSize: 11, lineHeight: 14, color: INK.quiet }}>{props.words}</Text>
          </If>
        </View>
      </If>
      <Card>{props.children}</Card>
      <If when={props.note}>
        <Text style={{ paddingHorizontal: PAD, paddingTop: SPACE.part, fontSize: 11, lineHeight: 14, color: INK.quiet }}>{props.note}</Text>
      </If>
    </View>
  );
}

export const Card = (props: { children: JSX.Element }) => (
  <View style={{ borderRadius: RADIUS.card, borderCurve: "continuous", overflow: "hidden", backgroundColor: SET.card }}>
    {/* Each row has a line above it. This hides the first. */}
    <View style={{ marginTop: -RULE.width }}>{props.children}</View>
  </View>
);

export const Rule = () => <View style={{ height: RULE.width, marginHorizontal: PAD, backgroundColor: RULE.color }} />;

export function Row(props: {
  label: string;
  strong?: boolean;
  detail?: string;
  bad?: boolean;
  lead?: JSX.Element;
  more?: boolean;
  onPress?: () => void;
  onMenu?: (at: { x: number; y: number }) => void;
  children?: JSX.Element;
}) {
  return (
    <View>
      <Rule />
      <View
        onPress={props.onPress}
        onContextMenu={(e) => props.onMenu?.(e.pagePosition)}
        role={props.onPress ? "button" : undefined}
        accessibilityLabel={props.label}
        style={{ minHeight: 38, paddingHorizontal: PAD, paddingVertical: SPACE.near, gap: SPACE.row }}
        hoverStyle={props.onPress ? QUIET.hover : {}}
        activeStyle={props.onPress ? QUIET.held : {}}
        class="flex-row items-center"
      >
        {props.lead ?? null}
        <View style={{ flexShrink: 1, flexGrow: 1, minWidth: 0, gap: SPACE.line }}>
          <Text style={{ numberOfLines: 1, fontSize: 13, lineHeight: 17, fontWeight: props.strong ? "600" : "400", color: INK.text }}>{props.label}</Text>
          <If when={props.detail}>
            <Text style={{ numberOfLines: 2, fontSize: 11, lineHeight: 14, color: props.bad ? INK.bad : INK.quiet }}>{props.detail}</Text>
          </If>
        </View>
        {props.children ?? null}
        {props.more ? <Icon name="chevron" size={ICON.more} color={INK.faint} /> : null}
      </View>
    </View>
  );
}

export const Value = (props: { children: string }) => <Text style={{ numberOfLines: 1, flexShrink: 0, maxWidth: 300, fontVariant: ["tabular-nums"], fontSize: 13, color: INK.quiet }}>{props.children}</Text>;

const SWITCH = { width: 36, height: 16, knob: 21, inset: 2 };
export function Toggle(props: { on: boolean; label: string; onChange: (on: boolean) => void }) {
  const far = SWITCH.width - SWITCH.knob - 2 * SWITCH.inset;
  const at = createMotion({ initial: { translateX: untracked(() => (props.on ? far : 0)) } });
  effect(() => {
    at.play({ keyframes: { translateX: [props.on ? far : 0] }, spring: SPRING_PHYSICS });
  });
  return (
    <View
      onPress={() => props.onChange(!props.on)}
      hitSlop={8}
      role="switch"
      accessibilityLabel={props.label}
      style={{ width: SWITCH.width, height: SWITCH.height, padding: SWITCH.inset, borderRadius: SWITCH.height / 2, backgroundColor: props.on ? INK.accent : SET.track, transitionProperty: "colors", transitionDuration: 140 }}
    >
      <View style={{ width: SWITCH.knob, height: SWITCH.height - 2 * SWITCH.inset, borderRadius: SWITCH.height / 2 - SWITCH.inset, backgroundColor: props.on ? INK.on : SET.knob, ...at.style }} />
    </View>
  );
}

export function Segments<T extends string>(props: { of: { value: T; label: string; name?: string }[]; value: T; width?: number; testID?: string; onPick: (value: T) => void }) {
  const each = () => props.width ?? 68;
  const index = () => Math.max(0, props.of.findIndex((o) => o.value === props.value));
  const at = createMotion({ initial: { translateX: untracked(() => index() * each()) } });
  effect(() => {
    at.play({ keyframes: { translateX: [index() * each()] }, spring: SPRING_PHYSICS });
  });
  const { height, inset } = SEGMENTS;
  return (
    <View testID={props.testID} style={{ height, padding: inset, borderRadius: height / 2, backgroundColor: BUTTON.rest }} class="flex-row" role="radiogroup">
      <View style={{ position: "absolute", left: inset, top: inset, width: each(), height: height - 2 * inset, borderRadius: within(height / 2, inset), ...RAISED.picked, ...at.style }} />
      <Each of={props.of} key={(o) => o.value}>
        {(o) => (
          <View onPress={() => props.onPick(o().value)} role="radio" accessibilityState={{ checked: props.value === o().value }} accessibilityLabel={o().name ?? o().label} style={{ width: each() }} class="items-center justify-center">
            <Text style={{ fontSize: 12.5, fontWeight: props.value === o().value ? "500" : "400", color: props.value === o().value ? INK.text : INK.soft }}>{o().label}</Text>
          </View>
        )}
      </Each>
    </View>
  );
}
export const SEGMENTS = { height: CONTROL.medium.height, inset: 2 };

export function Choose<T>(props: { of: { value: T; label: string }[]; value: T | undefined; label: string; none?: string; onPick: (value: T) => void }) {
  const box = signal<ViewRef | null>(null);
  const over = signal(false);
  const shown = signal(false);
  const open = async () => {
    const m = await box()?.measure();
    const at = m ? { x: m.pagePosition.x, y: m.pagePosition.y + m.bounds.size.height + 4 } : undefined;
    shown.set(true);
    await NativeMenu.popup(props.of.map((o) => ({ label: o.label, checked: o.value === props.value, onSelect: () => props.onPick(o.value) })), at);
    shown.set(false);
  };
  return (
    <View ref={(r) => box.set(r)} onPress={() => void open()} onMouseEnter={() => over.set(true)} onMouseLeave={() => over.set(false)} role="button" accessibilityLabel={props.label} style={{ height: CONTROL.small.height, maxWidth: 280, gap: SPACE.part }} class="flex-row items-center">
      <Text style={{ numberOfLines: 1, flexShrink: 1, fontSize: 13, color: INK.text }}>{props.of.find((o) => o.value === props.value)?.label ?? props.none ?? ""}</Text>
      <View style={{ width: 20, height: 20, borderRadius: 10, backgroundColor: shown() ? BUTTON.held.backgroundColor : over() ? BUTTON.hover.backgroundColor : BUTTON.rest }} class="items-center justify-center">
        <Icon name="upDown" size={12} color={INK.text} />
      </View>
    </View>
  );
}

export function Press(props: { label: string; strong?: boolean; bad?: boolean; disabled?: boolean; onPress: () => void }) {
  const look = () => (props.strong ? PRIMARY : props.bad ? DANGER : BUTTON);
  return (
    <View
      onPress={props.onPress}
      disabled={props.disabled}
      role="button"
      accessibilityLabel={props.label}
      style={{ height: CONTROL.small.height, paddingHorizontal: SPACE.text - 2, borderRadius: CONTROL.small.height / 2, backgroundColor: look().rest }}
      hoverStyle={look().hover}
      activeStyle={look().held}
      disabledStyle={OFF}
      class="justify-center"
    >
      <Text style={{ numberOfLines: 1, fontSize: 13, color: props.strong ? INK.on : props.bad ? INK.bad : INK.text }}>{props.label}</Text>
    </View>
  );
}

export const Actions = (props: { children: JSX.Element }) => (
  <View style={{ marginTop: SPACE.row - SPACE.section, gap: SPACE.part }} class="flex-row justify-end">
    {props.children}
  </View>
);

export async function sure(title: string, description: string, act: string, onSure: () => void, not = "Cancel") {
  const { action } = await AlertDialog.show({ title, description, actions: [{ label: not, role: "cancel", id: "cancel" }, { label: act, role: "destructive", id: "act" }] });
  if (action === "act") onSure();
}

export async function rename(title: string, now: string, placeholder: string, onName: (name: string) => void) {
  const { action, value } = await AlertDialog.show({
    title,
    input: { defaultValue: now, placeholder, selectTextOnFocus: true },
    actions: [{ label: "Cancel", role: "cancel", id: "cancel" }, { label: "Rename", id: "rename" }],
  });
  if (action === "rename" && value != null) onName(value.trim());
}

export const Focus = (props: { on: boolean; children: JSX.Element }) => (
  <View style={{ padding: SPACE.line, margin: -SPACE.line, borderRadius: RADIUS.box + SPACE.line, borderCurve: "continuous", backgroundColor: props.on ? INK.accent : "transparent" }}>{props.children}</View>
);

export function Words(props: { value: string; masked?: boolean; autoFocus?: boolean; placeholder?: string; label: string; onSet: (value: string) => void }) {
  const typed = signal<string | null>(null);
  const has = signal(false);
  const keep = () => {
    const to = typed();
    typed.set(null);
    has.set(false);
    if (to !== null && to.trim() !== props.value) props.onSet(to.trim());
  };
  return (
    <Focus on={has()}>
    <View style={{ width: 220, height: CONTROL.small.height, paddingHorizontal: SPACE.part, borderRadius: RADIUS.box, borderCurve: "continuous", backgroundColor: INK.raised, ...edged() }} class="flex-row items-center">
      <Input
        value={typed() ?? props.value}
        autoFocus={props.autoFocus}
        placeholder={props.placeholder}
        masked={props.masked}
        accessibilityLabel={props.label}
        autoCorrect={false}
        onFocus={() => has.set(true)}
        onChange={(e) => typed.set(e.value)}
        onSubmit={keep}
        onBlur={keep}
        class="flex-1 text-right"
      />
    </View>
    </Focus>
  );
}

export function Search(props: { value: string; placeholder: string; line?: boolean; onChange: (value: string) => void; onSubmit?: () => void }) {
  return (
    <View
      style={{ height: CONTROL.medium.height, paddingHorizontal: PAD, gap: SPACE.part, borderRadius: CONTROL.medium.height / 2, ...(props.line ? RAISED.low : { backgroundColor: SET.field }) }}
      class="flex-row items-center"
    >
      <Icon name="search" size={ICON.lead} color={INK.quiet} />
      <Input testID="settings-search" value={props.value} placeholder={props.placeholder} accessibilityLabel={props.placeholder} autoCorrect={false} autoCapitalize="none" onChange={(e) => props.onChange(e.value)} onSubmit={props.onSubmit} class="flex-1" />
      <If when={props.value}>
        <Clear onPress={() => props.onChange("")} />
      </If>
    </View>
  );
}

export function Badge(props: { icon: IconName; tint: [string, string]; size?: number; round?: boolean }) {
  const size = () => props.size ?? 20;
  return (
    <View
      style={{ width: size(), height: size(), borderRadius: props.round ? size() / 2 : size() * 0.26, borderCurve: "continuous", backgroundImage: `linear-gradient(to bottom, ${props.tint[0]}, ${props.tint[1]})`, boxShadow: "inset 0 0.5px 0 rgba(255, 255, 255, 0.35), 0 0 0 0.5px rgba(0, 0, 0, 0.1)" }}
      class="items-center justify-center"
    >
      <Icon name={props.icon} size={size() * (props.round ? 0.56 : 0.7)} color={props.tint[1] === `${token("brand")}` ? INK.on : "#ffffff"} />
    </View>
  );
}

export const lively = (): [string, string] => [mix(`${token("brand")}`.slice(0, 7), "#ffffff", 0.32), `${token("brand")}`];

export const Empty = (props: { children: JSX.Element; act?: { label: string; run: () => void } }) => (
  <View style={{ paddingVertical: 80, gap: SPACE.text }} class="items-center">
    <Text style={{ fontSize: 13, color: INK.quiet }}>{props.children}</Text>
    <If when={props.act}>{(act) => <Press label={act().label} onPress={() => act().run()} />}</If>
  </View>
);
