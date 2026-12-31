import { expect, test } from "nsh/test";
import "../../tests/fake-server";
import { connect, disconnect, isSafe, server } from "./server";

test("the server's key is known from the first connection on", async () => {
  expect(await connect("http://home:7878", "right")).toEqual({ done: true, words: "" });
  const home = server()!;
  while (!home.client()) await new Promise((r) => setTimeout(r, 5));
  expect((await home.client()!.request("conversation.subscribe", { conversationId: 1 })).entries.length).toBe(8);
  expect(home.key()).toBe("7fa1b2c3");
});

test("code comes only over a way nobody else is on", async () => {
  expect(["https://tau.example.com", "http://localhost:7878", "http://home:7878", "http://home.local", "http://me.tail1.ts.net", "http://192.168.1.4:7878", "http://100.78.1.2"].map(isSafe).every(Boolean)).toBe(true);
  expect(["http://tau.example.com", "http://8.8.8.8:7878", "http://172.40.1.1", "http://100.200.1.1", "http://192.168.example.com"].some(isSafe)).toBe(false);
});

test("an app has one server", async () => {
  const first = server()!;
  await connect("http://second:7878", "right");
  expect(server()!.id).toBe("http://second:7878");
  expect(first.client()).toBe(undefined);
  disconnect();
  expect(server()).toBe(undefined);
});
