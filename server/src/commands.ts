// What the model reads when a command did not end on its own (docs/command-isolation.md, "What the model reads"): facts
// the server can see, no guesses. durable's bash tool reports any nonzero exit as "Command exited with code N"; tau's
// `afterTool` hook adds what is known about how it ended:
//
// - Killed by a signal: a shell reports a command killed by signal n as exit status 128 + n, and node does the same
//   for the shell itself; "Killed by SIGKILL (exit 137)." in place of the exit code, `signal` in the structured output.
// - The kernel's OOM killer acted in the server's cgroup while the command ran: its `memory.events` oom_kill counter
//   rose. Said as that, `oomKill: true`: in a shared cgroup it need not have been this command's process it killed.
// - Interrupted by a restart: the boot ID the previous server run wrote beside the database, against the machine's
//   now. The machine rebooted, or the tau server restarted.
// - With commands in scopes (src/scopes.ts, --command-scopes), what the call's scope says: killed by the OOM killer,
//   the limit reached and the command's peak; or that systemd-run could not start it.
//
// And how much CPU time a command used, kept in the result's `details` (`cpuMs`) for the model to read beside how long
// it took (src/time.ts). durable runs a command as `<shellPath> -c <command>`; tau's shellPath is a wrapper (`command-
// shell`, below) that runs the real shell, bash or the scope wrapper, as its child, waits for it, and writes what
// `times` says the processes it waited for used, the child and every process that one waited for in turn. What the
// command does inside (`exec`, its own traps) changes nothing; what it leaves running in the background is not
// counted. A command killed with its process group (a timeout, Stop) has no CPU time, only how long it took.
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { constants, tmpdir } from "node:os";
import { basename, join } from "node:path";
import { defineExtension, type Extension, hook, type HookRegistration, type ToolDiagnostic, type ToolExecutionResult, ToolTask } from "@earendil-works/pi-durable";
import { createBashTool, createEditTool, createReadTool, createWriteTool, type BashPrepare, type ImageProcessor } from "@earendil-works/pi-durable/tools";
import type { CommandScopes } from "./scopes.ts";

export type CommandFactsOptions = {
	/** Where this server run's boot ID is kept for the next one: beside the database; none in memory. */
	bootFile?: string;
	/** The machine's boot ID; `TAU_BOOT_ID_PATH` for tests, else the kernel's. */
	bootIdPath?: string;
	/** The server's own cgroup, as `/proc/self/cgroup` names it, and where cgroups are mounted (tests fake both). */
	procCgroup?: string;
	cgroupRoot?: string;
	/** Each command in its own scope (--command-scopes). */
	scopes?: CommandScopes;
	/**
	 * Where the command shell and the CPU times of running commands are kept, each time removed once read: made when the
	 * first command runs, cleared then of what a crashed run left, and removed on close. Default a directory of the
	 * runtime directory named for the database, or of its own without one.
	 */
	dir?: string;
	/** The database, which names the default `dir`. */
	database?: string;
};

const NAMES = new Map(Object.entries(constants.signals).map(([name, number]) => [number, name]));

/** The shell commands run in, as durable's NodeExecutionEnv finds it: bash, else sh. */
function bashPath(): string {
	if (existsSync("/bin/bash")) return "/bin/bash";
	const found = spawnSync("sh", ["-c", "command -v bash"], { encoding: "utf8" }).stdout?.trim();
	return found !== undefined && found.startsWith("/") ? found : "sh";
}

/** A word for sh: quoted. */
function quote(text: string): string {
	return `'${text.replaceAll("'", "'\\''")}'`;
}

const commandShell = (inner: string) => `#!/bin/sh
# tau's command shell (server/src/commands.ts). durable's bash tool runs \`<this> -c <command>\`; this runs the real shell
# as its child and, once it has exited, writes the CPU time used by it and every process it waited for (the second line
# of \`times\`: the children's user and system time) to the file the call named.
cpu=$TAU_CMD_CPU
unset TAU_CMD_CPU
${quote(inner)} "$@"
status=$?
if [ -n "$cpu" ]; then times > "$cpu"; fi
exit $status
`;

/** The CPU time `times` printed (two lines, the shell's own then its children's: `0m1.230s 0m0.040s`), in ms. */
export function parseTimes(text: string): number | undefined {
	const children = text.trim().split("\n")[1];
	if (children === undefined) return undefined;
	const spans = [...children.matchAll(/(\d+)m([\d.]+)s/g)];
	if (spans.length !== 2) return undefined;
	return Math.round(spans.reduce((total, [, minutes, seconds]) => total + Number(minutes) * 60_000 + Number(seconds) * 1000, 0));
}

