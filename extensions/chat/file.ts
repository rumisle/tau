// Files in chats (docs/files.md): attachments on their way out, and files from a server, kept by ID (they never
// change).

import { exists, mkdir, readFile, rmdir, stat, unlink, writeFile } from "fs/promises";
import { pngOf } from "./bitmap";
import { Image } from "nsh";
import process from "process";

const dataDir = process.dataDir ?? "";

export interface FileRef {
  name: string;
  photo: boolean;
  type: string;
  bytes?: number;
  width?: number;
  height?: number;
  path?: string;
  /** The original's path, if `path` is a copy. */
  from?: string;
  id?: string;
  media?: { conversation: number; entry: number; index: number };
}

/** The image types models can see. Others are sent as files. */
const PHOTOS: Record<string, string> = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp" };
const extension = (name: string) => /\.(\w+)$/.exec(name)?.[1].toLowerCase() ?? "";
/** NSH's limit on reading and writing a file. */
export const MOST = 64 * 1024 * 1024;
/** What was sent or shown is kept on this computer up to this size. */
const KEEPS = 8 * 1024 * 1024;

const baseOf = (path: string) => path.split("/").pop() ?? path;
export const pathOf = (uri: string) => (uri.startsWith("file:") ? decodeURIComponent(new URL(uri).pathname) : uri);
const safe = (name: string) => name.replace(/[/\0]/g, "_") || "file";

const outbox = () => `${dataDir}/outbox`;
async function copyOf(name: string, data: Uint8Array): Promise<string> {
  const dir = `${outbox()}/${crypto.randomUUID()}`;
  await mkdir(dir, { recursive: true });
  const path = `${dir}/${safe(name)}`;
  await writeFile(path, data);
  return path;
}

/** Copies the file, because a file the user picked is readable only until the app quits, cannot be shown, and may be
 * deleted before it is sent. Returns undefined for a folder or a file over the limit. */
export async function attach(uri: string): Promise<FileRef | undefined> {
  const from = pathOf(uri);
  const info = await stat(from).catch(() => undefined);
  if (!info?.isFile() || info.size > MOST) return undefined;
  const name = baseOf(from);
  const path = await readFile(from).then((data) => copyOf(name, data)).catch(() => from);
  return { ...(await described(name, path, info.size)), from };
}
async function described(name: string, path: string, bytes: number): Promise<FileRef> {
  const type = PHOTOS[extension(name)] ?? "application/octet-stream";
  const photo = extension(name) in PHOTOS;
  const size = photo ? await shown(path, type).then((url) => Image.getSize(url)).catch(() => undefined) : undefined;
  return { name, path, bytes, type, photo, width: size?.width, height: size?.height };
}

const urls = new Map<string, Promise<string>>();
export function shown(path: string, type: string): Promise<string> {
  if (path.startsWith(`${dataDir}/`)) return Promise.resolve(path);
  let url = urls.get(path);
  if (!url) {
    url = readFile(path).then((data) => URL.createObjectURL(new Blob([data], { type })));
    url.catch(() => urls.delete(path));
    urls.set(path, url);
  }
  return url;
}

export async function keepPasted(file: { name: string; mime: string; data: Uint8Array }): Promise<FileRef | undefined> {
  const png = await pngOf(file.data).catch(() => undefined);
  const data = png ?? file.data;
  if (data.length > MOST) return undefined;
  const kind = png ? "png" : (Object.entries(PHOTOS).find(([, type]) => type === file.mime)?.[0] ?? "");
  const name = !file.name || /^image\.\w+$/i.test(file.name) ? `Pasted Image.${kind || "png"}` : file.name;
  return described(name, await copyOf(name, data), data.length);
}

const held = new Set<string>();
export const hold = (path: string | undefined) => path && held.add(path);
export const release = (path: string | undefined) => path && held.delete(path);

export async function forget(path: string) {
  if (held.has(path)) return;
  void urls.get(path)?.then((url) => URL.revokeObjectURL(url), () => {});
  urls.delete(path);
  if (!path.startsWith(`${outbox()}/`)) return;
  await unlink(path).catch(() => {});
  await rmdir(path.slice(0, path.lastIndexOf("/"))).catch(() => {});
}

export const isThere = (path: string) => stat(path).then((s) => s.isFile(), () => false);
export const readBytes = (path: string) => readFile(path);

const keyOf = (f: FileRef) => f.id ?? (f.media ? `m${f.media.conversation}.${f.media.entry}.${f.media.index}` : undefined);
const fetching = new Map<string, Promise<string>>();
/** Returns a path, or a temporary URL for a file too large to keep. */
export function local(f: FileRef, server: string, load: () => Promise<Blob>): Promise<string> {
  if (f.path) return Promise.resolve(f.path);
  const key = `${safe(server)}/${keyOf(f)}`;
  let p = fetching.get(key);
  if (!p) {
    p = (async () => {
      const dir = `${dataDir}/files/${key}`;
      const path = `${dir}/${safe(f.name)}`;
      if (await exists(path)) return path;
      const blob = await load();
      if (blob.size > KEEPS) return URL.createObjectURL(blob);
      await mkdir(dir, { recursive: true });
      await writeFile(path, new Uint8Array(await blob.arrayBuffer()));
      return path;
    })();
    p.catch(() => fetching.delete(key));
    fetching.set(key, p);
  }
  return p;
}

export async function sent(server: string, id: string, name: string, bytes: Uint8Array) {
  if (bytes.length > KEEPS) return;
  const dir = `${dataDir}/files/${safe(server)}/${id}`;
  await mkdir(dir, { recursive: true }).catch(() => {});
  await writeFile(`${dir}/${safe(name)}`, bytes).catch(() => {});
}

export function sizeOf(bytes: number | undefined) {
  if (bytes === undefined) return "";
  if (bytes < 1000) return `${bytes} bytes`;
  if (bytes < 1_000_000) return `${Math.round(bytes / 1000)} KB`;
  return `${(bytes / 1_000_000).toFixed(1)} MB`;
}
