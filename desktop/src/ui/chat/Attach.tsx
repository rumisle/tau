// Attachments of a message being written.

import { createMotion, Image, signal, Text, untracked, View, type JSX } from "nsh";
import { FileDialog } from "nsh/desktop";
import { linkOf } from "../../chat";
import { attach, type FileRef, keepPasted, sizeOf } from "../../files";
import { CHAT, CONTROL, INK, LANDING, RADIUS, SPACE, TONE, within } from "../../look";
import { z } from "../../zoom";
import { SPRING_PHYSICS } from "../../motion";
import * as S from "../../state";
import { fileMenu } from "../../taking";
import { Icon } from "../Icon";
import { writing } from "./Field";
import { useLocal } from "./Files";
import { view as show } from "./Viewer";

type Pasted = Parameters<typeof keepPasted>[0];

const refused = signal<{ view: string; text: string } | null>(null);

async function add(view: string, all: Promise<FileRef | undefined>[]) {
  const draft = writing(view);
  const files = await Promise.all(all);
  draft.addFiles(files.filter((f) => f !== undefined));
  const lost = files.filter((f) => !f).length;
  if (lost) {
    const said = { view, text: `${lost === 1 ? "One" : lost} could not be attached: a folder, or over 64 MB` };
    refused.set(said);
    setTimeout(() => refused() === said && refused.set(null), 4000);
  }
}
export const attachPaths = (view: string, uris: string[]) => add(view, uris.map(attach));
export const attachPasted = (view: string, files: Pasted[], uris: string[]) => add(view, uris.length ? uris.map(attach) : files.map(keepPasted));
export const attachText = (view: string, text: string) => add(view, [keepPasted({ name: "Pasted Text.txt", mime: "text/plain", data: new TextEncoder().encode(text) })]);
export async function pick(view: string) {
  await attachPaths(view, await FileDialog.openFiles({ buttonLabel: "Attach" }));
}

export function DropFiles(props: { view: string; children: JSX.Element }) {
  const over = signal(false);
  const takes = () => !!linkOf(props.view);
  return (
    <View
      class="flex-1"
      onFileDragEnter={(e) => over.set(takes() && e.uris.length > 0)}
      onFileDragLeave={() => over.set(false)}
      onFileDrop={(e) => {
        over.set(false);
        if (takes()) void attachPaths(props.view, e.uris);
      }}
    >
      {props.children}
      <If when={over()}>
        <View style={{ position: "absolute", left: 6, right: 6, top: 0, bottom: 6, borderRadius: within(RADIUS.pane, 6), borderCurve: "continuous", ...LANDING.look, pointerEvents: "none" }} class="items-center justify-center">
          <View style={{ height: CONTROL.large.height, paddingLeft: SPACE.text, paddingRight: SPACE.text + 2, gap: SPACE.near, borderRadius: CONTROL.large.height / 2, backgroundColor: INK.accent }} class="flex-row items-center">
            <Icon name="clip" size={CONTROL.large.icon} color={INK.on} />
            <Text style={{ fontSize: 13, fontWeight: "500", color: INK.on }}>Drop to attach</Text>
          </View>
        </View>
      </If>
    </View>
  );
}

const TILE = 52;
export function Attached(props: { view: string; files: FileRef[]; onRemove: (f: FileRef) => void }) {
  return (
    <>
      <If when={props.files.length}>
        <View style={{ paddingHorizontal: CHAT.composer.text, paddingTop: CHAT.composer.text, gap: z(8), flexWrap: "wrap" }} class="flex-row">
          <Each of={props.files} key={(f) => f.path ?? f.id ?? f.name}>
            {(f) => <Tile file={f()} view={props.view} all={props.files} onRemove={() => props.onRemove(f())} />}
          </Each>
        </View>
      </If>
      <If when={refused()?.view === props.view ? refused() : null}>
        {(r) => <Text style={{ paddingHorizontal: CHAT.composer.text, paddingTop: z(8), fontSize: CHAT.tiny, color: INK.bad }}>{r().text}</Text>}
      </If>
    </>
  );
}

function Tile(props: { file: FileRef; view: string; all: FileRef[]; onRemove: () => void }) {
  const w = S.here();
  const f = () => props.file;
  const hovered = signal(false);
  // When a message is edited, its old files are on the server.
  const kept = useLocal(f, untracked(() => props.view));
  const local = () => kept().url;
  const come = createMotion({ enter: { spring: SPRING_PHYSICS, keyframes: { opacity: [0, 1], scale: [0.9, 1] } } });
  return (
    <View onMouseEnter={() => hovered.set(true)} onMouseLeave={() => hovered.set(false)} style={{ height: z(TILE), ...come.style }}>
      <If
        when={f().photo ? local() : undefined}
        else={
          <View style={{ height: z(TILE), maxWidth: z(210), paddingLeft: CHAT.card.icon, paddingRight: CHAT.card.text, gap: z(8), borderRadius: CHAT.card.radius, borderCurve: "continuous", backgroundColor: TONE.user }} class="flex-row items-center">
            <Icon name="file" size={z(18)} color={INK.soft} />
            <View style={{ flexShrink: 1, minWidth: 0 }}>
              <Text style={{ numberOfLines: 1, fontSize: CHAT.small, fontWeight: "500", color: INK.text }}>{f().name}</Text>
              <Text style={{ fontSize: CHAT.tiny, color: INK.quiet }}>{sizeOf(f().bytes)}</Text>
            </View>
          </View>
        }
      >
        {(path) => (
          <View
            onPress={() => {
              const photos = props.all.filter((x) => x.photo);
              show(w, props.view, photos, photos.indexOf(f()));
            }}
            onContextMenu={(e) => fileMenu(f(), props.view, e.pagePosition)}
            role="button"
            accessibilityLabel={f().name}
          >
            <Image src={path()} style={{ width: z(TILE), height: z(TILE), borderRadius: CHAT.card.radius, objectFit: "cover", backgroundColor: TONE.well }} />
          </View>
        )}
      </If>
      <View
        onPress={props.onRemove}
        hitSlop={4}
        role="button"
        accessibilityLabel={`Remove ${f().name}`}
        style={{ position: "absolute", right: z(-6), top: z(-6), width: z(18), height: z(18), borderRadius: z(9), backgroundColor: INK.strong, borderWidth: 1.5, borderColor: INK.raised, opacity: hovered() ? 1 : 0, transitionProperty: "opacity", transitionDuration: 120 }}
        class="items-center justify-center"
      >
        <Icon name="x" size={z(10)} color={INK.raised} />
      </View>
    </View>
  );
}