/** The signal a shell's exit status says killed the command: 128 + n for a signal n. */
export function signalOf(exitCode: number): string | undefined {
	return exitCode > 128 ? NAMES.get(exitCode - 128) : undefined;
}

function read(path: string): string | undefined {
	try {
		return readFileSync(path, "utf8").trim();
	} catch {
		return undefined;
	}
}

/**
 * The file a call's CPU time is written to: `<conversation>-<call>.cpu`, the call ID hashed when it would pass a file
 * name's 255 bytes. Gemini's call IDs carry the thought signature, hundreds of characters.
 */
export function cpuFileName(conversationId: number, callId: string): string {
	const name = `${conversationId}-${callId.replace(/[^\w-]/g, "_")}.cpu`;
	if (name.length <= 200) return name;
	return `${conversationId}-${createHash("sha256").update(callId).digest("hex").slice(0, 32)}.cpu`;
}

export class CommandFacts {
	/** The boot ID the previous server run wrote, if any; undefined in memory or before the first run that kept one. */
	readonly previousBoot: string | undefined;
	readonly boot: string | undefined;
	readonly #events: string | undefined;
	/** The server's unit, as the facts name it: its cgroup's last component (`tau-server.service`). */
	readonly unit: string | undefined;
	/** The OOM kill count when each running call started, by conversation and call. */
	readonly #started = new Map<string, number>();
	readonly scopes: CommandScopes | undefined;
	readonly #options: CommandFactsOptions;
	/** The directory, once the first command made it. */
	#dir: string | undefined;

	constructor(options: CommandFactsOptions = {}) {
		this.scopes = options.scopes;
		this.#options = options;
		this.boot = read(options.bootIdPath ?? process.env.TAU_BOOT_ID_PATH ?? "/proc/sys/kernel/random/boot_id");
		if (options.bootFile !== undefined) {
			this.previousBoot = read(options.bootFile);
			if (this.boot !== undefined) {
				try {
					writeFileSync(options.bootFile, `${this.boot}\n`);
				} catch (error) {
					console.error("[tau] boot ID not kept:", error);
				}
			}
		}
		// cgroup v2: one line, "0::<path>".
		const path = read(options.procCgroup ?? "/proc/self/cgroup")?.split("\n").find((line) => line.startsWith("0::"))?.slice(3);
		if (path !== undefined) {
			this.#events = `${options.cgroupRoot ?? "/sys/fs/cgroup"}${path === "/" ? "" : path}/memory.events`;
			this.unit = basename(path) || undefined;
		}
	}

