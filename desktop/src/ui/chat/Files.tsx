import { Image, signal, Text, untracked, View, effect } from "nsh";
import { Menu, openPath, revealPath } from "nsh/desktop";
import { linkOf } from "../../chat";
import { type FileRef, shown, sizeOf } from "../../files";
import { BUTTON, CHAT, INK, TONE } from "../../look";
import { z } from "../../zoom";
import * as S from "../../state";
import { Icon } from "../Icon";
import { view as show } from "./Viewer";

const GAP = 3;

/** Lays photos out in rows of about the same height. */
export function album(files: FileRef[], width: number, tall: number): { file: FileRef; w: number; h: number }[][] {
  const ratio = (f: FileRef) => Math.min(3, Math.max(0.4, (f.width ?? 4) / (f.height ?? 3)));
  if (files.length === 1) {
    const f = files[0];
    const h = Math.min(tall * 1.8, width / ratio(f), f.height ?? Infinity);
    return [[{ file: f, w: h * ratio(f), h }]];
  }
  const rows: FileRef[][] = [[]];
  for (const f of files) {
    const row = rows[rows.length - 1];
    if (row.length && row.reduce((n, x) => n + ratio(x), 0) * tall >= width) rows.push([f]);
    else row.push(f);
  }
  return rows.map((row) => {
    const h = Math.min(tall * 1.4, (width - GAP * (row.length - 1)) / row.reduce((n, x) => n + ratio(x), 0));
    return row.map((file) => ({ file, w: h * ratio(file), h }));
  });
}

export function Files(props: { files: FileRef[]; view: string; end?: boolean; width?: number }) {
  const photos = () => props.files.filter((f) => f.photo);
  return (
    <View style={{ gap: z(6), alignItems: props.end ? "flex-end" : "flex-start" }}>
      <If when={photos().length}>
        <View style={{ gap: GAP, borderRadius: CHAT.card.radius, borderCurve: "continuous", overflow: "hidden" }}>
          <Each of={album(photos(), z(props.width ?? 380), z(150))} key={(_, i) => `${i}`}>
            {(row) => (
              <View style={{ gap: GAP, justifyContent: props.end ? "flex-end" : "flex-start" }} class="flex-row">
                <Each of={row()} key={(p, i) => `${i}:${p.file.id ?? p.file.path ?? p.file.name}`}>
                  {(p) => <Photo file={p().file} w={p().w} h={p().h} view={props.view} all={photos()} />}
                </Each>
              </View>
            )}
          </Each>
        </View>
      </If>
      <Each of={props.files.filter((f) => !f.photo)} key={(f, i) => `${i}:${f.name}`}>
        {(f) => <FileRow file={f()} view={props.view} />}
      </Each>
    </View>
  );
}

export function useLocal(file: () => FileRef, view: string) {
  const at = signal<{ path?: string; url?: string; failed?: boolean }>({});
  effect(() => {
    const f = file();
    let gone = false;
    const path = f.path;
    (path ? shown(path, f.type).then((url) => ({ path, url })) : linkOf(view)?.file(f).then((url) => ({ path: url, url })))?.then((is) => !gone && at.set(is), () => !gone && at.set({ failed: true }));
    return () => {
      gone = true;
    };
  });
  return at;
}

function fileMenu(url: string | undefined, at: { x: number; y: number }) {
  const path = url?.startsWith("/") ? url : undefined;
  void Menu.popup(
    [
      { label: "Open", disabled: !path, onSelect: () => path && void openPath(path) },
      { label: "Show in Finder", disabled: !path, onSelect: () => path && void revealPath(path) },
    ],
    at,
  );
}

function Photo(props: { file: FileRef; w: number; h: number; view: string; all: FileRef[] }) {
  const w = S.here();
  const at = useLocal(() => props.file, untracked(() => props.view));
  return (
    <View
      onPress={() => show(w, props.view, props.all, props.all.indexOf(props.file))}
      onContextMenu={(e) => fileMenu(at().path, e.pagePosition)}
      role="button"
      accessibilityLabel={props.file.name}
      style={{ width: props.w, height: props.h, backgroundColor: TONE.well }}
      class="items-center justify-center"
    >
      <If when={at().url} else={<Icon name={at().failed ? "alert" : "photo"} size={z(18)} color={INK.faint} />}>
        {(url) => <Image src={url()} fadeDuration={150} style={{ width: "100%", height: "100%", objectFit: "cover" }} />}
      </If>
    </View>
  );
}

function FileRow(props: { file: FileRef; view: string }) {
  const f = () => props.file;
  const busy = signal(false);
  const failed = signal(false);
  const path = signal<string | undefined>(undefined);
  const open = async () => {
    if (busy()) return;
    busy.set(true);
    failed.set(false);
    try {
      const url = f().path ?? (await linkOf(props.view)!.file(f()));
      path.set(url);
      await openPath(url);
    } catch {
      failed.set(true);
    }
    busy.set(false);
  };
  return (
    <View
      onPress={() => void open()}
      onContextMenu={(e) => fileMenu(f().path ?? path(), e.pagePosition)}
      role="button"
      accessibilityLabel={`Open ${f().name}`}
      style={{ height: z(42), maxWidth: "100%", paddingLeft: CHAT.card.icon, paddingRight: CHAT.card.text, gap: z(8), borderRadius: CHAT.card.radius, borderCurve: "continuous", backgroundColor: BUTTON.rest }}
      hoverStyle={BUTTON.hover}
      activeStyle={BUTTON.held}
      class="flex-row items-center"
    >
      <Icon name="file" size={z(18)} color={INK.soft} />
      <View style={{ flexShrink: 1, minWidth: 0 }}>
        <Text style={{ numberOfLines: 1, fontSize: CHAT.small, fontWeight: "500", color: INK.text }}>{f().name}</Text>
        <Text style={{ numberOfLines: 1, fontSize: CHAT.tiny, color: failed() ? INK.bad : INK.quiet }}>{failed() ? "Couldn't open" : busy() ? "Downloading…" : sizeOf(f().bytes)}</Text>
      </View>
    </View>
  );
}
