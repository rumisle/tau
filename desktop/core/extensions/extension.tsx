// Which extensions there are, which are on, and what they have put into slots.

import { batch, computed, effect, ErrorBoundary, type JSX, type Signal, signal, Storage, untracked, View } from "nsh";
import { drawsWith, type Key, type Part, type Slot, type Value, type Way } from "../contract";
import { provided } from "./remote";
import { isList, isText, stored } from "../stored";

/** Its `extension.json`, which is read without running it. */
export interface About {
  title: string;
  /** One sentence for the user. */
  about: string;
  /** It fills the window (core/windows/window.tsx). One such extension is on, the one the user chose. */
  shell?: boolean;
  /** Too much stands on it to turn it off. Another extension can still draw its components. */
  always?: boolean;
}
/** Runs each time it is turned on. What it adds, and the effects it starts, go when it is turned off. */
export type Start = (tau: Tau) => void;
export interface Tau {
  /** Puts one more thing into a slot. */
  add<T>(to: Slot<T>, thing: NoInfer<T>): void;
  /** Draws a component: the extension's own, or another's in its place. If another extension does so already, this one
   * is not turned on. */
  draw<P>(what: Part<P>, way: Way<NoInfer<P>>): void;
  /** Gives others a value of this extension's to read: what `get` returns at the time. */
  provide<T, K = void>(what: Value<T, K>, get: (...key: Key<K>) => T | undefined): void;
}
export const extension = (start: Start) => start;

export interface Extension extends About {
  /** Its folder's name. What it keeps, and whether it is on, go by it. */
  id: string;
  start: Start;
  /** Which version it is, if it came from the server (delivered.ts). */
  hash?: string;
}

// --- Which there are, and which are on

/** The ones in use. One from the server is used in place of the one with its name that came with the app. */
export const extensions = signal<Extension[]>([]);
const shipped = new Map<string, Extension>();
const off = signal<string[]>([]);
const KEY = "extensions.off";

/** The extension that fills the window. */
export const shell = signal("tabs");
const find = (id: string) => extensions().find((x) => x.id === id);
export function isOn(id: string) {
  const x = find(id);
  return x?.shell ? shell() === id : !!x?.always || !off().includes(id);
}
export const titleOf = (id: string) => find(id)?.title ?? "tau";

export function turn(id: string, on: boolean) {
  forgive(id);
  keep(id, on);
}
function keep(id: string, on: boolean) {
  const rest = untracked(off).filter((x) => x !== id);
  off.set(on ? rest : [...rest, id]);
  void Storage.setItem(KEY, JSON.stringify(untracked(off)));
  hearsTurn(id, on);
}
let hearsTurn = (_id: string, _on: boolean) => {};
export const onTurn = (f: typeof hearsTurn) => void (hearsTurn = f);
export const turnedOff = (): readonly string[] => off();
/** Which are off is up to the server, for all apps. It is kept here for the next launch. */
export function setOff(ids: string[]) {
  if (JSON.stringify(ids) === JSON.stringify(untracked(off))) return;
  off.set(ids);
  void Storage.setItem(KEY, JSON.stringify(ids));
}
/** Before any starts, so that nothing turned off starts for a moment. */
export async function load() {
  off.set((await stored<string[]>(KEY, isList(isText))) ?? []);
}

/** Makes those that come with the app known. They start with `startAll`, or when the user turns them on. */
export function ship(...these: Extension[]) {
  for (const x of these) shipped.set(x.id, x);
  extensions.set([...untracked(extensions), ...these]);
}
/** Whether one of this name comes with the app. */
export const comesWith = (id: string) => shipped.has(id);
export async function startAll() {
  await Promise.all(untracked(extensions).map((x) => follow(x.id)));
}
export const install = (...these: Extension[]) => (ship(...these), startAll());

const put = (x: Extension) => {
  const all = untracked(extensions);
  extensions.set(all.some((o) => o.id === x.id) ? all.map((o) => (o.id === x.id ? x : o)) : [...all, x]);
};
const take = (id: string) => extensions.set(untracked(extensions).filter((x) => x.id !== id));

