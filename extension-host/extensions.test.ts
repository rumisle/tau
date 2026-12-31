// `node --test`: the versions the apps are given, with an app that says what the test has it say.

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { BUILT_IN, tools } from "./where.ts";
import { Extensions, type Offer } from "./extensions.ts";
import { folders } from "./sources.ts";

const at = fs.mkdtempSync(`${os.tmpdir()}/tau-ext-`);
const dir = `${at}/own`;
const host = new Extensions(dir, `${at}/state`);
before(() => host.start());
after(() => fs.rmSync(at, { recursive: true, force: true }));

const write = (id: string, title: string, start = "") => {
  fs.mkdirSync(`${dir}/${id}`, { recursive: true });
  fs.writeFileSync(`${dir}/${id}/extension.json`, JSON.stringify({ title, about: "x" }));
  fs.writeFileSync(`${dir}/${id}/desktop.tsx`, `import { extension } from "tau";\nexport default extension((tau) => { ${start} });\n`);
};
/** An app that runs all but what `bad` names. */
function app(bad: Record<string, string> = {}, off: Record<string, string> = {}, old = false) {
  let last: Offer = host.offer();
  const has = new Map(last.extensions.map((x) => [x.id, x]));
  const took: string[] = [];
  const stop = host.onChange((offer) => {
    last = offer;
    for (const id of has.keys()) if (!offer.extensions.some((x) => x.id === id)) has.delete(id);
    for (const x of offer.extensions) {
      const was = has.get(x.id);
      if (was?.hash === x.hash) continue;
      assert.ok(x.build! > (was?.build ?? 0), "NSH refuses a number that is not higher");
      has.set(x.id, x);
      took.push(x.id);
      assert.ok(host.get(x.id, x.hash).length > 100);
      setTimeout(() => host.report(x.id, x.hash, old ? { state: "refused", why: "It is for 6.0" } : bad[x.id] ? { state: "failed", why: bad[x.id] } : off[x.id] ? { state: "off", why: off[x.id] } : { state: "running" }), 1);
    }
  });
  return { stop, took, last: () => last, hash: (id: string) => last.extensions.find((x) => x.id === id)?.hash };
}
const settled = () => new Promise((r) => setTimeout(r, 200));

test("a change comes to the apps when it is applied, and not again", async () => {
  write("one", "One");
  assert.deepEqual(host.offer().extensions, []);
  const a = app();
  assert.deepEqual(await host.apply(), [{ id: "one", state: "running" }]);
  assert.deepEqual(await host.apply(), []);
  a.stop();
});

