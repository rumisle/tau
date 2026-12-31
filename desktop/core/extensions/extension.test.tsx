import { cleanup, effect, type JSX, signal } from "nsh";
import { expect, test } from "nsh/test";
import { commands, known } from "../commands";
import { part, slot } from "../contract";
import { all, type Extension, extensions, failureOf, inside, install, isOn, onFailure, replace, type Tau, turn, undone, uninstall } from "./extension";

const words = slot<string>("words");
const says = (id: string, word: string, start?: Extension["start"]): Extension => ({ id, title: id, about: "", start: start ?? ((tau) => tau.add(words, word)) });
const settle = () => new Promise((r) => setTimeout(r, 0));

test("what an extension adds is there while it is on, in the order they were installed", async () => {
  install(says("a", "one"), says("b", "two"), says("c", "three"));
  await settle();
  expect(all(words)).toEqual(["one", "two", "three"]);
  // A copy of the contract, as an extension built apart from tau has.
  expect(all(slot<string>("words"))).toEqual(["one", "two", "three"]);
  turn("a", false);
  turn("c", false);
  await settle();
  expect(all(words)).toEqual(["two"]);
  turn("a", true);
  await settle();
  expect(all(words)).toEqual(["one", "two"]);
  expect(isOn("c")).toBe(false);
});

test("one that fails to start leaves nothing behind, and says why", async () => {
  install(says("bad", "", (tau) => (tau.add(words, "half"), JSON.parse("{"))));
  await settle();
  expect(all(words)).not.toContain("half");
  expect(failureOf("bad")).toBeTruthy();
  turn("bad", false);
  await settle();
  expect(failureOf("bad")).toBe(undefined);
  expect(extensions().length).toBe(4);
});

test("the effects it starts stop with it", async () => {
  const beat = signal(0);
  let heard = 0;
  install(says("ear", "", () => effect(() => void (beat(), heard++))));
  await settle();
  beat.set(1);
  await settle();
  const before = heard;
  turn("ear", false);
  await settle();
  beat.set(2);
  await settle();
  expect([before, heard]).toEqual([2, 2]);
});

test("a shortcut that is none is left out, and the command stays", async () => {
  install(says("odd", "", (tau) => tau.add(commands, { id: "go", title: "Go", keys: "mod+nonsense", run: () => {} })));
  await settle();
  expect(known().filter((c) => c.by === "odd").map((c) => [c.title, c.keys])).toEqual([["Go", undefined]]);
});

// --- Versions

/** What is in the slot of the ones a test is about. */
const of = (...ids: string[]) => inside(words).filter((x) => ids.includes(x.by)).map((x) => x.thing);
const version = (id: string, hash: string, start?: Extension["start"]): Extension => ({ ...says(id, hash, start), hash });
const why = (p: Promise<unknown>) => p.then(() => "none", (e: Error) => e.message);

test("one from the server takes the place of the one with its name, until it is taken away", async () => {
  await install(says("place", "own"), says("after", "last"));
  await replace(version("place", "1"));
  expect(of("place", "after")).toEqual(["1", "last"]);
  await replace(version("place", "2"));
  expect(of("place", "after")).toEqual(["2", "last"]);
  await uninstall("place");
  expect(of("place", "after")).toEqual(["own", "last"]);
  await replace(version("new", "1"));
  expect(of("new")).toEqual(["1"]);
  await uninstall("new");
  expect(extensions().some((x) => x.id === "new")).toBe(false);
});

test("whoever looks never sees a moment without it, or with two", async () => {
  await install(says("steady", "own"));
  const seen: string[] = [];
  effect(() => void seen.push(of("steady").join()));
  await settle();
  await replace(version("steady", "1"));
  await replace(version("steady", "2"));
  await uninstall("steady");
  await settle();
  expect([...new Set(seen)]).toEqual(["own", "1", "2"]);
  expect(seen.at(-1)).toBe("own");
});

test("while the new one starts, and if it does not, the old one goes on and is not touched", async () => {
  const log: string[] = [];
  await install();
  await replace(version("goes-on", "1", (tau) => {
    tau.add(words, "1");
    cleanup(() => log.push("stopped"));
  }));
  const half = version("goes-on", "2", (tau) => {
    tau.add(words, "half");
    cleanup(() => log.push("half stopped"));
    throw new Error("Not today");
  });
  expect(await why(replace(half))).toBe("Not today");
  await settle();
  expect(of("goes-on")).toEqual(["1"]);
  expect(log).toEqual(["half stopped"]);
  expect(failureOf("goes-on")).toBe(undefined);
  expect(await why(replace(version("never", "1", () => JSON.parse("{"))))).not.toBe("none");
  expect(extensions().some((x) => x.id === "never")).toBe(false);
});

test("a new version that throws later makes room for the one before, which one that settled does not", async () => {
  const n = signal(0);
  const told: string[] = [];
  onFailure((x, words) => told.push(`${x.hash} ${words}`));
  const wild = (hash: string) => version("later", hash, (tau) => {
    tau.add(words, hash);
    effect(() => {
      if (n() === 1) throw new Error("Too late");
    });
  });
  await install(says("later", "own"));
  await replace(wild("1"));
  // Whoever sets what it reads is not hurt.
  n.set(1);
  await settle();
  await settle();
  expect(of("later")).toEqual(["own"]);
  expect(undone().later).toBe("Too late");
  expect(told).toEqual(["1 Too late"]);
  // Nothing to go back to: it is stopped, and says so.
  n.set(0);
  await install({ ...wild("only"), id: "alone" });
  n.set(1);
  await settle();
  await settle();
  expect(of("alone")).toEqual([]);
  expect(failureOf("alone")).toBe("Too late");
});