/** Another version, or a new extension. The one that runs goes on until the new one has started. Rejects if it does not,
 * and then all is as it was. */
export async function replace(x: Extension): Promise<void> {
  const was = untracked(() => find(x.id));
  if (was?.hash && was.hash === x.hash) return;
  replacing.set(x, was);
  put(x);
  await follow(x.id);
  const failed = notStarted.get(x);
  replacing.delete(x);
  if (!failed) forgive(x.id);
  // A new one that wants what another has is there, but off, and says so.
  else if (was || !(failed instanceof Taken)) throw failed;
}
const replacing = new Map<Extension, Extension | undefined>();
/** Why a version did not start. */
const notStarted = new WeakMap<Extension, unknown>();
/** Takes away one from the server. The one that came with the app is used again, if there is one. */
export async function uninstall(id: string) {
  const back = shipped.get(id);
  forgive(id);
  before.delete(id);
  if (back) put(back);
  else take(id);
  await follow(id);
}

// --- What does not work

const failures = signal<Record<string, string>>({});
/** Why it does not work, if it does not. */
export const failureOf = (id: string): string | undefined => failures()[id] ?? onServer()[id];
/** Why the server half of one does not work, by extension. */
export const onServer = signal<Record<string, string>>({});
/** Why a newer version is not used, by extension. */
export const undone = signal<Record<string, string>>({});
export function forgive(id: string) {
  if (!(id in untracked(failures))) return;
  const { [id]: _, ...others } = untracked(failures);
  failures.set(others);
}

let hearsFailure = (_x: Extension, _why: string, _back: boolean) => {};
export const onFailure = (f: typeof hearsFailure) => void (hearsFailure = f);
const words = (e: unknown) => (e instanceof Error ? e.message : String(e)) || "It failed";

/** The version each had before the one that runs, for as long as the new one is on trial. */
const before = new Map<string, { x: Extension; until: number }>();
export const TRIAL = 10 * 60_000;
const returning = new WeakSet<Extension>();

/** Something that `x` added, or started, threw. A version that is still new makes room for the one before it. */
export function fail(x: Extension, e: unknown) {
  const { id } = x;
  const run = runs.get(id);
  // From a version that is gone.
  if (run?.x !== x) return;
  const why = words(e);
  if (untracked(failures)[id] === why) return;
  const back = before.get(id);
  before.delete(id);
  if (back && Date.now() < back.until) {
    undone.set({ ...untracked(undone), [id]: why });
    returning.add(back.x);
    put(back.x);
  } else failures.set({ ...untracked(failures), [id]: why });
  hearsFailure(x, why, !!back);
}

// --- Running them

class Taken extends Error {}
interface Run {
  x: Extension;
  stop: () => void;
}
const runs = new Map<string, Run>();

/** What should run changes with the switches, the shell, and the versions. */
const followed = new Set<string>();
function follow(id: string): Promise<void> {
  if (!followed.has(id)) {
    followed.add(id);
    const wanted = computed(() => (isOn(id) ? find(id) : undefined));
    effect(() => {
      wanted();
      void settle(id);
    });
  }
  return settle(id);
}

/** One change at a time, so that two never start for the same place at once. */
let queue: Promise<void> = Promise.resolve();
const settle = (id: string): Promise<void> => (queue = queue.then(() => bring(id)));
async function bring(id: string): Promise<void> {
  const want = untracked(() => (isOn(id) ? find(id) : undefined));
  const run = runs.get(id);
  if (run?.x === want) return;
  if (!want) return run?.stop();
  try {
    await begin(want, run);
  } catch (e) {
    notStarted.set(want, e);
    const was = replacing.get(want);
    if (was) return put(was);
    if (replacing.has(want) && !(e instanceof Taken)) return take(id);
    run?.stop();
    failures.set({ ...untracked(failures), [id]: words(e) });
    // Stays off, or the next launch could turn off the other one instead.
    if (e instanceof Taken) keep(id, false);
    else hearsFailure(want, words(e), false);
  }
}

