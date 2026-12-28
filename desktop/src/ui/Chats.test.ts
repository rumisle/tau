import { expect, test } from "nsh/test";
import { isNamed } from "./Chats";

test("a chat is found by its name whatever its spaces and signs, and by its words in any order", () => {
  expect(isNamed("周报｜第 52 周", "周报第52周")).toBe(true);
  expect(isNamed("更新说明 Release 2.4：离线草稿", "2.4离线")).toBe(true);
  expect(isNamed("这么慢 日志在 build log 里", "慢，日志")).toBe(true);
  expect(isNamed("这么慢 日志在 build log 里", "build.log")).toBe(true);
  expect(isNamed("Release Notes", "notes rel")).toBe(true);
  expect(isNamed("Release Notes", "noted")).toBe(false);
  expect(isNamed("Release Notes", "…")).toBe(false);
});
