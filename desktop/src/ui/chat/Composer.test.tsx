import { expect, open, test } from "nsh/test";

async function sentTo(server: string) {
  const app = await open("./Composer.fixture.tsx", { width: 900, height: 600, platform: "macos" as const, clock: {} });
  await app.press(`text:\u200bMessage tau:${server}:5`);
  for (const key of ["h", "e", "l", "l", "o", "enter"]) await app.keyboard.press(key);
  await app.wait(300);
  return { said: app.texts("id:said").join(""), stays: app.texts(`id:tau:${server}:5`).includes("hello") };
}

test("what is sent in a chat whose server was removed stays in its field, and why is said", async () => {
  expect(await sentTo("gone")).toEqual({ said: "This chat's server was removed", stays: true });
});

test("what is sent on a server that is away waits for it, and nothing is said", async () => {
  expect(await sentTo("here")).toEqual({ said: "", stays: false });
});
