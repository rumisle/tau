// The user's extensions: which version of each the apps are to run. A change is taken only when somebody applies it, so
// that an app never gets half an edit. What does not check or build never leaves the server, and a version that fails in
// an app or on the server is taken back.

import fs from "node:fs";
import { Builder } from "./build.ts";
import { BUILT_IN } from "./where.ts";
import { contractOf, folders, hashOf, inOrder, readSource, type Source, write } from "./sources.ts";

interface Served {
  hash: string;
  /** Of the package for the apps. None if it has no desktop half. */
  build?: number;
  /** When it was first used. */
  at?: number;
  /** The versions before it, the latest last. */
  before: string[];
}
interface State {
  served: Record<string, Served>;
  /** The newest version of one, which is not used, and why. */
  undone: Record<string, { hash: string; why: string }>;
  /** The highest number given to a package. */
  last: number;
  /** The last version of those whose folders are gone, to bring back. */
  removed?: Record<string, string>;
  /** What the packages were made with (`Builder.with`). */
  with?: string;
  /** Those the user turned off. Undefined until the user turns one. */
  off?: string[];
}
/** What runs the server halves. */
export interface Halves {
  /** Rejects if it does not start, and then the version before it goes on. `isNew`: it was never used. */
  start(version: { id: string; hash: string; at: string }, isNew: boolean): Promise<void>;
  stop(id: string): void;
}
export interface Offer {
  /** Those without a `build` are only on the server, and `about` is what to say of them. */
  extensions: { id: string; hash: string; build?: number; about?: { title: string; about: string } }[];
  undone: Record<string, string>;
  /** Why one does not work on the server, though it is used. */
  failed: Record<string, string>;
  off?: string[];
  /** Those of the user's own that are off, and in whose place the one that comes with the app runs. */
  aside?: { id: string; title: string; about: string }[];
  /** Those that nothing was before: undoing takes them away. */
  first?: string[];
}
export interface Applied {
  id: string;
  /** `running`: an app says so. `serves`: it runs on the server, and is not for the apps. `off`: an app has it and does not run it. `ready`: no app is there. `sent`: none has
   * answered yet. `refused`: the app is too old for it, and goes on with what it had. */
  state: "running" | "serves" | "off" | "refused" | "ready" | "sent" | "failed" | "removed";
  why?: string;
  /** The system of the app that says so. */
  on?: string;
}
type Went = { state: "running" | "off" | "failed" | "refused"; why?: string; on?: string };

/** A version that fails later than this after it came is not taken back: it did work. */
const TRIAL = 10 * 60_000;
/** An app that says nothing at all for this long is not going to. One that hangs needs some ten seconds to come back. */
const ANSWERS = 25_000;
const KEEPS = 5;
/** Folders put aside by `undo`. */
const ASIDE = 20;

export class Extensions {
  private readonly dir: string;
  private readonly at: string;
  private readonly builder: Builder;
  private state: State = { served: {}, undone: {}, last: 0 };
  private readonly listeners = new Set<(offer: Offer) => void>();
  private readonly waits = new Set<(id: string, hash: string, went: Went) => void>();
  /** The versions no app has said anything of yet. */
  private readonly unheard = new Map<string, string>();
  /** What an app said last. That one app is too old says nothing about one that runs it. */
  private readonly said = new Map<string, Went & { hash: string }>();

  private readonly halves: Halves | undefined;
  /** Why the server half of one that is used does not work. */
  private readonly broken = new Map<string, string>();

