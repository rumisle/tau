import { expect, test } from "nsh/test";
import { readAddress, shortName } from "./address";

test("a name is a server on tau's port nearby, and HTTPS elsewhere", () => {
  expect(readAddress("studio")).toEqual({ origins: ["http://studio:7878", "https://studio"] });
  expect(readAddress(" Studio.tail1.ts.net ")).toEqual({ origins: ["http://studio.tail1.ts.net:7878", "https://studio.tail1.ts.net"] });
  expect(readAddress("192.168.1.4:9000")).toEqual({ origins: ["http://192.168.1.4:9000", "https://192.168.1.4:9000"] });
  expect(readAddress("tau.example.com")).toEqual({ origins: ["https://tau.example.com", "https://tau.example.com:7878"] });
  expect(readAddress("tau.example.com:7878")).toEqual({ origins: ["https://tau.example.com:7878"] });
  expect(readAddress("http://tau.example.com:7878/")).toEqual({ origins: ["http://tau.example.com:7878"] });
});

test("setup's link has the token; all it printed, the links that work from elsewhere first", () => {
  expect(readAddress("https://studio.tail1.ts.net/#token=a%2Bb")).toEqual({ origins: ["https://studio.tail1.ts.net"], token: "a+b" });
  const printed = `tau 1 runs as the tau-server service.
In a browser, on this machine: http://localhost:7878/#token=abc
From elsewhere, once \`tailscale serve --bg 7878\` gives it HTTPS: https://studio.tail1.ts.net/#token=abc`;
  expect(readAddress(printed)).toEqual({ origins: ["https://studio.tail1.ts.net", "http://localhost:7878"], token: "abc" });
});

test("a page of a server's, copied, is that server", () => {
  expect(readAddress("http://studio:7878/some/page?x=1")).toEqual({ origins: ["http://studio:7878"] });
});

test("what is no address is none", () => {
  for (const s of ["", "two words", "ftp://studio", "studio/path"]) expect(readAddress(s)).toBe(undefined);
});

test("a computer is called by its name alone", () => {
  expect(shortName("studio.local")).toBe("studio");
  expect(shortName("studio")).toBe("studio");
  expect(shortName("192.168.1.4")).toBe("192.168.1.4");
});

test("a link copied with what followed it in a sentence is the link", () => {
  for (const after of [".", ")", "，粘贴", "。", ").", "`"]) expect(readAddress(`http://box:7878/#token=ab-c_1${after}`)?.token).toBe("ab-c_1");
});
