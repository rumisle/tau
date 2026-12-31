// Runs the server halves of extensions, in the server's own process. Node runs their TypeScript as it is.
import { AsyncLocalStorage } from "node:async_hooks";
import { statSync } from "node:fs";
import { createRequire, registerHooks } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import vm from "node:vm";
import type { JsonValue } from "@earendil-works/chord/json";
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { defineDoc, defineExtension, type Extension, type Harness, type JsonObject, type Registry, type ToolRegistration } from "@earendil-works/pi-durable";
import { changedValue, onCommit } from "../commits.ts";
import type { Slot } from "../../../desktop/core/contract.ts";
import * as contract from "../../../desktop/core/contract.ts";
import { BUILT_IN as SOURCES } from "../../../extension-host/where.ts";
import type { Kept, Start, Tau } from "./api.ts";
import { durableExtensions, forked, subagentsOf, tools as toolSlot } from "./api.ts";
import * as api from "./api.ts";
import { BUILT_IN_HALVES } from "./built-in.ts";
import * as durable from "./durable.ts";

export interface Version {
	id: string;
	hash: string;
	/** Its folder. */
	at: string;
}
interface Half extends Version {
	tools: ToolRegistration[];
	/** Durable's, each under a name of its own. */
	extensions: Extension[];
	/** What it put into other slots. */
	things: { slot: string; thing: unknown }[];
	/** Those with a key are asked with it. */
	values: Map<string, (key?: string) => unknown>;
	methods: Map<string, (args: unknown) => unknown>;
	cleanups: ((off: boolean) => void)[];
}
type Data = JsonObject;

/** What a half imports of tau is the server's own, also in a release, where all of the server is one file. */
const OWN: Record<string, object> = { tau: contract, "tau/server": api, "tau/durable": durable };
(globalThis as { __tauOwn?: typeof OWN }).__tauOwn = OWN;
/** What the server asks extensions for. */
const SLOTS = [forked, subagentsOf].map((each) => each.slot);
const EXTENSIONS = pathToFileURL(`${SOURCES}/`).href;
const load = createRequire(import.meta.url);
/** So long may one go on without a pause. Meanwhile nothing else happens on the server. */
const PAUSE = 5000;

/** Runs `f`, and stops it if it never pauses. What it does after an `await` is not covered. */
function bounded<T>(f: () => T, ms: number): T {
	const g = globalThis as { __tau?: () => unknown };
	const before = g.__tau;
	g.__tau = f;
	try {
		return new vm.Script("__tau()").runInThisContext({ timeout: ms }) as T;
	} catch (error) {
		if ((error as { code?: string }).code === "ERR_SCRIPT_EXECUTION_TIMEOUT") throw new Error(`It ran for ${ms / 1000} seconds without a pause, and was stopped`);
		throw error;
	} finally {
		g.__tau = before;
	}
}

const docOf = (id: string) => defineDoc<Data>({ kind: `x.${id}`, version: 1, scope: "session", initial: () => ({}), checkpointWhen: () => false });
/** In place of the hash of one that comes with tau. */
export const BUILT_IN = "built in";

const installs = (half: Half): Extension[] => [...half.extensions, ...(half.tools.length > 0 ? [defineExtension({ name: `x.${half.id}`, tools: half.tools })] : [])];
const owner = (name: string) => name.split(".")[0]!;
const words = (error: unknown) => (error instanceof Error ? error.message : String(error)) || "It failed";