  /** `halves`: without it, extensions with a server half are not taken. */
  constructor(dir: string, at: string, halves?: Halves) {
    this.halves = halves;
    this.dir = dir;
    this.at = at;
    fs.mkdirSync(dir, { recursive: true });
    this.builder = new Builder(at);
  }
  /** `hung`: what the server had just started when it hung, the last time. */
  async start(hung?: { id: string; hash: string }) {
    await this.builder.prepare();
    let kept: State | undefined;
    try {
      kept = JSON.parse(fs.readFileSync(`${this.at}/state.json`, "utf8")) as State;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "ENOENT") console.error("What was in use could not be read:", e);
    }
    if (kept?.served && kept.undone) this.state = { ...kept, last: Math.max(kept.last ?? 0, ...Object.values(kept.served).map((s) => s.build ?? 0)) };
    const bad = hung && this.state.served[hung.id];
    if (bad?.hash === hung?.hash && bad) await this.back(hung!.id, bad, "The server hung while it ran this, and was started again without it");
    if (this.state.with !== this.builder.with()) await this.alone(() => this.renew());
    // Without it, an app would be told that there are none.
    if (!kept?.served) await this.apply();
    else for (const [id, { hash }] of Object.entries(this.state.served)) await this.run(id, hash);
    for (const id of this.builtIn()) await this.run(id);
  }
  private builtIn = () => folders(BUILT_IN).filter((id) => !this.used(id) && fs.existsSync(`${BUILT_IN}/${id}/server.ts`));
  private isOff = (id: string) => !!this.state.off?.includes(id);
  /** The user's own version of something the app can't do without. Turned off, the one that comes with it runs. */
  private stands(id: string) {
    const { always, shell } = this.state.served[id] && fs.existsSync(`${BUILT_IN}/${id}`) ? manifestOf(`${BUILT_IN}/${id}`) : {};
    return !!(always || shell);
  }
  private used = (id: string) => !!this.state.served[id] && !(this.isOff(id) && this.stands(id));
  /** Runs the server half of what is used, unless it is turned off. Without `hash`, of the one that comes with tau. */
  private async run(id: string, hash?: string) {
    this.broken.delete(id);
    const at = hash ? this.sourceOf(id, hash) : `${BUILT_IN}/${id}`;
    if ((this.isOff(id) && !(this.stands(id) && !hash)) || !fs.existsSync(`${at}/server.ts`)) return this.halves?.stop(id);
    try {
      await this.halves?.start({ id, hash: hash ?? "built in", at }, false);
    } catch (e) {
      console.error(`Extension ${id}:`, e);
      this.halves?.stop(id);
      this.broken.set(id, (e as Error).message);
    }
  }
  /** On or off, on the server and in every app. */
  turn(id: string, on: boolean): Promise<void> {
    return this.alone(async () => {
      const at = this.folderOf(id);
      if (!at) throw new Error(`There is no ${id}`);
      const { always, shell } = manifestOf(at);
      const stands = this.stands(id);
      if (!on && always && !stands) throw new Error(`${id} can't be turned off, as others stand on it`);
      if (!on && shell && !stands) throw new Error(`${id} is a layout. The user picks another one in Settings > Extensions`);
      this.state.off = [...(this.state.off ?? []).filter((x) => x !== id), ...(on ? [] : [id])];
      if (this.said.get(id)?.state === "off") this.said.delete(id);
      if (this.state.served[id] || this.builtIn().includes(id)) await this.run(id, this.used(id) || !stands ? this.state.served[id]?.hash : undefined);
      this.changed();
    });
  }

  offer = (): Offer => {
    const aside = Object.entries(this.state.served).filter(([id]) => !this.used(id)).map(([id, { hash }]) => ({ id, ...aboutOf(this.sourceOf(id, hash)) }));
    const first = Object.entries(this.state.served).flatMap(([id, { before }]) => (before.length ? [] : [id]));
    return {
      extensions: Object.entries(this.state.served).filter(([id]) => this.used(id)).map(([id, { hash, build }]) => ({ id, hash, ...(build === undefined ? { about: aboutOf(this.sourceOf(id, hash)) } : { build }) })),
      undone: Object.fromEntries(Object.entries(this.state.undone).map(([id, { why }]) => [id, why])),
      failed: Object.fromEntries(this.broken),
      ...(this.state.off ? { off: this.state.off } : {}),
      ...(aside.length ? { aside } : {}),
      ...(first.length ? { first } : {}),
    };
  };
  /** How things are now, in words, for whoever is asked about it. */
  list(): string[] {
    const { served, undone, off } = this.state;
    const out: string[] = [];
    for (const [id, { hash, at, before }] of Object.entries(served)) {
      const said = this.said.get(id);
      const own = !this.used(id) ? "is off, and the one that comes with tau runs in its place" : this.isOff(id) ? "is turned off" : this.broken.has(id) ? `does not work: ${this.broken.get(id)}`
        : said?.hash === hash && said.state !== "running" ? `${{ failed: "had an error", off: "does not run", refused: "is not for this version of the app" }[said.state]}${said.why ? `: ${said.why}` : ""}` : "is in use";
      const since = at ? `, changed ${new Date(at).toLocaleString("sv").slice(0, 16)}` : "";
      out.push(`${aboutOf(this.sourceOf(id, hash)).title} (${id}) ${own}${since}, ${before.length} earlier version${before.length === 1 ? "" : "s"}`);
      if (undone[id]) out.push(`  Its last change had an error and was taken back: ${undone[id].why}`);
    }
    for (const [id, { why }] of Object.entries(undone)) if (!served[id]) out.push(`${id} had an error and does not run: ${why}`);
    for (const id of off ?? []) if (!served[id] && fs.existsSync(`${BUILT_IN}/${id}`)) out.push(`${aboutOf(`${BUILT_IN}/${id}`).title} (${id}), which comes with tau, is turned off`);
    return out;
  }

  /** Called for as long as an app is there. `builds`: the numbers it has, which new ones have to be above. */
  onChange(f: (offer: Offer) => void, builds: Record<string, unknown> = {}) {
    this.state.last = Math.max(this.state.last, ...Object.values(builds).filter((n) => Number.isSafeInteger(n)).map(Number));
    this.listeners.add(f);
    return () => void this.listeners.delete(f);
  }
  private save() {
    fs.writeFileSync(`${this.at}/state.json.new`, JSON.stringify(this.state, null, 2));
    fs.renameSync(`${this.at}/state.json.new`, `${this.at}/state.json`);
  }
  private changed() {
    this.save();
    const offer = this.offer();
    for (const f of [...this.listeners]) f(offer);
  }

  get(id: string, hash: string): Buffer {
    const served = this.state.served[id];
    if (served?.hash !== hash) throw new Error(`That version of ${id} is not used any more`);
    if (served.at === undefined) {
      served.at = Date.now();
      this.save();
    }
    return fs.readFileSync(this.packageOf(id));
  }
  private packageOf = (id: string) => `${this.at}/packages/${id}.nshpkg`;
  /** The folder of the version in use, or of the one that comes with tau. */
  folderOf = (id: string): string | undefined => this.inUse(id) ?? (fs.existsSync(`${BUILT_IN}/${id}`) ? `${BUILT_IN}/${id}` : undefined);
  private sourceOf = (id: string, hash: string) => `${this.at}/versions/${id}/${hash}`;
  private inUse = (id: string) => (this.used(id) ? this.sourceOf(id, this.state.served[id]!.hash) : undefined);

  /** After an upgrade of tau: the versions in use, made again for it. */
  private async renew() {
    for (const [id, { hash, before }] of Object.entries(this.state.served))
      try {
        const source = readSource(this.sourceOf(id, hash), id);
        const own = (of: string) => (of === id ? this.sourceOf(id, hash) : this.inUse(of));
        const wrong = await this.builder.check(source, own);
        if (wrong) throw new Error(wrong);
        await this.serve(source, own, hash, before);
      } catch (e) {
        delete this.state.served[id];
        this.state.undone[id] = { hash, why: `It does not fit this version of tau:\n${(e as Error).message}` };
      }
    this.state.with = this.builder.with();
    this.changed();
  }

  // --- Applying what is in the folder

  private queue: Promise<unknown> = Promise.resolve();
  private alone<T>(f: () => Promise<T>): Promise<T> {
    const run = this.queue.then(f);
    this.queue = run.catch(() => {});
    return run;
  }
  /** `only`: the others stay as they are, whatever is written in their folders. The answers of the apps are waited for
   * outside the queue, as a failure among them needs it. */
  async apply(only?: string[]): Promise<Applied[]> {
    const { out, waits } = await this.alone(() => this.applyNow(only));
    return [...out, ...(await waits())];
  }
  private async applyNow(only?: string[]) {
    const asked = (id: string) => !only || only.includes(id);
    const out: Applied[] = [];
    const failed = (id: string, e: unknown) => out.push({ id, state: "failed", why: (e as Error).message });
    const there = folders(this.dir);
    for (const id of only ?? []) if (!there.includes(id) && !this.state.served[id]) failed(id, new Error(`There is no folder ${this.dir}/${id}`));
    // Before the others, which may have built on one of them.
    for (const id of new Set([...Object.keys(this.state.served), ...Object.keys(this.state.undone)])) {
      if (there.includes(id) || !asked(id)) continue;
      const was = this.state.served[id];
      delete this.state.served[id];
      if (was) {
        this.state.removed = { ...this.state.removed, [id]: was.hash };
        out.push({ id, state: "removed" });
        await this.run(id);
      }
      delete this.state.undone[id];
    }
    const read: Source[] = [];
    for (const id of new Set([...there, ...Object.keys(this.state.served)]))
      try {
        // One that was not asked for may stand on one that was, and is made again from what is in use.
        const hash = this.state.served[id]?.hash;
        if (asked(id)) read.push(readSource(`${this.dir}/${id}`, id));
        else if (hash) read.push(readSource(this.sourceOf(id, hash), id));
      } catch (e) {
        failed(id, e);
      }
    const sent: { id: string; hash: string }[] = [];
    for (const source of inOrder(read))
      try {
        const forApps = source.files.has("desktop.tsx");
        const hash = (await this.ready(source)) ?? (forApps && asked(source.id) ? this.unheard.get(source.id) : undefined);
        if (!hash) {
          const said = this.said.get(source.id);
          if (asked(source.id) && said?.state === "refused" && said.hash === this.state.served[source.id]?.hash) out.push({ id: source.id, state: said.state, ...(said.why ? { why: said.why } : {}), ...(said.on ? { on: said.on } : {}) });
          continue;
        }
        if (forApps && this.used(source.id)) this.unheard.set(source.id, hash), sent.push({ id: source.id, hash });
        else out.push(this.isOff(source.id) || forApps ? { id: source.id, state: "off", why: "It is turned off in the settings" } : { id: source.id, state: "serves" });
      } catch (e) {
        failed(source.id, e);
      }
    const waits = this.listeners.size ? this.answers(sent) : async () => sent.map(({ id }): Applied => ({ id, state: "ready" }));
    this.changed();
    this.prune();
    return { out, waits };
  }

  /** Checks and builds a version that is not used yet. */
  private async ready(source: Source): Promise<string | undefined> {
    const { id } = source;
    const hash = hashOf(source, (of) => contractOf(this.inUse(of) ?? `${BUILT_IN}/${of}`));
    const was = this.state.served[id];
    if (was?.hash === hash) return void delete this.state.undone[id];
    const bad = this.state.undone[id];
    if (bad?.hash === hash) throw new Error(`${bad.why}\nIt has not changed since`);
    write(source, this.sourceOf(id, hash));
    const own = (of: string) => (of === id ? this.sourceOf(id, hash) : this.inUse(of));
    const wrong = await this.builder.check(source, own);
    if (wrong) throw new Error(wrong);
    await this.serve(source, own, hash, was ? [...was.before.filter((h) => h !== hash), was.hash].slice(-KEEPS) : [], true);
    delete this.state.undone[id];
    delete this.state.removed?.[id];
    return hash;
  }
  private async serve(source: Source, own: (id: string) => string | undefined, hash: string, before: string[], isNew = false) {
    const { id } = source;
    const [forApps, forServer] = [source.files.has("desktop.tsx"), source.files.has("server.ts")];
    if (forServer && !this.halves) throw new Error("This server does not run server.ts yet");
    const build = Math.max(Math.floor(Date.now() / 1000), this.state.last + 1);
    if (forApps) {
      this.state.last = build;
      await this.builder.build(source, own, hash, build, `${this.packageOf(id)}.new`);
    }
    // Nothing has changed until here, and nothing fails after it.
    if (forServer && !this.isOff(id)) await this.halves!.start({ id, hash, at: this.sourceOf(id, hash) }, isNew);
    else this.halves?.stop(id);
    this.broken.delete(id);
    if (forApps) fs.renameSync(`${this.packageOf(id)}.new`, this.packageOf(id));
    this.state.served[id] = { hash, before, ...(forApps ? { build } : {}), ...(forServer ? { at: Date.now() } : {}) };
  }
  /** Sources that nothing can go back to. */
  private prune() {
    fs.mkdirSync(`${this.at}/versions`, { recursive: true });
    for (const id of folders(`${this.at}/versions`)) {
      const served = this.state.served[id];
      for (const hash of fs.readdirSync(`${this.at}/versions/${id}`)) if (hash !== served?.hash && !served?.before.includes(hash) && (served || hash !== this.state.removed?.[id])) fs.rmSync(this.sourceOf(id, hash), { recursive: true, force: true });
      if (!served) fs.rmSync(this.packageOf(id), { force: true });
    }
  }

  // --- What the apps say of it

  /** Listens from now on. An app takes one after another, so each answer gives the others time. */
  private answers(sent: { id: string; hash: string }[]): () => Promise<Applied[]> {
    const went = new Map<string, Applied>();
    let finish = () => {};
    const all = new Promise<void>((r) => (finish = r));
    let timer = setTimeout(() => finish(), ANSWERS);
    // Of several apps one may be too old for it. That says nothing about the others.
    const rank = (a?: Applied) => ["refused", "off", "running", "failed"].indexOf(a?.state ?? "");
    const refusals = new Map<string, number>();
    const settled = ({ id }: { id: string }) => rank(went.get(id)) > 0 || (refusals.get(id) ?? 0) >= this.listeners.size;
    const hear = (id: string, hash: string, { state, why, on }: Went) => {
      if (!sent.some((x) => x.id === id && x.hash === hash)) return;
      if (state === "refused") refusals.set(id, (refusals.get(id) ?? 0) + 1);
      if (rank({ id, state }) > rank(went.get(id))) went.set(id, { id, state, ...(why ? { why } : {}), ...(on ? { on } : {}) });
      clearTimeout(timer);
      if (sent.every(settled)) finish();
      else timer = setTimeout(() => finish(), ANSWERS);
    };
    this.waits.add(hear);
    if (!sent.length) finish();
    return async () => {
      await all;
      clearTimeout(timer);
      this.waits.delete(hear);
      return sent.map(({ id }) => went.get(id) ?? { id, state: "sent" });
    };
  }
  report(id: string, hash: string, went: Went) {
    if (this.unheard.get(id) === hash) this.unheard.delete(id);
    if (went.state !== "refused" || this.said.get(id)?.hash !== hash) this.said.set(id, { ...went, hash });
    for (const f of [...this.waits]) f(id, hash, went);
    const served = this.state.served[id];
    if (went.state !== "failed" || served?.hash !== hash || !this.onTrial(id)) return;
    void this.alone(() => this.back(id, served, went.why ?? "It failed")).catch((e) => console.error(`${id} could not be taken back:`, e));
  }
  private onTrial = (id: string) => Date.now() - (this.state.served[id]?.at ?? Date.now()) <= TRIAL;
  /** Its server half failed while it ran. After its trial it goes on, and the settings say so. */
  serverFailed(id: string, hash: string, why: string) {
    if (this.state.served[id]?.hash === hash && this.onTrial(id)) return this.report(id, hash, { state: "failed", why });
    if (this.broken.get(id) === why) return;
    this.broken.set(id, why);
    this.changed();
  }
  private async back(id: string, bad: Served, why: string) {
    if (this.state.served[id] !== bad) return;
    this.state.undone[id] = { hash: bad.hash, why };
    delete this.state.served[id];
    this.broken.delete(id);
    for (const [i, hash] of [...bad.before.entries()].reverse())
      try {
        const old = readSource(this.sourceOf(id, hash), id);
        const own = (of: string) => (of === id ? this.sourceOf(id, hash) : this.inUse(of));
        await this.serve(old, own, hash, bad.before.slice(0, i));
        // It worked before, so it is not on trial.
        this.state.served[id].at = 0;
        break;
      } catch (e) {
        console.error(`${id} ${hash} could not come back:`, e);
      }
    if (!this.state.served[id]) await this.run(id);
    this.changed();
  }

  /** Puts the folder of one back as it was a step before, and applies that. A step is a version that was applied, or
   * what was written since. One that was new goes, and one that went comes back. What stood in the folder is kept aside. */
  async undo(id: string): Promise<{ applied: Applied[]; aside?: string }> {
    const { aside, before } = await this.alone(async () => {
      const at = `${this.dir}/${id}`;
      const served = this.state.served[id];
      let now: string | undefined;
      try {
        now = hashOf(readSource(at, id), (of) => contractOf(this.inUse(of) ?? `${BUILT_IN}/${of}`));
      } catch {}
      const written = served && now !== served.hash;
      const to = !served ? this.state.removed?.[id] : written ? served.hash : served.before.at(-1);
      // One that never worked goes too.
      if (!served && !to && !fs.existsSync(at)) throw new Error(`There is nothing to go back to for ${id}`);
      const source = to ? readSource(this.sourceOf(id, to), id) : undefined;
      let time = Date.now();
      while (fs.existsSync(`${this.at}/aside/${id}-${time}`)) time++;
      const aside = fs.existsSync(at) ? `${this.at}/aside/${id}-${time}` : undefined;
      if (aside) {
        fs.mkdirSync(`${this.at}/aside`, { recursive: true });
        fs.renameSync(at, aside);
        const all = fs.readdirSync(`${this.at}/aside`).sort((a, b) => Number(/\d+$/.exec(a)) - Number(/\d+$/.exec(b)));
        for (const old of all.slice(0, -ASIDE)) fs.rmSync(`${this.at}/aside/${old}`, { recursive: true, force: true });
      }
      if (source) write(source, at);
      return { aside, before: served && !written ? served.before.slice(0, -1) : undefined };
    });
    const applied = await this.apply([id]);
    // It is gone because of this, and does not come back by undoing once more.
    if (applied.some((a) => a.id === id && a.state === "removed") && this.state.removed) delete this.state.removed[id], this.save();
    // Undone again, it goes a step further back.
    const served = this.state.served[id];
    if (before && served) {
      served.before = before;
      this.save();
    }
    return { applied, ...(aside ? { aside } : {}) };
  }

  /** Puts an extension that comes with the app into the user's folder, where it is used in its place. */
  copy(id: string) {
    if (!folders(BUILT_IN).includes(id)) throw new Error(`There is no ${id}. There are: ${folders(BUILT_IN).join(", ")}`);
    if (fs.existsSync(`${this.dir}/${id}`)) throw new Error(`${this.dir}/${id} is there already`);
    fs.cpSync(`${BUILT_IN}/${id}`, `${this.dir}/${id}`, { recursive: true });
    return `${this.dir}/${id}`;
  }
}

const manifestOf = (at: string) => JSON.parse(fs.readFileSync(`${at}/extension.json`, "utf8")) as { title: string; about: string; always?: boolean; shell?: boolean };
const aboutOf = (at: string) => {
  const { title, about } = manifestOf(at);
  return { title, about };
};