interface Added<T = unknown> {
  by: string;
  /** The version it is from. */
  from: Extension;
  thing: T;
}
const places = new Map<string, Signal<Added[]>>();
function place(name: string) {
  if (!places.has(name)) places.set(name, signal<Added[]>([]));
  return places.get(name)!;
}
const owner = (part: string) => part.split(".")[0];

/** Where they live, in no window: what one's effects throw ends it, and not whoever set what they read. Taken off the
 * list, one leaves nothing. An effect that belongs to nobody would be kept for good. */
interface Body {
  start: () => void;
  broke: (e: unknown) => void;
}
const bodies = signal<Body[]>([]);
let housed = false;
function house() {
  if (housed) return;
  housed = true;
  const One = (props: { body: Body }) => (untracked(() => props.body.start()), <></>);
  effect(() => untracked(() => void (<View><Each of={bodies()} key={(b) => b}>{(b) => { const body = untracked(b); return <ErrorBoundary fallback={(e: unknown) => (body.broke(e), <></>)}><One body={body} /></ErrorBoundary>; }}</Each></View>)));
}

/** Starts it beside `old`, which it takes the place of in one step. If it fails, `old` never knew. */
function begin(x: Extension, old: Run | undefined): Promise<void> {
  let body: Body | undefined;
  let state: "starting" | "running" | "stopped" = "starting";
  const mine: { name: string; draws?: boolean; entry: Added }[] = [];
  const insert = (these: typeof mine) => these.forEach(({ name, entry }) => place(name).set([...untracked(place(name)), entry]));
  const add = (name: string, thing: unknown, draws?: boolean) => {
    // From something it left running.
    if (state === "stopped") return;
    const one = { name, entry: { by: x.id, from: x, thing }, ...(draws ? { draws } : {}) };
    if (state === "running") {
      free([one]);
      insert([one]);
    }
    mine.push(one);
  };
  const free = (these: typeof mine) => {
    for (const { name, draws } of these) {
      const other = draws && x.id !== owner(name) && untracked(place(name)).find((y) => y.by !== x.id && y.by !== owner(name));
      if (other) throw new Taken(`${titleOf(other.by)} changes the same thing. Turn it off first.`);
    }
  };
  const run: Run = {
    x,
    stop() {
      if (state === "stopped") return;
      state = "stopped";
      if (runs.get(x.id) === run) runs.delete(x.id);
      batch(() => mine.splice(0).forEach(({ name, entry }) => place(name).set(untracked(place(name)).filter((y) => y !== entry))));
      bodies.set(untracked(bodies).filter((b) => b !== body));
    },
  };
  const tau: Tau = {
    add: (to, thing) => add(to.slot, thing),
    provide({ value }, get) {
      if (x.id !== owner(value)) throw new Error(`Only ${owner(value)} can provide ${value}`);
      add(value, get);
    },
    draw: ({ part }, way) => add(part, way, true),
  };
  return new Promise((done, failed) => {
    const broke = (e: unknown) => {
      if (state === "running") fail(x, e);
      else if (state === "starting") failed(e);
      run.stop();
    };
    const start = () => {
      const out: unknown = x.start(tau);
      if (out instanceof Promise) out.catch((e) => fail(x, e));
      free(mine);
      // All is noted before anything is drawn, which can fail at once.
      state = "running";
      runs.set(x.id, run);
      if (!returning.delete(x) && old) before.set(x.id, { x: old.x, until: Date.now() + TRIAL });
      batch(() => {
        old?.stop();
        insert(mine);
      });
      // Or each version would keep the one before it, and that one the one before.
      old = undefined;
      done();
    };
    house();
    bodies.set([...untracked(bodies), (body = { start, broke })]);
  });
}

// --- What they have put where

/** With whose each is, in the order the extensions were installed, whenever they were turned on. */
export function inside<T>({ slot }: Slot<T>): Added<T>[] {
  const order = extensions().map((e) => e.id);
  // One that was just taken off the list, and is about to stop, stays behind the others.
  const at = (x: Added) => (order.includes(x.by) ? order.indexOf(x.by) : order.length);
  return [...place(slot)()].sort((a, b) => at(a) - at(b)) as Added<T>[];
}
/** What is in a slot. What one of them throws is put down to its extension, and gives `undefined`. A component among
 * its fields has a capital letter, and leaves nothing where it fails. */
