// Copying, saving and opening the files in a chat.

import { writeFile } from "fs/promises";
import { Clipboard } from "nsh";
import { FileDialog, Menu, openPath, revealPath } from "nsh/desktop";
import { linkOf } from "./chat";
import { type FileRef, readBytes, WRITES } from "./files";
import { failed, say } from "./notice";
import { SHOW_FILE } from "./system";

/** Its path here, downloaded first if needed, or a temporary URL if it is too large to keep. */
const place = async (f: FileRef, view: string) => f.path ?? (await linkOf(view)!.file(f));
async function bytes(f: FileRef, view: string): Promise<Uint8Array> {
  const at = await place(f, view);
  return at.startsWith("/") ? readBytes(at) : new Uint8Array(await (await fetch(at)).arrayBuffer());
}

export function base64(data: Uint8Array) {
  let text = "";
  for (let i = 0; i < data.length; i += 0x8000) text += String.fromCharCode(...data.subarray(i, i + 0x8000));
  return btoa(text);
}

export const copyPhoto = (f: FileRef, view: string) =>
  void bytes(f, view)
    .then((data) => Clipboard.writeImage(`data:${f.type};base64,${base64(data)}`))
    .then(() => say("Copied", 1200), failed("Couldn't copy the photo"));

export const saveAs = (f: FileRef, view: string) =>
  void (async () => {
    if ((f.bytes ?? 0) > WRITES) throw new Error("it is over 8 MB");
    const to = await FileDialog.saveFile({ fileName: f.name });
    if (to) await writeFile(to, await bytes(f, view));
  })().catch(failed(`Couldn't save ${f.name}`));

export const open = (f: FileRef, view: string) => void place(f, view).then(openPath).catch(failed(`Couldn't open ${f.name}`));

export const fileMenu = (f: FileRef, view: string, at: { x: number; y: number }) =>
  void Menu.popup(
    [
      ...(f.photo ? [{ label: "Copy Photo", onSelect: () => copyPhoto(f, view) }] : []),
      { label: "Save As…", onSelect: () => saveAs(f, view) },
      { type: "separator" as const },
      { label: "Open", onSelect: () => open(f, view) },
      { label: SHOW_FILE, onSelect: () => void place(f, view).then(revealPath).catch(failed(`Couldn't show ${f.name}`)) },
    ],
    at,
  );
