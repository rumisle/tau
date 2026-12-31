import { expect, test } from "nsh/test";
import { base64 } from "../../../extensions/chat/taking";

test("a file's bytes come back from base64, also when they are many", () => {
  const data = Uint8Array.from({ length: 100_001 }, (_, i) => (i * 31) % 256);
  expect(Uint8Array.from(atob(base64(data)), (c) => c.charCodeAt(0))).toEqual(data);
});