export const all = <T,>(slot: Slot<T>): T[] => inside(slot).map(guarded);
/** A value another extension provides, or one's own server half. What reads it follows its changes. `undefined` while
 * nobody provides it. */
export const read = <T, K = void>({ value }: Value<T, K>, ...key: Key<K>) => {
  const it = place(value)()[0] as Added<(...key: Key<K>) => T | undefined> | undefined;
  return it ? guarded(it)(...key) : (provided([value, ...key].join("/")) as T | undefined);
};

/** The same each time, as lists go by it. */
const guards = new WeakMap<Added, unknown>();
export function guarded<T>(it: Added<T>): T {
  if (!guards.has(it)) guards.set(it, guard(it.from, it.thing));
  return guards.get(it) as T;
}
function guard(by: Extension, thing: unknown): unknown {
  if (typeof thing === "function") return tried(by, thing as (...args: unknown[]) => unknown);
  if (typeof thing !== "object" || thing === null || Array.isArray(thing)) return thing;
  const out = Object.create(null) as object;
  for (const [key, d] of Object.entries(Object.getOwnPropertyDescriptors(thing))) {
    if (d.get) Object.defineProperty(out, key, { enumerable: true, get: tried(by, d.get.bind(thing)) });
    else if (typeof d.value !== "function") Object.defineProperty(out, key, { enumerable: true, value: d.value });
    else {
      const f = d.value.bind(thing) as (...args: unknown[]) => unknown;
      const value = /^[A-Z]/.test(key) ? (props: unknown) => <ErrorBoundary fallback={(e: unknown) => (fail(by, e), <></>)}>{untracked(() => f(props) as JSX.Element)}</ErrorBoundary> : tried(by, f);
      Object.defineProperty(out, key, { enumerable: true, value });
    }
  }
  return out;
}
const tried =
  (by: Extension, f: (...args: unknown[]) => unknown) =>
  (...args: unknown[]) => {
    try {
      const out = f(...args);
      if (out instanceof Promise) out.catch((e) => fail(by, e));
      return out;
    } catch (e) {
      fail(by, e);
      return undefined;
    }
  };

/** Draws everything in a slot of components. One that throws is left out. */
export const Everything = (props: { in: Slot<() => JSX.Element> }) => (
  <Each of={inside(props.in)}>{(x) => <ErrorBoundary fallback={(e: unknown) => (fail(untracked(x).from, e), <></>)}>{untracked(() => x().thing())}</ErrorBoundary>}</Each>
);

drawsWith((name, props) => {
  const own = () => place(name)().find((x) => x.by === owner(name));
  const other = () => place(name)().find((x) => x.by !== owner(name));
  type Drawn = (instead: object) => JSX.Element;
  const given = (BuiltIn: Drawn, instead: object = {}) => Object.defineProperties({}, { ...Object.getOwnPropertyDescriptors(props), ...Object.getOwnPropertyDescriptors(instead), BuiltIn: { value: BuiltIn } }) as { BuiltIn: Drawn };
  /** Keyed by the thing itself: a new version of its extension draws anew. Untracked, or one that reads a signal before it
   * draws would be made anew whenever that changes. */
  const BuiltIn = (instead: object) => (
    <Each of={[own()]} key={(x) => x}>
      {(now) => {
        const x = untracked(now);
        return x ? <ErrorBoundary fallback={(e: unknown) => (fail(x.from, e), <></>)}>{untracked(() => (x.thing as Way<object>)(given(() => <></>, instead)))}</ErrorBoundary> : <></>;
      }}
    </Each>
  );
  return (
    <Each of={[other()]} key={(x) => x}>
      {(now) => {
        const x = untracked(now);
        if (!x) return <BuiltIn />;
        return <ErrorBoundary fallback={(e: unknown) => (fail(x.from, e), <BuiltIn />)}>{untracked(() => (x.thing as Way<object>)(given(BuiltIn)))}</ErrorBoundary>;
      }}
    </Each>
  );
});