test("an extension that fails while another reads it hurts only itself", async () => {
  type Thing = { label: () => string; Draw: () => JSX.Element };
  const things = slot<Thing>("things");
  await install(
    says("sound", "", (tau) => tau.add(things, { label: () => "fine", Draw: () => <></> })),
    says("unsound", "", (tau) => tau.add(things, { label: () => { throw new Error("No label"); }, Draw: () => <></> })),
  );
  expect(all(things).map((x) => x.label())).toEqual(["fine", undefined]);
  expect(failureOf("unsound")).toBe("No label");
  expect(failureOf("sound")).toBe(undefined);
  // The same object each time, as lists go by it.
  expect(all(things)[0] === all(things)[0]).toBe(true);
});

test("what a stopped version left running puts nothing anywhere", async () => {
  let late: Tau | undefined;
  await install(says("left", "", (tau) => void (late = tau)));
  late!.add(words, "while it runs");
  expect(of("left")).toEqual(["while it runs"]);
  await uninstall("left");
  await replace(version("left", "1", () => {}));
  late!.add(words, "ghost");
  expect(of("left")).toEqual([]);
});

test("changes that come at once end as the last one says", async () => {
  await install(says("busy", "own"));
  const all = [1, 2, 3, 4, 5].map((n) => replace(version("busy", `${n}`)));
  turn("busy", false);
  turn("busy", true);
  await Promise.all(all);
  await settle();
  expect(of("busy")).toEqual(["5"]);
});

test("two that draw one component: the new one is off and says why, a new version of one that ran goes back", async () => {
  const Thing = part<object>("host.thing");
  const draws: Extension["start"] = (tau) => tau.draw(Thing, () => <></>);
  await install(says("host", "", draws), says("first", "", draws), says("second", "ran before"));
  await replace(version("third", "1", draws));
  expect(isOn("third")).toBe(false);
  expect(failureOf("third")).toBe("first changes the same thing. Turn it off first.");
  expect(await why(replace(version("second", "1", draws)))).toBe("first changes the same thing. Turn it off first.");
  expect(of("second")).toEqual(["ran before"]);
  expect(isOn("second")).toBe(true);
});

test("nothing of an old version is kept but the one before the last", async () => {
  await install(says("light", "own"));
  const gone: WeakRef<object>[] = [];
  for (let i = 0; i < 6; i++) {
    const heavy = { i };
    gone.push(new WeakRef(heavy));
    await replace(version("light", `${i}`, (tau) => tau.add(words, `${heavy.i}`)));
  }
  await settle();
  // Enough new objects for the engine to look for old ones.
  const kept: object[] = [];
  for (let i = 0; i < 400_000; i++) {
    const ring: { ring?: object } = {};
    ring.ring = { ring };
    if (i % 4000 === 0) kept.push(ring);
  }
  await settle();
  expect(gone.filter((r) => r.deref()).length).toBeLessThanOrEqual(3);
});

test("a failure of a version that is gone is not put on the one that runs", async () => {
  let reject = (_: Error) => {};
  const jobs = slot<() => Promise<void>>("jobs");
  await install(says("slow", "own"));
  await replace(version("slow", "1", (tau) => tau.add(jobs, () => new Promise((_, no) => (reject = no)))));
  void all(jobs)[0]();
  await replace(version("slow", "2"));
  reject(new Error("From before"));
  await settle();
  expect(of("slow")).toEqual(["2"]);
  expect(failureOf("slow")).toBe(undefined);
});

test("whatever happens in whatever order, each that is on has its own things there once, and no other", async () => {
  const boom = signal(0);
  let seed = 7;
  const pick = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
  const ids = ["r-a", "r-b", "r-c"];
  const make = (id: string, name: string, kind: number): Extension["start"] => (tau) => {
    tau.add(words, `${id} ${name}`);
    if (kind === 1) throw new Error("Bad start");
    if (kind === 2) effect(() => void (boom() % 3 === 2 && JSON.parse("{")));
  };
  await install(...ids.slice(0, 2).map((id) => ({ ...says(id, ""), start: make(id, "own", 0) })));
  for (let round = 0; round < 150; round++) {
    const jobs: Promise<unknown>[] = [];
    for (let i = pick(4) + 1; i > 0; i--) {
      const id = ids[pick(3)];
      const what = pick(8);
      if (what < 4) {
        const hash = `${round}-${i}`;
        jobs.push(replace({ ...version(id, hash), start: make(id, hash, pick(4)) }).catch(() => {}));
      } else if (what === 4) jobs.push(uninstall(id));
      else if (what === 5) turn(id, false);
      else if (what === 6) turn(id, true);
      else boom.set(boom() + 1);
      if (pick(3) === 0) await settle();
    }
    await Promise.all(jobs);
    await settle();
    await settle();
    for (const id of ids) {
      const x = extensions().find((x) => x.id === id);
      const there = inside(words).filter((w) => w.by === id);
      expect([round, id, there.length]).toEqual([round, id, x && isOn(id) && !failureOf(id) ? 1 : 0]);
      if (there.length) expect(there[0].from === x).toBe(true);
    }
  }
});
