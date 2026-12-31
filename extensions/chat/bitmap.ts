// A picture copied on Windows comes as a bitmap, whatever it is called. No model reads that, and it is ten times as large as
// a PNG.

import { deflate } from "zlib";

/** The PNG of a bitmap. Undefined for anything else, and for the kinds of bitmap that nobody copies. */
export async function pngOf(data: Uint8Array): Promise<Uint8Array | undefined> {
  if (data.length < 54 || data[0] !== 0x42 || data[1] !== 0x4d) return;
  const v = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const [start, header, width, tall, bits, packing] = [v.getUint32(10, true), v.getUint32(14, true), v.getInt32(18, true), v.getInt32(22, true), v.getUint16(28, true), v.getUint32(30, true)];
  const height = Math.abs(tall);
  const size = bits / 8;
  if (header < 40 || width <= 0 || !height || !(bits === 24 || bits === 32) || !(packing === 0 || packing === 3)) return;
  const line = Math.ceil((width * size) / 4) * 4;
  if (start + line * height > data.length) return;
  // Blue, green, red, unless it says otherwise.
  if (packing === 3 && v.getUint32(54, true) !== 0xff0000) return;
  let clear = false;
  if (bits === 32) for (let i = start + 3; i < start + line * height && !clear; i += 4) clear = data[i] !== 0;
  let solid = true;
  if (clear) for (let i = start + 3; i < start + line * height && solid; i += 4) solid = data[i] === 255;
  const each = clear && !solid ? 4 : 3;
  // Each row is written as its difference to the one above it, which packs well.
  const rows = new Uint8Array(height * (1 + width * each));
  const above = new Uint8Array(width * each);
  let to = 0;
  for (let y = 0; y < height; y++) {
    let from = start + line * (tall > 0 ? height - 1 - y : y);
    rows[to++] = 2;
    for (let x = 0, i = 0; x < width; x++, from += size)
      for (let c = 0; c < each; c++, i++) {
        const now = data[from + (c === 3 ? 3 : 2 - c)];
        rows[to++] = now - above[i];
        above[i] = now;
      }
  }
  const packed = await new Promise<Uint8Array>((done, failed) => deflate(rows, (e, out) => (e ? failed(e) : done(out))));
  const head = new Uint8Array(13);
  const h = new DataView(head.buffer);
  h.setUint32(0, width);
  h.setUint32(4, height);
  head.set([8, each === 4 ? 6 : 2, 0, 0, 0], 8);
  const parts = [new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", head), chunk("IDAT", packed), chunk("IEND", new Uint8Array(0))];
  const png = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  parts.reduce((at, p) => (png.set(p, at), at + p.length), 0);
  return png;
}

const TABLE = Uint32Array.from({ length: 256 }, (_, n) => {
  for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1;
  return n;
});
function crc32(data: Uint8Array) {
  let c = 0xffffffff;
  for (const b of data) c = TABLE[(c ^ b) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(name: string, data: Uint8Array) {
  const all = new Uint8Array(data.length + 12);
  const v = new DataView(all.buffer);
  v.setUint32(0, data.length);
  for (let i = 0; i < 4; i++) all[4 + i] = name.charCodeAt(i);
  all.set(data, 8);
  v.setUint32(8 + data.length, crc32(all.subarray(4, 8 + data.length)));
  return all;
}
