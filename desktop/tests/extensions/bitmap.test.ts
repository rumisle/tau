import { expect, test } from "nsh/test";
import { inflateSync } from "zlib";
import { pngOf } from "../../../extensions/chat/bitmap";

/** Rows from the bottom up, blue first, as Windows keeps them. */
function bitmap(width: number, height: number, of: (x: number, y: number) => number[], bits = 32) {
  const line = Math.ceil((width * bits) / 32) * 4;
  const data = new Uint8Array(54 + line * height);
  const v = new DataView(data.buffer);
  data.set([0x42, 0x4d]);
  v.setUint32(10, 54, true), v.setUint32(14, 40, true), v.setInt32(18, width, true), v.setInt32(22, height, true), v.setUint16(28, bits, true);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const [r, g, b, a] = of(x, y);
    data.set(bits === 32 ? [b, g, r, a] : [b, g, r], 54 + line * (height - 1 - y) + (x * bits) / 8);
  }
  return data;
}
function read(png: Uint8Array) {
  const v = new DataView(png.buffer);
  const [width, height, each] = [v.getUint32(16), v.getUint32(20), png[25] === 6 ? 4 : 3];
  const rows = new Uint8Array(inflateSync(png.subarray(41, 41 + v.getUint32(33))));
  const out: number[][] = [];
  const above = new Uint8Array(width * each);
  for (let y = 0; y < height; y++) for (let i = 0; i < width * each; i++) {
    above[i] += rows[y * (width * each + 1) + 1 + i];
    if (i % each === each - 1) out.push([...above.slice(i + 1 - each, i + 1)]);
  }
  return { width, height, out };
}

test("a bitmap becomes a PNG with the same pixels, solid or not", async () => {
  const dots = [[255, 0, 0, 0], [0, 255, 0, 0], [0, 0, 255, 0], [9, 8, 7, 0], [1, 2, 3, 0], [250, 251, 252, 0]];
  const solid = read((await pngOf(bitmap(3, 2, (x, y) => dots[y * 3 + x])))!);
  expect(solid).toEqual({ width: 3, height: 2, out: dots.map((d) => d.slice(0, 3)) });
  expect(read((await pngOf(bitmap(3, 2, (x, y) => dots[y * 3 + x], 24)))!).out).toEqual(dots.map((d) => d.slice(0, 3)));
  const glass = dots.map((d, i) => [...d.slice(0, 3), i * 50]);
  expect(read((await pngOf(bitmap(3, 2, (x, y) => glass[y * 3 + x])))!).out).toEqual(glass);
});

test("what is no bitmap stays as it is", async () => {
  expect(await pngOf(new Uint8Array([137, 80, 78, 71]))).toBe(undefined);
  expect(await pngOf(new Uint8Array(100).fill(66))).toBe(undefined);
});
