// The user's extensions on this server: what of them is used, their server halves, and what the apps ask about them.
import { type ChildProcess, spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { typesIn } from "../../../extension-host/build.ts";
import { Extensions } from "../../../extension-host/extensions.ts";
import { APP, BUILT_IN, HOST, TAU } from "../../../extension-host/where.ts";
import type { Halves } from "./halves.ts";

export interface ExtensionOptions {
	/** The user's folder. */
	dir: string;
	/** Where versions, packages and the key are kept. */
	state: string;
	/** What `tau ext` needs to reach this server. */
	port: number;
	tokenFile?: string;
	/** Has the server ended when a new version hangs it, once so many questions two seconds apart have had no answer. For
	 * who starts it again by itself. */
	watched?: number;
	/** How long one may go on without a pause, for tests. */
	pause?: number;
}
type Params = Record<string, unknown>;

/** As the apps' (desktop/core/extensions/watch.ts). */
const TRIAL = 10 * 60_000;

export class ServerExtensions {
	readonly #extensions: Extensions;
	readonly #halves: Halves;
	readonly #hung: string;
	readonly #watched: number | undefined;
	#watcher: ChildProcess | undefined;
	#rest: NodeJS.Timeout | undefined;

	/** Before the chats go on, so that they find all they had. */
	static async open(halves: Halves, options: ExtensionOptions): Promise<ServerExtensions> {
		const it = new ServerExtensions(halves, options);
		await it.#start();
		const token = options.tokenFile ?? "";
		writeFileSync(`${options.dir}/README.md`, readFileSync(`${HOST}/README.md`, "utf8").replaceAll("{APP}", APP).replaceAll("{BUILT_IN}", BUILT_IN).replaceAll("{HOST}", HOST).replaceAll("{TYPES}", typesIn(options.state)));
		// Agents' commands find it before any other `tau`, so that `tau ext` is about the server they run on.
		const bin = `${options.dir}/.bin`;
		mkdirSync(bin, { recursive: true });
		writeFileSync(`${bin}/tau`, `#!/bin/sh\n[ "$1" = ext ] || exec '${TAU}' "$@"\nshift\nPORT=${options.port} TOKEN_FILE='${token}' exec '${process.execPath}' --no-warnings '${HOST}/ext.ts' "$@"\n`, { mode: 0o755 });
		process.env.PATH = [bin, ...(process.env.PATH ?? "").split(":").filter((each) => each !== bin)].join(":");
		return it;
	}
	private constructor(halves: Halves, { dir, state, watched, pause }: ExtensionOptions) {
		this.#halves = halves;
		halves.contract = (id) => this.#extensions.folderOf(id);
		halves.failed = (id, hash, why) => this.#extensions.serverFailed(id, hash, why);
		if (pause !== undefined) halves.pause = pause;
		this.#extensions = new Extensions(dir, state, {
			start: async (version, isNew) => {
				if (isNew) this.#watch(version);
				await this.#halves.start(version);
			},
			stop: (id) => this.#halves.stop(id),
		});
		this.#hung = `${state}/hung.json`;
		this.#watched = watched;
	}
	async #start(): Promise<void> {
		let hung: { id: string; hash: string }[] = [];
		if (existsSync(this.#hung)) {
			hung = JSON.parse(readFileSync(this.#hung, "utf8")) as typeof hung;
			rmSync(this.#hung);
		}
		await this.#extensions.start(hung[0]);
	}
	close(): void {
		clearTimeout(this.#rest);
		this.#watcher?.stdin?.end();
	}

	/** Someone outside to notice that the server hangs, for as long as something new runs in it (assets/watch.sh). */
	#watch({ id, hash }: { id: string; hash: string }): void {
		if (this.#watched === undefined) return;
		if (this.#watcher === undefined) {
			const child = spawn("/bin/bash", [`${APP}/assets/watch.sh`, this.#hung, String(this.#watched)], { stdio: ["pipe", "pipe", "ignore"] });
			this.#watcher = child;
			child.stdout.on("data", () => child.stdin.write("!\n"));
			child.stdin.on("error", () => {});
			child.on("error", (error) => console.error("[tau] nobody watches the server:", error));
			child.on("exit", () => this.#watcher === child && (this.#watcher = undefined));
		}
		this.#watcher.stdin?.write(`${JSON.stringify([{ id, hash }])}\n`);
		clearTimeout(this.#rest);
		this.#rest = setTimeout(() => {
			this.#watcher?.stdin?.end();
			this.#watcher = undefined;
		}, TRIAL);
		this.#rest.unref();
	}

	/** One app's. */
	connect(push: (message: Params) => void): { request(method: string, params: Params): Promise<unknown>; close(): void } {
		const extensions = this.#extensions;
		let stop = () => {};
		const watches = new Map<string, () => void>();
		return {
			request: async (method, p) => {
				switch (method) {
					case "extensions.subscribe":
						stop();
						stop = extensions.onChange((offer) => push({ event: "extensions", ...offer }), (p.builds ?? {}) as Params);
						return extensions.offer();
					case "extensions.get":
						return { data: extensions.get(String(p.id), String(p.hash)).toString("base64") };
					case "extensions.report":
						if (p.state !== "running" && p.state !== "off" && p.state !== "failed" && p.state !== "refused") throw new Error("A report says running, off, refused or failed");
						extensions.report(String(p.id), String(p.hash), { state: p.state, ...(p.why === undefined ? {} : { why: String(p.why).slice(0, 2000) }), ...(p.on === undefined ? {} : { on: String(p.on).slice(0, 20) }) });
						return {};
					case "extensions.apply":
						return { applied: await extensions.apply(Array.isArray(p.only) ? p.only.map(String) : undefined) };
					case "extensions.list":
						return { lines: extensions.list() };
					case "extensions.undo":
						return extensions.undo(String(p.id));
					case "extensions.copy":
						return { at: extensions.copy(String(p.id)) };
					case "extensions.turn":
						await extensions.turn(String(p.id), p.on === true);
						return {};
					case "extensions.watch": {
						const value = String(p.value);
						watches.get(value)?.();
						watches.set(value, this.#halves.watch(value, (now) => push({ event: "extensions.value", value, now })));
						return {};
					}
					case "extensions.call":
						return { result: await this.#halves.call(String(p.method), p.args) };
					default:
						throw new Error(`No method ${method}`);
				}
			},
			close: () => {
				stop();
				for (const end of watches.values()) end();
			},
		};
	}
}