test("what does not check or lacks something stays here, with why", async () => {
  write("one", "One", "tau.nothing()");
  const [one] = await host.apply();
  assert.equal(one.state, "failed");
  assert.match(one.why!, /^desktop\.tsx\(2,.*'nothing' does not exist/);
  fs.mkdirSync(`${dir}/Bad_Name`);
  fs.mkdirSync(`${dir}/empty`);
  const said = Object.fromEntries((await host.apply()).map((x) => [x.id, x.why]));
  assert.match(said.Bad_Name!, /small letters/);
  assert.match(said.empty!, /no extension\.json/);
  fs.writeFileSync(`${dir}/one/extension.json`, "{ half");
  assert.match((await host.apply()).find((x) => x.id === "one")!.why!, /not JSON/);
  fs.rmdirSync(`${dir}/Bad_Name`);
  fs.rmdirSync(`${dir}/empty`);
  assert.equal(host.offer().extensions.length, 1);
});

test("a version that fails in the app is taken back for the one before, and one more", async () => {
  write("one", "One, first");
  const a = app();
  await host.apply();
  const first = a.hash("one");
  write("one", "One, second");
  await host.apply();
  const second = a.hash("one");
  a.stop();
  write("one", "One, third");
  const b = app({ one: "It broke" });
  assert.deepEqual(await host.apply(), [{ id: "one", state: "failed", why: "It broke" }]);
  await settled();
  assert.deepEqual(b.last().undone, { one: "It broke" });
  assert.equal(b.hash("one"), second);
  assert.match((await host.apply())[0].why!, /has not changed since/);
  // What worked is not taken back for failing once more.
  host.report("one", second!, { state: "failed", why: "It is late" });
  await settled();
  assert.equal(b.hash("one"), second);
  b.stop();
  write("one", "One, first");
  assert.deepEqual(await host.apply(), [{ id: "one", state: "ready" }]);
  assert.equal(host.offer().extensions[0].hash, first);
  assert.deepEqual(host.offer().undone, {});
});

test("an app that has it off says why, and a report on a version of the past changes nothing", async () => {
  write("one", "One, off");
  const a = app({}, { one: "It is turned off in the settings" });
  assert.deepEqual(await host.apply(), [{ id: "one", state: "off", why: "It is turned off in the settings" }]);
  host.report("one", "0123456789abcdef", { state: "failed", why: "Old news" });
  await settled();
  assert.deepEqual(a.last().undone, {});
  a.stop();
});

test("one that has nothing to go back to goes, and one whose folder is gone too", async () => {
  write("two", "Two");
  const a = app({ two: "It broke" });
  await host.apply();
  await settled();
  assert.deepEqual(a.last().extensions.map((x) => x.id), ["one"]);
  fs.rmSync(`${dir}/one`, { recursive: true });
  fs.rmSync(`${dir}/two`, { recursive: true });
  assert.deepEqual(await host.apply(), [{ id: "one", state: "removed" }]);
  assert.deepEqual(a.last(), { extensions: [], undone: {}, failed: {} });
  assert.deepEqual(fs.readdirSync(`${at}/state/packages`), []);
  // The last one stays, to bring it back.
  assert.equal(fs.readdirSync(`${at}/state/versions/one`).length, 1);
  a.stop();
});

test("who builds on a contract that changes is checked and built again, and goes on if it no longer fits", async () => {
  const contract = (type: string) => fs.writeFileSync(`${dir}/base/contract.ts`, `import { slot } from "tau";\nimport type { Kind } from "./kind";\nexport const things = slot<Kind>("base.things");\n`) ?? fs.writeFileSync(`${dir}/base/kind.ts`, `export type Kind = ${type};\n`);
  write("base", "Base");
  contract("string");
  // Its name comes first, and what it builds on is still built first.
  write("adds", "Adds");
  fs.writeFileSync(`${dir}/adds/desktop.tsx`, `import { extension } from "tau";\nimport { things } from "extensions/base";\nexport default extension((tau) => tau.add(things, "a"));\n`);
  const a = app();
  assert.deepEqual((await host.apply()).map((x) => `${x.id} ${x.state}`), ["base running", "adds running"]);
  // The same contract: only the one that changed.
  write("base", "Base, changed");
  assert.deepEqual((await host.apply()).map((x) => x.id), ["base"]);
  contract("string | number");
  assert.deepEqual((await host.apply()).map((x) => `${x.id} ${x.state}`), ["base running", "adds running"]);
  const was = a.hash("adds");
  contract("number");
  const said = await host.apply();
  assert.deepEqual(said.map((x) => `${x.id} ${x.state}`).sort(), ["adds failed", "base running"]);
  assert.match(said.find((x) => x.id === "adds")!.why!, /^desktop\.tsx\(3,/);
  assert.equal(a.hash("adds"), was);
  fs.rmSync(`${dir}/base`, { recursive: true });
  assert.match((await host.apply()).find((x) => x.id === "adds")!.why!, /extensions\/base, which is not there/);
  fs.rmSync(`${dir}/adds`, { recursive: true });
  await host.apply();
  a.stop();
});

test("many applies at once end with what is in the folder, one after another", async () => {
  const a = app();
  const all = [1, 2, 3, 4].map((n) => (write("one", `One ${n}`), host.apply()));
  await Promise.all(all);
  assert.deepEqual(await host.apply(), []);
  assert.equal(a.took.filter((id) => id === "one").length, 1);
  a.stop();
});

test("an app too old for it is not what counts while another runs it", async () => {
  const [old, now] = [app({}, {}, true), app()];
  write("one", "One, for all");
  assert.deepEqual(await host.apply(), [{ id: "one", state: "running" }]);
  now.stop();
  write("one", "One, for one");
  assert.deepEqual(await host.apply(), [{ id: "one", state: "refused", why: "It is for 6.0" }]);
  assert.deepEqual(await host.apply(), [{ id: "one", state: "refused", why: "It is for 6.0" }], "said again, as nothing changed");
  old.stop();
});

test("the list says how things are, not how they were when they were applied", async () => {
  const b = app();
  write("one", "One, listed");
  await host.apply();
  write("one", "One, good");
  await host.apply();
  assert.match(host.list()[0]!, /^One, good \(one\) is in use, changed \d{4}-/);
  const { hash } = host.offer().extensions.find((x) => x.id === "one")!;
  host.report("one", hash, { state: "failed", why: "pressed" });
  await new Promise((r) => setTimeout(r, 200));
  assert.match(host.list().join("\n"), /\(one\) is in use.*\n  Its last change had an error and was taken back: pressed/);
  await host.turn("one", false);
  assert.match(host.list()[0]!, /is turned off/);
  host.report("one", host.offer().extensions.find((x) => x.id === "one")!.hash, { state: "off", why: "It is turned off in the settings" });
  await host.turn("one", true);
  assert.match(host.list()[0]!, /is in use/);
  b.stop();
});

test("the numbers go on from what an app has, also when the server lost its own", async () => {
  const other = new Extensions(dir, `${at}/other`);
  fs.mkdirSync(`${at}/other`, { recursive: true });
  fs.writeFileSync(`${at}/other/state.json`, '{"served": {');
  await other.start();
  assert.deepEqual(other.offer().extensions.map((x) => x.id), ["one"]);
  const far = Math.floor(Date.now() / 1000) + 1000;
  const stop = other.onChange(() => {}, { one: far, junk: "x" });
  write("one", "One, later");
  const applied = other.apply();
  await settled();
  assert.ok(other.offer().extensions[0].build! > far);
  other.report("one", other.offer().extensions[0].hash, { state: "running" });
  await applied;
  stop();
});

test("the user's own version of what the app needs can be turned off, and the app's own takes its place", async () => {
  const a = app();
  host.copy("chat");
  assert.deepEqual(await host.apply(["chat"]), [{ id: "chat", state: "running" }]);
  await host.turn("chat", false);
  await settled();
  assert.equal(a.hash("chat"), undefined);
  assert.deepEqual(host.offer().aside?.map((x) => x.id), ["chat"]);
  assert.match(host.folderOf("chat")!, /extensions\/chat$/);
  await host.turn("chat", true);
  await settled();
  assert.ok(a.hash("chat"));
  assert.equal(host.offer().aside, undefined);
  fs.rmSync(`${dir}/chat`, { recursive: true });
  await host.apply();
  a.stop();
});

test("applied by name, what others are still writing is left alone", async () => {
  const a = app();
  write("half", "Half", "not.there(");
  write("one", "One, by name");
  assert.deepEqual(await host.apply(["one"]), [{ id: "one", state: "running" }]);
  assert.match((await host.apply(["nobody"]))[0].why!, /There is no folder/);
  assert.equal((await host.apply()).find((x) => x.id === "half")?.state, "failed");
  fs.rmSync(`${dir}/half`, { recursive: true });
  a.stop();
});

test("a version no app has said anything of is waited for again, not called unchanged", async () => {
  let told: Offer | undefined;
  const stop = host.onChange((offer) => (told = offer));
  write("one", "One, slow");
  const first = host.apply(["one"]);
  await settled();
  const again = host.apply(["one"]);
  await settled();
  host.report("one", told!.extensions.find((x) => x.id === "one")!.hash, { state: "failed", why: "It hung" });
  assert.equal((await first)[0].state, "failed");
  assert.equal((await again)[0].state, "failed");
  stop();
});

test("undone, a folder is as it was a step before, and a new one goes for good", async () => {
  const a = app();
  const text = () => fs.readFileSync(`${dir}/steps/desktop.tsx`, "utf8");
  for (const n of [1, 2, 3]) {
    write("steps", "Steps", `console.log(${n});`);
    await host.apply();
    assert.equal(!!host.offer().first?.includes("steps"), n === 1);
  }
  write("steps", "Steps", "console.log(4);");
  const { aside, applied } = await host.undo("steps");
  assert.deepEqual(applied, []);
  assert.match(text(), /log\(3\)/);
  assert.match(fs.readFileSync(`${aside}/desktop.tsx`, "utf8"), /log\(4\)/);
  for (const n of [2, 1]) {
    assert.deepEqual((await host.undo("steps")).applied, [{ id: "steps", state: "running" }]);
    assert.match(text(), new RegExp(`log\\(${n}\\)`));
  }
  assert.deepEqual((await host.undo("steps")).applied, [{ id: "steps", state: "removed" }]);
  assert.equal(fs.existsSync(`${dir}/steps`), false);
  await assert.rejects(host.undo("steps"), /nothing to go back to/);
  // One whose folder was deleted comes back.
  write("steps", "Steps", "console.log(1);");
  await host.apply();
  fs.rmSync(`${dir}/steps`, { recursive: true });
  await host.apply();
  await host.undo("steps");
  assert.match(text(), /log\(1\)/);
  assert.ok(a.hash("steps"));
  // One that fails and was taken back: its folder still has what failed.
  write("steps", "Steps", "nothing.here();");
  assert.equal((await host.apply())[0].state, "failed");
  await host.undo("steps");
  assert.match(text(), /log\(1\)/);
  await assert.rejects(host.undo("nobody"), /nothing to go back to/);
  write("never", "Never", "nothing.here();");
  assert.equal((await host.apply(["never"]))[0].state, "failed");
  await host.undo("never");
  assert.equal(fs.existsSync(`${dir}/never`), false);
  assert.equal(host.offer().undone.never, undefined);
  await assert.rejects(host.turn("chat", false), /can't be turned off/);
  a.stop();
  fs.rmSync(`${dir}/steps`, { recursive: true });
  await host.apply();
});

test("every extension that comes with the app can be copied and built", async () => {
  fs.rmSync(`${dir}/one`, { recursive: true });
  // Of the server halves, the tests in `server/` say more.
  const all = folders(BUILT_IN).filter((id) => !fs.existsSync(`${BUILT_IN}/${id}/server.ts`));
  for (const id of all) host.copy(id);
  assert.deepEqual((await host.apply()).filter((x) => x.state !== "removed").sort((a, b) => (a.id < b.id ? -1 : 1)), all.map((id) => ({ id, state: "ready" })));
});

test("the examples can be used as they are", async () => {
  const examples = fileURLToPath(new URL("examples", import.meta.url));
  const all = fs.readdirSync(examples).filter((id) => !fs.existsSync(`${examples}/${id}/server.ts`));
  for (const id of all) fs.cpSync(`${examples}/${id}`, `${dir}/${id}`, { recursive: true });
  const a = app();
  const came = await host.apply(all);
  assert.deepEqual(came, all.map((id) => ({ id, state: "running" })));
  for (const id of all) fs.rmSync(`${dir}/${id}`, { recursive: true });
  await host.apply(all);
  a.stop();
});

test("the app takes what a server signs with a key of its own", async () => {
  const [{ id }] = host.offer().extensions;
  const root = JSON.parse(fs.readFileSync(new URL("../desktop/nsh.json", import.meta.url), "utf8")).extensions.roots[0];
  assert.equal(root, fs.readFileSync(new URL("root/root.pub", import.meta.url), "utf8").trim());
  const said = execFileSync((await tools()).nsh, ["verify", `${at}/state/packages/${id}.nshpkg`, "--root", fileURLToPath(new URL("root/root.pub", import.meta.url))], { encoding: "utf8" });
  assert.match(said, /^valid: /);
});

test("after an upgrade of tau what was in use is made again, or says that it does not fit", async () => {
  fs.rmSync(dir, { recursive: true });
  fs.mkdirSync(dir);
  await host.apply();
  write("fits", "Fits");
  write("old", "Old");
  await host.apply();
  const was = host.offer().extensions;
  const file = `${at}/state/state.json`;
  const state = JSON.parse(fs.readFileSync(file, "utf8"));
  fs.writeFileSync(file, JSON.stringify({ ...state, with: "an older tau" }));
  fs.writeFileSync(`${at}/state/versions/old/${state.served.old.hash}/desktop.tsx`, `import { gone } from "tau";\nexport default gone;\n`);
  const next = new Extensions(dir, `${at}/state`);
  await next.start();
  const [fits, ...others] = next.offer().extensions;
  assert.deepEqual([fits.id, fits.hash, others], ["fits", was[0].hash, []]);
  assert.ok(fits.build! > was[0].build!);
  assert.match(next.offer().undone.old, /does not fit this version of tau:\ndesktop\.tsx\(1,/);
  // And not again.
  const again = new Extensions(dir, `${at}/state`);
  await again.start();
  assert.equal(again.offer().extensions[0].build, fits.build);
});