/** The folders whose files are extensions', whose they are, and where the contracts of others are. */
const folders = new Map<string, { id: string; contract: (id: string) => string | undefined }>();
registerHooks({
	resolve: (name, context, next) => {
		const to = resolve(name, context.parentURL);
		return to.startsWith("tau-own:") ? { url: to, format: "module", shortCircuit: true } : next(to, context);
	},
	load: (url, context, next) => {
		if (!url.startsWith("tau-own:")) return next(url, context);
		const name = url.slice(8);
		const source = `const own = globalThis.__tauOwn[${JSON.stringify(name)}];\n${Object.keys(OWN[name]!).map((each) => `export const ${each} = own.${each};`).join("\n")}`;
		return { format: "module", source, shortCircuit: true };
	},
});
function resolve(name: string, from: string | undefined): string {
	if (from === undefined || !/^(\.|tau$|tau\/|extensions\/)/.test(name)) return name;
	const builtIn = from.startsWith(EXTENSIONS);
	const [folder, mine] = [...folders].find(([at]) => from.startsWith(at)) ?? [];
	if (folder === undefined && !builtIn) return name;
	if (Object.hasOwn(OWN, name)) return `tau-own:${name}`;
	const other = /^extensions\/([\w-]+)$/.exec(name)?.[1];
	if (other !== undefined) {
		if (folder === undefined || mine === undefined) return new URL(`${other}/contract.ts`, EXTENSIONS).href;
		const at = other === mine.id ? fileURLToPath(folder) : mine.contract(other);
		if (at === undefined) throw new Error(`There is no extensions/${other}`);
		folders.set(pathToFileURL(`${at}/`).href, { id: other, contract: mine.contract });
		return pathToFileURL(`${at}/contract.ts`).href;
	}
	if (name.startsWith("."))
		for (const end of ["", ".ts", ".tsx"]) {
			const url = new URL(name + end, from);
			if (statSync(url, { throwIfNoEntry: false })?.isFile()) return url.href;
		}
	return name;
}

export class Halves {
	readonly #harness: Harness;
	readonly #registry: Registry;
	/** The folder of another extension, for its contract. */
	contract: (id: string) => string | undefined = () => undefined;
	/** Something of one threw, in a timer for example. */
	failed: (id: string, hash: string, why: string) => void = () => {};
	/** How long one may go on without a pause. */
	pause = PAUSE;
	readonly #ready = Promise.withResolvers<void>();
	readonly #halves = new Map<string, Half>();
	/** What each keeps, as it was last stored. */
	readonly #data = new Map<string, Data>();
	readonly #watchers = new Map<string, Set<(now: unknown) => void>>();
	readonly #said = new Map<string, string | undefined>();
	/** Whose code runs, also in what it left running. */
	readonly #whose = new AsyncLocalStorage<Half>();
	readonly #stop: () => void;

