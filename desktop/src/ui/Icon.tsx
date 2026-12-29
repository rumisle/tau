import { Image, View } from "nsh";
import { MAC } from "../system";
import { type IconName, ICONS } from "./icons";
export type { IconName } from "./icons";

/** Icons have lines of the same weight at every size, up to the largest used in the window. Beyond that they scale. */
const LINE = 1;
const LARGEST = 18;
export const lineOf = (size: number) => LINE * Math.max(1, size / LARGEST);
/** White on the accent looks thinner. */
const HEAVIER: Partial<Record<IconName, number>> = { send: 1.6 };

const drawn = new Map<string, string>();
function picture(name: IconName, size: number) {
  const width = ((lineOf(size) * (HEAVIER[name] ?? 1) * 24) / size).toFixed(2);
  const key = `${name} ${width}`;
  let uri = drawn.get(key);
  if (!uri) {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="black" stroke-width="${width}" stroke-linecap="round" stroke-linejoin="round">${ICONS[name]}</svg>`;
    drawn.set(key, (uri = `data:image/svg+xml;base64,${btoa(svg)}`));
  }
  return uri;
}

export function Icon(props: { name: IconName; size: number; color: string; drop?: number }) {
  return (
    <Image
      src={picture(props.name, props.size)}
      style={{ width: props.size, height: props.size, tintColor: props.color, transform: props.drop ? [{ translateY: props.drop }] : undefined }}
    />
  );
}

/** The palette's icon: a Mac keyboard has the other one on it. */
export const PALETTE: IconName = MAC ? "command" : "search";

export const iconOf = (kind: string | undefined): IconName => (kind === "new" ? "newTab" : kind === "channel" ? "hash" : "chatTab");

/** A tab's icon, with the edges of up to two cards behind it if the tab has several panes. `drop` aligns it with the
 * text beside it. */
export function TabIcon(props: { icon: IconName; panes: number; size: number; color: string; drop: number; toward: "up" | "right" }) {
  const unit = props.size / 24;
  const stroke = lineOf(props.size);
  const step = 2.6 * unit;
  const behind = () => Math.min(2, props.panes - 1);
  const foot = () => 4 * unit;
  const card = (k: number) => {
    const inset = 3 * unit + 2 * unit * k;
    const radius = 2 * unit;
    const edge = 3 * unit - step * k - stroke / 2;
    const look = { position: "absolute" as const, borderColor: props.color, opacity: 1.3 - 0.3 * k };
    return props.toward === "up" ? (
      <View
        style={{
          ...look,
          left: inset,
          right: inset,
          top: edge,
          height: step + stroke / 2,
          borderTopWidth: stroke,
          borderLeftWidth: stroke,
          borderRightWidth: stroke,
          borderTopLeftRadius: radius,
          borderTopRightRadius: radius,
        }}
      />
    ) : (
      <View
        style={{
          ...look,
          top: inset,
          bottom: inset + foot(),
          right: edge,
          width: step + stroke / 2,
          borderRightWidth: stroke,
          borderTopWidth: stroke,
          borderBottomWidth: stroke,
          borderTopRightRadius: radius,
          borderBottomRightRadius: radius,
        }}
      />
    );
  };
  const lower = () => props.drop + (props.toward === "up" ? (step * behind()) / 2 : 0);
  return (
    <View style={{ width: props.size, height: props.size, transform: [{ translateY: lower() }] }}>
      <If when={behind() >= 2}>{card(2)}</If>
      <If when={behind() >= 1}>{card(1)}</If>
      <Icon name={props.icon} size={props.size} color={props.color} />
    </View>
  );
}