	/** Processes the OOM killer killed in the server's cgroup so far; undefined where that cannot be read. */
	oomKills(): number | undefined {
		if (this.#events === undefined) return undefined;
		const count = read(this.#events)?.match(/^oom_kill (\d+)$/m)?.[1];
		return count === undefined ? undefined : Number(count);
	}

	/** What durable's NodeExecutionEnv runs commands with: the command shell. */
	get shellPath(): string {
		return join(this.#ready(), "command-shell");
	}

	/** The directory with the command shell in it: made, or put back after a cleaner emptied it (it is tau's own). */
	#ready(): string {
		if (this.#dir === undefined) {
			const base = join(process.env.XDG_RUNTIME_DIR ?? tmpdir(), "tau-commands");
			mkdirSync(base, { recursive: true, mode: 0o700 });
			const { dir, database } = this.#options;
			if (dir === undefined && database === undefined) {
				this.#dir = mkdtempSync(join(base, "memory-"));
			} else {
				this.#dir = dir ?? join(base, createHash("sha256").update(database!).digest("hex").slice(0, 16));
				// What a previous run left: the times of commands it never read.
				rmSync(this.#dir, { recursive: true, force: true });
			}
		}
		const shell = join(this.#dir, "command-shell");
		if (!existsSync(shell)) {
			mkdirSync(this.#dir, { recursive: true, mode: 0o700 });
			writeFileSync(shell, commandShell(this.scopes?.shellPath ?? bashPath()));
			chmodSync(shell, 0o755);
		}
		return this.#dir;
	}

	/** Where a call's CPU time is written. */
	#cpuFile(conversationId: number, callId: string): string {
		return join(this.#ready(), cpuFileName(conversationId, callId));
	}

	/** durable's bash `prepare`: notes the count as the command starts, and names the file for its CPU time. */
	readonly prepare: BashPrepare = async (execution, api, context) => {
		const count = this.oomKills();
		if (count !== undefined) this.#started.set(`${api.conversationId}/${api.callId}`, count);
		const cpu = this.#cpuFile(api.conversationId, api.callId);
		rmSync(cpu, { force: true });
		execution.env.TAU_CMD_CPU = cpu;
		await this.scopes?.prepare(execution, api, context);
	};

	/** The CPU time the call's command used, read once; undefined when it was not written (killed, not run). */
	#cpu(conversationId: number, callId: string): number | undefined {
		const file = this.#cpuFile(conversationId, callId);
		const text = read(file);
		rmSync(file, { force: true });
		return text === undefined ? undefined : parseTimes(text);
	}

	/** The facts of a finished bash call, added to its result. */
	explain(conversationId: number, callId: string, result: ToolExecutionResult): ToolExecutionResult {
		const key = `${conversationId}/${callId}`;
		const started = this.#started.get(key);
		this.#started.delete(key);
		const diagnostics: ToolDiagnostic[] = [...(result.diagnostics ?? [])];
		let structured = result.structuredOutput as Record<string, unknown> | undefined;
		let changed = false;
		const exited = diagnostics.findIndex((diagnostic) => diagnostic.code === "exit_code");
		const exitCode = typeof structured?.exitCode === "number" ? structured.exitCode : Number(/(\d+)$/.exec(diagnostics[exited]?.message ?? "")?.[1] ?? Number.NaN);
		const signal = Number.isInteger(exitCode) ? signalOf(exitCode) : undefined;
		if (signal !== undefined && exited !== -1) {
			diagnostics[exited] = { ...diagnostics[exited]!, message: `Killed by ${signal} (exit ${exitCode}).` };
			if (structured !== undefined) structured = { ...structured, signal };
			changed = true;
		}
		const now = started === undefined ? undefined : this.oomKills();
		if (started !== undefined && now !== undefined && now > started) {
			diagnostics.push({ severity: "error", code: "oom_kill", message: `The kernel's OOM killer acted in ${this.unit ?? "the tau server's cgroup"} while it ran.` });
			if (structured !== undefined) structured = { ...structured, oomKill: true };
			changed = true;
		}
		if (diagnostics.some((diagnostic) => diagnostic.code === "interrupted") && this.previousBoot !== undefined && this.boot !== undefined) {
			const message = this.previousBoot !== this.boot ? "The machine rebooted while this command ran (boot ID changed)." : "The tau server restarted while this command ran.";
			diagnostics.push({ severity: "info", code: "restart", message });
			changed = true;
		}
		if (!changed) return result;
		return { ...result, diagnostics, ...(structured === undefined ? {} : { structuredOutput: structured as never }) };
	}

	/** `explain`, then what the call's scope says, when commands have scopes; with the CPU time in `details`. */
	async finish(conversationId: number, callId: string, result: ToolExecutionResult): Promise<ToolExecutionResult> {
		const explained = this.explain(conversationId, callId, result);
		const finished = this.scopes === undefined ? explained : await this.scopes.finish(conversationId, callId, explained);
		const cpuMs = this.#cpu(conversationId, callId);
		if (cpuMs === undefined) return finished;
		const details = finished.details !== null && typeof finished.details === "object" && !Array.isArray(finished.details) ? finished.details : {};
		return { ...finished, details: { ...details, cpuMs } };
	}

	close(): void {
		if (this.#dir !== undefined) rmSync(this.#dir, { recursive: true, force: true });
		this.#dir = undefined;
	}

	readonly hook: HookRegistration = hook(ToolTask, {
		afterTool: (call, result, api) => (call.name === "bash" ? this.finish(api.conversationId, call.id, result) : undefined),
	});
}

/**
 * durable's coding tools (its `createCodingTools`, under the same extension name, which conversations' agents name), with
 * bash prepared and explained by `facts`.
 */
export function codingTools(images: ImageProcessor, facts: CommandFacts): Extension {
	return defineExtension({
		name: "coding-tools",
		tools: [createReadTool({ images }), createWriteTool(), createEditTool(), createBashTool({ prepare: facts.prepare })],
		hooks: [facts.hook],
	});
}