	constructor(harness: Harness, registry: Registry) {
		this.#harness = harness;
		this.#registry = registry;
		const unfollow = onCommit(harness, (publication) => {
			for (const change of publication.changes) {
				if (change.type !== "document" || !change.record.kind.startsWith("x.")) continue;
				const id = change.record.kind.slice(2);
				if (!this.#data.has(id)) continue;
				this.#data.set(id, (changedValue(change) as Data | null) ?? {});
				// A commit's listeners only take notes.
				queueMicrotask(() => this.#tell(id));
			}
		});
		const uncaught = (error: unknown) => {
			const half = this.#whose.getStore();
			if (half !== undefined) return this.#fail(half, error);
			// As Node does.
			console.error(error);
			process.exit(1);
		};
		process.on("uncaughtException", uncaught).on("unhandledRejection", uncaught);
		this.#stop = () => {
			for (const id of [...this.#halves.keys()]) this.stop(id, false);
			unfollow();
			process.off("uncaughtException", uncaught).off("unhandledRejection", uncaught);
		};
	}
	close(): void {
		this.#stop();
	}
	/** The chats go on. */
	ready(): void {
		this.#ready.resolve();
	}
	/** Those that come with tau, for a server without the user's own. */
	async startBuiltIn(): Promise<void> {
		for (const id of Object.keys(BUILT_IN_HALVES)) await this.start({ id, hash: BUILT_IN, at: "" }).catch((error) => console.error(`[tau] extension ${id}:`, error));
	}

	/** Starts one beside the version that runs, and puts it in its place. If it does not start, nothing has changed. */
	async start(version: Version): Promise<void> {
		const { id } = version;
		if (this.#halves.get(id)?.hash === version.hash) return;
		if (!this.#data.has(id)) this.#data.set(id, (await this.#harness.snapshot(docOf(id), BACKGROUND_CONTEXT)) ?? {});
		const builtIn = version.hash === BUILT_IN ? (await BUILT_IN_HALVES[id]!()).default : undefined;
		if (builtIn === undefined) folders.set(pathToFileURL(`${version.at}/`).href, { id, contract: (of) => this.contract(of) });
		const half: Half = { ...version, tools: [], extensions: [], things: [], values: new Map(), methods: new Map(), cleanups: [] };
		try {
			this.#within(half, () => {
				const start = builtIn ?? (load(`${version.at}/server.ts`) as { default?: Start }).default;
				if (typeof start !== "function") throw new Error("server.ts exports no extension: export default extension((tau) => { … })");
				const out: unknown = start(this.#tau(half));
				if (out instanceof Promise) out.catch((error) => this.#fail(half, error));
			});
			this.#free(half);
		} catch (error) {
			this.#clean(half, false);
			throw error;
		}
		const old = this.#halves.get(id);
		this.#halves.set(id, half);
		for (const each of installs(half)) this.#registry.install(each);
		for (const each of old === undefined ? [] : installs(old)) if (!installs(half).some((x) => x.name === each.name)) this.#registry.uninstall(each);
		if (old !== undefined) this.#clean(old, false);
		this.#tell(id);
	}
	stop(id: string, off = true): void {
		const half = this.#halves.get(id);
		if (half === undefined) return;
		this.#halves.delete(id);
		for (const each of installs(half)) this.#registry.uninstall(each);
		this.#clean(half, off);
		this.#tell(id);
	}

	#within<T>(half: Half, f: () => T): T {
		return this.#whose.run(half, () => bounded(f, this.pause));
	}
	#fail(half: Half, error: unknown): void {
		// From a version that is gone.
		if (this.#halves.get(half.id) !== half) return;
		console.error(`[tau] extension ${half.id}:`, error);
		this.failed(half.id, half.hash, words(error));
	}
	#clean(half: Half, off: boolean): void {
		for (const f of half.cleanups.splice(0))
			try {
				this.#within(half, () => f(off));
			} catch (error) {
				console.error(`[tau] extension ${half.id}, while it stopped:`, error);
			}
	}
	/** Two tools of one name would hide each other. */
	#free(half: Half): void {
		const mine = installs(half);
		const theirs = this.#registry.snapshot().installed().filter((each) => !this.#isOf(half.id, each.name));
		for (const { name } of mine) {
			if (mine.filter((each) => each.name === name).length > 1) throw new Error(`It adds ${name} twice`);
			if (theirs.some((each) => each.name === name)) throw new Error(`There is ${name} already`);
		}
		const names = mine.flatMap((each) => (each.tools ?? []).map((tool) => tool.name));
		for (const name of names) {
			if (names.indexOf(name) !== names.lastIndexOf(name)) throw new Error(`It has two tools named ${name}`);
			const other = theirs.find((each) => each.tools?.some((tool) => tool.name === name));
			if (other !== undefined) throw new Error(`There is a tool named ${name} already, from ${other.name.replace(/^x\./, "")}`);
		}
	}
	/** Whether the version that runs of `id` brought durable's extension `name`. */
	#isOf(id: string, name: string): boolean {
		const half = this.#halves.get(id);
		return half !== undefined && installs(half).some((each) => each.name === name);
	}

	#tau(half: Half): Tau {
		const { id } = half;
		const mine = (name: string) => {
			if (owner(name) !== id) throw new Error(`Only ${owner(name)} can have ${name}`);
			return name;
		};
		return {
			add: (to, thing) => {
				const own = (tool: ToolRegistration): ToolRegistration => ({ ...tool, execute: (args, api, context) => this.#within(half, () => tool.execute(args, api, context)) });
				if (to.slot === toolSlot.slot) half.tools.push(own(thing as ToolRegistration));
				else if (to.slot === durableExtensions.slot) {
					const given = thing as Extension;
					half.extensions.push({ ...given, ...(given.tools === undefined ? {} : { tools: given.tools.map(own) }) });
				} else if (SLOTS.includes(to.slot)) half.things.push({ slot: to.slot, thing });
				else throw new Error(`There is no slot ${to.slot} on the server`);
			},
			provide: ({ value }, get) => void half.values.set(mine(value), get as (key?: string) => unknown),
			handle: ({ method }, answer) => void half.methods.set(mine(method), answer as (args: unknown) => unknown),
			keep: (name, initial) => this.#keep(id, name, initial),
			cleanup: (f) => void half.cleanups.push(f),
			ready: this.#ready.promise,
			harness: this.#harness,
		};
	}
	#keep<T>(id: string, name: string, initial: T): Kept<T> {
		const change = async (f: (now: T) => T | void) => {
			await this.#harness.commit(async (tx) => {
				const all = await tx.doc(docOf(id));
				if (!(name in all)) all[name] = structuredClone(initial) as JsonValue;
				const next = f(all[name] as unknown as T);
				if (next !== undefined) all[name] = next as JsonValue;
			}, BACKGROUND_CONTEXT);
		};
		return Object.assign(() => (this.#data.get(id)?.[name] as unknown as T | undefined) ?? initial, { change });
	}

	/** What they have put into one of the server's slots. */
	inside<T>({ slot }: Slot<T>): T[] {
		return [...this.#halves.values()].flatMap((half) =>
			half.things.filter((each) => each.slot === slot).map(({ thing }) => (typeof thing === "function" ? (...args: unknown[]) => this.#within(half, () => thing(...args)) : thing) as T),
		);
	}

	// What the desktop halves see of them

	async call(name: string, args: unknown): Promise<unknown> {
		const half = this.#halves.get(owner(name));
		const answer = half?.methods.get(name);
		if (half === undefined || answer === undefined) throw new Error(`Nobody answers ${name}: ${owner(name)} is off, or has no such method`);
		return await this.#within(half, () => answer(args));
	}
	/** Tells `told` what the value is, now and after each change. */
	watch(name: string, told: (now: unknown) => void): () => void {
		const all = this.#watchers.get(name) ?? new Set();
		this.#watchers.set(name, all.add(told));
		const now = this.value(name);
		this.#said.set(name, JSON.stringify(now));
		told(now);
		return () => {
			all.delete(told);
			if (all.size === 0 && this.#watchers.get(name) === all) this.#watchers.delete(name);
		};
	}
	/** Takes over what was kept elsewhere, if it has nothing of its own. */
	async adopt(id: string, name: string, value: JsonValue): Promise<void> {
		await this.#harness.commit(async (tx) => {
			const all = await tx.doc(docOf(id));
			if (!(name in all)) all[name] = value;
		}, BACKGROUND_CONTEXT);
	}
	/** What `name` is now: `subagents.depth`, or with a key, `widgets.state/3`. */
	value(name: string): unknown {
		const half = this.#halves.get(owner(name));
		const at = name.indexOf("/");
		const key = at < 0 ? undefined : name.slice(at + 1);
		const get = half?.values.get(at < 0 ? name : name.slice(0, at));
		if (half === undefined || get === undefined) return undefined;
		try {
			return this.#within(half, () => get(key));
		} catch (error) {
			this.#fail(half, error);
			return undefined;
		}
	}
	#tell(id: string): void {
		for (const [name, all] of this.#watchers) {
			if (owner(name) !== id) continue;
			const now = this.value(name);
			const said = JSON.stringify(now);
			if (this.#said.get(name) === said) continue;
			this.#said.set(name, said);
			for (const told of [...all]) told(now);
		}
	}
}
