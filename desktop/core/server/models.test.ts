import { effect, signal, untracked } from "nsh";
import { expect, test } from "nsh/test";
import { asModel, chosen, runsOn, search, startsOn, unknown } from "./models";

const MODELS = ["one", "two", "three"].map((id) => asModel({ provider: "x", id, name: id }));

test("a new chat follows what the server starts chats on, until one is chosen for it", () => {
  startsOn("a", MODELS[0], "high");
  startsOn("a", MODELS[1], "high");
  expect(chosen("a").model).toBe(MODELS[1]);
  runsOn("a", MODELS[2], "low");
  startsOn("a", MODELS[0], "high");
  expect(chosen("a").model).toBe(MODELS[2]);
});

test("the same within effects, and for a view seen before", async () => {
  const start = signal(MODELS[0]);
  const stop = effect(() => {
    const model = start();
    untracked(() => startsOn("b", model, "high"));
  });
  await Promise.resolve();
  start.set(MODELS[1]);
  await Promise.resolve();
  expect(chosen("b").model).toBe(MODELS[1]);
  void stop;
});

test("a search is for names first, and for a provider where no name has it", () => {
  const all = [["anthropic", "Claude Opus 5"], ["anthropic", "Claude Haiku 5"], ["openai", "GPT 5"]].map(([provider, name]) => asModel({ provider, id: name, name }));
  const names = (q: string) => search(all, q).map((m) => m.name);
  expect(names("op")).toEqual(["Claude Opus 5"]);
  expect(names("anthropic")).toEqual(["Claude Opus 5", "Claude Haiku 5"]);
  expect(names("openai gpt")).toEqual(["GPT 5"]);
  expect(names("")).toHaveLength(3);
});

test("a model no longer there is called by its ID, a Claude's as its name", () => {
  const name = (modelId: string) => unknown({ provider: "x", modelId }).name;
  expect(name("claude-haiku-4-5-20251001")).toBe("Claude Haiku 4.5");
  expect(name("claude-opus-5")).toBe("Claude Opus 5");
  expect(name("gpt-5-mini")).toBe("gpt-5-mini");
});
