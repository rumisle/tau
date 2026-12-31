import { createMotion, effect, Image, keymap, signal, Text, untracked, View, type ViewRef } from "nsh";
import { Hint, SPRING_PHYSICS } from "tau/lines";
import { CONTROL, DARK, STRIP } from "tau/look";
import { Icon, type IconName, MOD_KEY } from "tau/ui";
import type { FileRef } from "./file";
import { copyPhoto, fileMenu, open, saveAs } from "./taking";
import { writing } from "./Field";
import { useLocal } from "./Files";

const MAC = MOD_KEY === "Meta";
export const photo = signal<{ w: string; view: string; files: FileRef[]; at: number } | null>(null);
export const view = (w: string, view: string, files: FileRef[], at: number) => photo.set({ w, view, files, at: Math.max(0, at) });

export function Viewer(props: { w: string }) {
  return <If when={photo()?.w === props.w ? photo() : null}>{(v) => <Large files={v().files} at={v().at} view={v().view} />}</If>;
}

function Large(props: { files: FileRef[]; at: number; view: string }) {
  const file = () => props.files[props.at];
  const local = useLocal(file, props.view);
  const close = () => photo.set(null);
  const step = (d: 1 | -1) => {
    const v = photo();
    const to = props.at + d;
    if (v && to >= 0 && to < props.files.length) photo.set({ ...v, at: to });
  };
  keymap.bind({ escape: close, space: close, enter: close, left: () => step(-1), right: () => step(1), "mod+c": () => copyPhoto(file(), props.view), "mod+s": () => saveAs(file(), props.view) }, { when: "always", overFocused: true });
  // Takes the keyboard, so that typing does not reach the chat behind it.
  const box = signal<ViewRef | null>(null);
  effect(() => {
    const at = box();
    setTimeout(() => at?.focus(), 0);
  });
  effect(() => () => untracked(() => writing(props.view).focus()));
  const come = createMotion({ enter: { duration: 130, easing: "easeOut", keyframes: { opacity: [0, 1] } } });
  const grow = createMotion({ enter: { spring: SPRING_PHYSICS, keyframes: { scale: [0.96, 1] } } });
  return (
    <View ref={(r) => box.set(r)} focusable onPress={close} onContextMenu={(e) => fileMenu(file(), props.view, e.pagePosition)} accessibilityLabel="Photo" style={{ position: "absolute", left: 0, top: 0, right: 0, bottom: 0, zIndex: 20, backgroundColor: DARK.room, ...come.style }}>
      <View style={{ flex: 1, paddingVertical: 56, paddingHorizontal: 72, ...grow.style }}>
        <If when={local().url} else={<View class="flex-1 items-center justify-center"><Text style={{ fontSize: 13, color: DARK.quiet }}>{local().failed ? "Couldn't download" : ""}</Text></View>}>
          {(url) => <Image src={url()} style={{ flex: 1, objectFit: "scale-down" }} />}
        </If>
      </View>
      <View style={{ position: "absolute", left: 0, right: 0, bottom: 20, pointerEvents: "none" }} class="items-center">
        <Text style={{ fontSize: 12.5, color: DARK.quiet }}>{`${file().name}${props.files.length > 1 ? `, ${props.at + 1} of ${props.files.length}` : ""}`}</Text>
      </View>
      <If when={props.at > 0}>
        <Round icon="chevronLeft" label="Previous" style={{ left: 18, top: "50%", marginTop: -17 }} onPress={() => step(-1)} />
      </If>
      <If when={props.at < props.files.length - 1}>
        <Round icon="chevron" label="Next" style={{ right: 18, top: "50%", marginTop: -17 }} onPress={() => step(1)} />
      </If>
      <Round icon="copy" label="Copy Photo" keys={keymap.label("mod+c")} style={{ right: 150, top: STRIP + 14 }} onPress={() => copyPhoto(file(), props.view)} />
      <Round icon="download" label="Save As…" keys={keymap.label("mod+s")} style={{ right: 106, top: STRIP + 14 }} onPress={() => saveAs(file(), props.view)} />
      <Round icon="openIn" label={MAC ? "Open in Preview" : "Open"} style={{ right: 62, top: STRIP + 14 }} onPress={() => open(file(), props.view)} />
      <Round icon="x" label="Close" style={{ right: 18, top: STRIP + 14 }} onPress={close} />
    </View>
  );
}

function Round(props: { icon: IconName; label: string; keys?: string; style: object; onPress: () => void }) {
  return (
    <View
      onPress={props.onPress}
      role="button"
      accessibilityLabel={props.label}
      tooltip={<Hint label={props.label} keys={props.keys} end />}
      style={{ position: "absolute", width: CONTROL.large.height, height: CONTROL.large.height, borderRadius: CONTROL.large.height / 2, backgroundColor: DARK.button.rest, ...props.style }}
      hoverStyle={DARK.button.hover}
      activeStyle={DARK.button.held}
      class="items-center justify-center"
    >
      <Icon name={props.icon} size={CONTROL.large.icon} color={DARK.ink} />
    </View>
  );
}
