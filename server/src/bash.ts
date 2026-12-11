// tau's bash tool: commands that outlive their call (docs/time-sense.md, "Commands that outlive their call").
//
// A call waits for its command 30 seconds at most. One that ends within them returns as durable's bash returns; one still
// running is left running, and the call returns what it has. Its end reaches the conversation later as a report (a
// `tau.command` entry), and so does how it goes, at 8, 16, 32 minutes and so on after it started, past how long nearly
// every command takes. The agent keeps track of nothing; a report wakes it when it is idle. The apps' card shows how
// it goes sooner, at 1, 2 and 4 minutes, without waking anyone (`tau.command-state` entries).
//
// A command is its directory (`tau.commands/<conversation>/<n>/`, beside the database), numbered in its conversation
// from 1: `command`, what it runs; `output`, what it writes, written by the command itself; `pid`, the command shell's
// pid, which leads its process group; `status`, its exit status and CPU time, written by the command shell
// (src/commands.ts) as it exits. How a command ended is read from these files, by whoever looks: the call, the
// watcher, a server after a restart, or the agent, whose commands have the conversation's directory in
// `$TAU_COMMANDS`. No `status` and no process group left: it was killed before its shell could write one.
//
// The watcher is a durable task the call creates as it leaves its command running, background and owned by the
// conversation, so the conversation's Stop leaves it alone, as it leaves a subagent; it reports until the command ends.
// The server looks at the files of the commands being watched once a second and signals the watcher when one has
// ended; after a restart, at once. A command that ends within its call needs none: its result is the call's.
import { type ChildProcess, spawn } from "node:child_process";
import { closeSync, existsSync, mkdirSync, openSync, readdirSync, readFileSync, readSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { BACKGROUND_CONTEXT, type Context } from "@earendil-works/chord/context";
import { bool, num, obj, opt, str } from "@earendil-works/pi-schema";
import { defineSignal, defineTask, defineTool, type Harness, type RunningTask, type TaskId, type TaskRuntime, type ToolExecutionResult, type ToolRegistration } from "@earendil-works/pi-durable";
import { type CommandFacts, parseTimes, signalOf } from "./commands.ts";
import { COMMAND_REPORT_KIND, COMMAND_STATE_KIND } from "./reports.ts";
import { formatDuration } from "./time.ts";

export { COMMAND_REPORT_KIND };

/**
 * How long a call waits for its command, and when it is looked at while it runs: at `firstReportMs` after the start,
 * then doubling. Each look updates the apps' card; from `wakeMs` on, a look is a report to the agent too, which wakes
 * it: a command running that long is unusual (of 6,725 bash calls of 30 s or more on one server, 88% ended within 8
 * minutes and 97% within 16), and worth a look, as a person would take one. A report due waits `graceMs` more, so a
 * command that ends then (a `sleep 480` at 8 minutes) is reported once, ended.
 */
export type CommandTimes = { yieldMs: number; firstReportMs: number; wakeMs: number; graceMs: number; pollMs: number };
export const COMMAND_TIMES: CommandTimes = { yieldMs: 30_000, firstReportMs: 60_000, wakeMs: 8 * 60_000, graceMs: 5000, pollMs: 1000 };

/** When reports wake the agent while a command runs, as said to it: "8, 16, 32 minutes". */
function wakeTimes(times: CommandTimes): string {
	return [1, 2, 4].map((k) => formatDuration(times.wakeMs * k).replace(/^(\d+)m 0s$/, "$1m")).join(", ");
}

/**
 * How many commands a conversation keeps, its newest: an older one's directory goes when a new command starts, once it
 * has ended and been reported. An agent that reads a command's whole output does so at once (of 149 outputs cut short
 * on one server, 4 were read later, each within a command of it), like a terminal's scrollback.
 */
const KEPT_COMMANDS = 5;

/** How many of the output's last lines a report shows, and at most how many bytes of them. */
const REPORT_LINES = 20;
const REPORT_BYTES = 3000;

/** How a command ended, read from its files; `running` while its process group is there without a status. */
export type CommandEnd =
	| { state: "exited"; code: number; cpuMs?: number }
	| { state: "killed"; signal: string; code: number; cpuMs?: number }
	| { state: "lost" }
	| { state: "running" };

/** The command's state from its directory: its status, else whether its process group is still there. */
export function readCommand(dir: string): CommandEnd {
	const status = readStatus(dir);
	if (status !== undefined) return status;
	const pid = Number(read(join(dir, "pid")));
	if (!Number.isInteger(pid) || pid <= 0) return { state: "lost" };
	try {
		process.kill(-pid, 0);
		return { state: "running" };
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === "EPERM") return { state: "running" };
	}
	// The status is written before the shell exits: read again, in case it exited between the two reads.
	return readStatus(dir) ?? { state: "lost" };
}

function readStatus(dir: string): CommandEnd | undefined {
	const text = read(join(dir, "status"));
	if (text === undefined) return undefined;
	const [first, ...rest] = text.split("\n");
	const code = Number(first);
	if (!Number.isInteger(code)) return undefined;
	const cpuMs = parseTimes(rest.join("\n"));
	const signal = signalOf(code);
	const cpu = cpuMs === undefined ? {} : { cpuMs };
	return signal === undefined ? { state: "exited", code, ...cpu } : { state: "killed", signal, code, ...cpu };
}

function read(path: string): string | undefined {
	try {
		return readFileSync(path, "utf8").trim();
	} catch {
		return undefined;
	}
}

/** The output's last lines, at most REPORT_LINES of them and REPORT_BYTES, and whether there was more before them. */
export function outputTail(path: string): { text: string; cut: boolean } {
	let fd: number;
	try {
		fd = openSync(path, "r");
	} catch {
		return { text: "", cut: false };
	}
	try {
		const size = statSync(path).size;
		const length = Math.min(size, REPORT_BYTES * 4);
		const buffer = Buffer.alloc(length);
		readSync(fd, buffer, 0, length, size - length);
		let lines = buffer.toString("utf8").replace(/\n$/, "").split("\n");
		// A line the read began inside of is not whole.
		let cut = size > length;
		if (cut) lines = lines.slice(1);
		if (lines.length > REPORT_LINES) {
			lines = lines.slice(-REPORT_LINES);
			cut = true;
		}
		let text = lines.join("\n");
		if (Buffer.byteLength(text) > REPORT_BYTES) {
			text = text.slice(-REPORT_BYTES);
			text = text.slice(text.indexOf("\n") + 1);
			cut = true;
		}
		return { text, cut };
	} finally {
		closeSync(fd);
	}
}

/** When the output was last written; undefined before there is any. */
function lastOutputAt(path: string): number | undefined {
	try {
		const stat = statSync(path);
		return stat.size === 0 ? undefined : stat.mtimeMs;
	} catch {
		return undefined;
	}
}

const quoteAttribute = (text: string) => text.replaceAll("&", "&amp;").replaceAll('"', "&quot;").replaceAll("<", "&lt;");

/** What a report says, as the model reads it, and its entry's data, as the apps show it. */
export type CommandReportData = {
	callId: string;
	/** Its number in the conversation, its directory's name. */
	number: number;
	command: string;
	pid?: number;
	startedAt: number;
	at: number;
	state: CommandEnd["state"];
	code?: number;
	signal?: string;
	cpuMs?: number;
	/** How long since its last output, while it runs. */
	silentMs?: number;
	tail: string;
	output: string;
	/** Lost: the server started after the command did, so it ran while the server was down. */
	restartedAt?: number;
};

export function reportText(data: CommandReportData): string {
	const ran = formatDuration(data.at - data.startedAt);
	const attributes = [`id="${data.number}"`, `pid="${data.pid ?? "?"}"`, `state="${data.state}"`, `ran="${ran}"`];
	if (data.state === "exited") attributes.push(`code="${data.code}"`);
	if (data.state === "killed") attributes.push(`signal="${data.signal}"`);
	if (data.silentMs !== undefined && data.silentMs >= 10_000) attributes.push(`silent="${formatDuration(data.silentMs)}"`);
	const lines = [`<command ${attributes.join(" ")}>`, `$ ${data.command}`];
	if (data.tail !== "") lines.push(data.tail);
	if (data.state === "running") {
		lines.push(`Still running. Output: ${data.output}. Stop it: kill -- -${data.pid}`);
	} else if (data.state === "lost") {
		const why = data.restartedAt === undefined ? "" : ` The tau server restarted at ${new Date(data.restartedAt).toISOString()} while it ran.`;
		lines.push(`It ended without an exit status: its processes were killed before its shell could write one.${why} Output: ${data.output}`);
	} else {
		lines.push(`Output: ${data.output}`);
	}
	lines.push("</command>");
	return lines.join("\n");
}

/** The server's word to a watcher: the command has ended. Each sleep of the watcher waits on a key of its own (`end-<n>`). */
const Ended = defineSignal({ name: "tau.command-ended", version: 1, schema: obj({}) });

type WatchInput = { dir: string; number: number; callId: string; command: string; startedAt: number };
type WatchState = { phase: "start" } | { phase: "watch"; reports: number; grace?: true };
type WatchRuntime = TaskRuntime<WatchInput, WatchState, null, object>;
type WatchTask = RunningTask<WatchInput, WatchState, null>;

/**
 * The commands of a server: the bash tool, the watchers, and the look once a second at the files of those being watched.
 * `harness` is the open Harness, once there is one.
 */
export class Commands {
	readonly #root: string;
	readonly #facts: CommandFacts;
	readonly #harness: () => Harness;
	readonly #times: CommandTimes;
	readonly #startedAt = Date.now();
	/** Watched commands: their directory, and the key their watcher sleeps on now. */
	readonly #watched = new Map<TaskId, { dir: string; key: string; signalled?: string }>();
	#timer: ReturnType<typeof setInterval> | undefined;
	/** The bash tool and the watchers' task, for the coding tools' extension (src/commands.ts). */
	readonly tool: ToolRegistration;
	readonly task: ReturnType<Commands["watcherTask"]>;

	constructor(options: { dir: string; facts: CommandFacts; harness: () => Harness; times?: Partial<CommandTimes> }) {
		this.#root = options.dir;
		this.#facts = options.facts;
		this.#harness = options.harness;
		this.#times = { ...COMMAND_TIMES, ...options.times };
		this.task = this.watcherTask();
		this.tool = this.#tool();
	}

	/** Watch the commands a previous server run left watched: those that ended meanwhile are reported at once. */
	async start(context: Context = BACKGROUND_CONTEXT): Promise<void> {
		const harness = this.#harness();
		const found = await harness.commit(async (tx) => {
			const watching: { id: TaskId; dir: string; key: string }[] = [];
			let cursor: Parameters<typeof tx.scanTasks>[2];
			do {
				const page = await tx.scanTasks({ kind: WATCHER }, 500, cursor);
				for (const task of page.items) {
					const state = task.state as { status: string; checkpoint?: WatchState };
					if (state.status === "terminal" || state.status === "completing") continue;
					if (state.checkpoint?.phase !== "watch") continue;
					watching.push({ id: task.id, dir: (task.input as WatchInput).dir, key: `end-${state.checkpoint.reports}` });
				}
				cursor = page.next;
			} while (cursor !== undefined);
			return watching;
		}, context);
		for (const { id, dir, key } of found) this.#watch(id, dir, key);
	}

	close(): void {
		if (this.#timer !== undefined) clearInterval(this.#timer);
		this.#timer = undefined;
		this.#watched.clear();
	}

	#watch(id: TaskId, dir: string, key: string): void {
		this.#watched.set(id, { dir, key });
		if (this.#timer === undefined) {
			this.#timer = setInterval(() => this.#look(), this.#times.pollMs);
			this.#timer.unref();
		}
		// Ended already (a restart came between): at once.
		this.#look();
	}

	#unwatch(id: TaskId): void {
		this.#watched.delete(id);
		if (this.#watched.size === 0 && this.#timer !== undefined) {
			clearInterval(this.#timer);
			this.#timer = undefined;
		}
	}

	/** Signal the watchers of the commands that have ended, once per key. */
	#look(): void {
		for (const [id, watched] of this.#watched) {
			if (watched.signalled === watched.key) continue;
			if (readCommand(watched.dir).state === "running") continue;
			watched.signalled = watched.key;
			void this.#harness()
				.signal(id, Ended, watched.key, {}, BACKGROUND_CONTEXT)
				.catch((error) => console.error("[tau] a command's end not signalled:", error));
		}
	}

	/** The next number of each conversation seen since the server started. */
	readonly #next = new Map<number, number>();

	/** A conversation's commands: what its commands find in `$TAU_COMMANDS`. */
	#conversationDir(conversationId: number): string {
		return join(this.#root, String(conversationId));
	}

	/**
	 * A new command's number and directory: the next after the highest there, its directory made to claim it (a
	 * directory is made once, so two commands never share one). The newest are always kept, so the highest never goes
	 * and a number is never given twice.
	 */
	#claim(conversationId: number): { number: number; dir: string } {
		const base = this.#conversationDir(conversationId);
		mkdirSync(base, { recursive: true });
		let number = this.#next.get(conversationId) ?? Math.max(0, ...numbered(base)) + 1;
		for (;;) {
			const dir = join(base, String(number));
			try {
				mkdirSync(dir);
				this.#next.set(conversationId, number + 1);
				this.#prune(base);
				return { number, dir };
			} catch (error) {
				if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
				number++;
			}
		}
	}

	/** The conversation's commands but its newest KEPT_COMMANDS: those that have ended and are not to be reported still. */
	#prune(base: string): void {
		const watched = new Set([...this.#watched.values()].map((each) => each.dir));
		for (const number of numbered(base).sort((a, b) => b - a).slice(KEPT_COMMANDS)) {
			const dir = join(base, String(number));
			if (watched.has(dir) || readCommand(dir).state === "running") continue;
			rmSync(dir, { recursive: true, force: true });
		}
	}

	#tool() {
		const commands = this;
		return defineTool({
			name: "bash",
			description:
				"Execute a bash command in the current working directory. Returns combined stdout and stderr, the last 2000 lines or 50KB; the whole output is kept in a file. A command still running after 30 seconds keeps running: the call returns what it has written so far, and a report of it comes by itself when it ends (and, while it runs, at 8, 16, 32 minutes and so on). Meanwhile you can go on with other work, or end your turn: a report wakes you. There is no timeout. $TAU_COMMANDS has a directory for each command of this chat, numbered: command, output, pid, and status once it has ended; one without status whose process group is gone was killed.",
			parameters: obj({ command: str({ description: "Bash command to execute" }) }, { open: true }),
			structuredOutputSchema: obj(
				{
					output: str({ description: "Combined stdout and stderr: the retained tail, as the model sees it" }),
					truncated: bool({ description: "Whether earlier output was dropped" }),
					fullOutputPath: opt(str({ description: "File with the complete output" })),
					exitCode: opt(num({ description: "The exit code; absent while it runs" })),
					running: opt(bool({ description: "Still running when the call returned" })),
					pid: opt(num({ description: "Its process group, while it runs" })),
				},
				{ open: true },
			),
			outputLimits: { retain: "tail" },
			async execute(args, api, context): Promise<ToolExecutionResult> {
				const cwd = api.env?.cwd ?? process.cwd();
				if (!existsSync(cwd)) throw new Error(`Working directory does not exist: ${cwd}\nCannot execute bash commands.`);
				const execution = { command: args.command, cwd, env: {} as Record<string, string>, inheritEnv: true };
				await commands.#facts.prepare(execution, api, context);
				const { number, dir } = commands.#claim(api.conversationId);
				writeFileSync(join(dir, "command"), `${args.command}\n`);
				const outputPath = join(dir, "output");
				writeFileSync(outputPath, "");
				const startedAt = Date.now();
				const fd = openSync(outputPath, "a");
				let child: ChildProcess;
				try {
					child = spawn(commands.#facts.shellPath, ["-c", execution.command], {
						cwd,
						detached: true,
						env: { ...process.env, ...execution.env, TAU_COMMANDS: commands.#conversationDir(api.conversationId), TAU_CMD_DIR: dir },
						stdio: ["ignore", fd, fd],
					});
				} finally {
					closeSync(fd);
				}
				const exited = new Promise<void>((resolve) => {
					child.once("exit", () => resolve());
					child.once("error", () => resolve());
				});
				const pid = child.pid;
				if (pid !== undefined) writeFileSync(join(dir, "pid"), `${pid}\n`);
				const tail = new OutputTail(outputPath, (text) => api.output(text));
				const aborted = new Promise<void>((resolve) => {
					if (context.abortSignal?.aborted) resolve();
					context.abortSignal?.addEventListener("abort", () => resolve(), { once: true });
				});
				let timer: ReturnType<typeof setTimeout> | undefined;
				const yielded = new Promise<void>((resolve) => {
					timer = setTimeout(resolve, commands.#times.yieldMs);
				});
				const first = await Promise.race([exited.then(() => "exited" as const), aborted.then(() => "aborted" as const), yielded.then(() => "yielded" as const)]);
				clearTimeout(timer);
				if (first === "aborted") {
					// Stop: the command is what the agent is doing, and goes with it, as with durable's bash.
					if (pid !== undefined) killGroup(pid);
					await exited;
					tail.close();
					throw new Error("Command aborted");
				}
				tail.close();
				const retained = api.retainedOutput();
				const full: { fullOutputPath?: string } = retained.truncated ? { fullOutputPath: outputPath } : {};
				if (retained.truncated) api.diagnostic({ severity: "info", code: "full_output", message: `Full output: ${outputPath}` });
				if (first === "yielded") {
					child.unref();
					child.removeAllListeners();
					// Its watcher, before the result: a crash between the two leaves a call interrupted and a command watched.
					const input: WatchInput = { dir, number, callId: api.callId, command: args.command, startedAt };
					await api.commit((tx) => tx.createTask(commands.task, input, { ownership: { kind: "conversation" }, background: true }), context);
					api.diagnostic({
						severity: "info",
						code: "running",
						message: `Still running after ${formatDuration(commands.#times.yieldMs)}, and left running: command ${number}, pid ${pid} (its process group). Its output goes to ${outputPath}. A report of it comes when it ends, and while it runs at ${wakeTimes(commands.#times)} and so on; you can go on, or end your turn, and a report wakes you. Stop it: kill -- -${pid}`,
					});
					return { structuredOutput: { output: retained.text, truncated: retained.truncated, ...full, running: true, ...(pid === undefined ? {} : { pid }) } };
				}
				const end = readCommand(dir);
				// A shell that could not start, or killed before it wrote a status: as durable's bash says a signal's end.
				const exitCode = end.state === "exited" || end.state === "killed" ? end.code : (child.exitCode ?? (child.signalCode === null ? 1 : 128 + signalNumber(child.signalCode)));
				const cpu = end.state === "exited" || end.state === "killed" ? end.cpuMs : undefined;
				const structuredOutput = { output: retained.text, truncated: retained.truncated, ...full, exitCode };
				const details = cpu === undefined ? {} : { details: { cpuMs: cpu } };
				if (exitCode === 0) return { structuredOutput, ...details };
				return { structuredOutput, ...details, isError: true, diagnostics: [{ severity: "error", code: "exit_code", message: `Command exited with code ${exitCode}` }] };
			},
		});
	}

	/** The watcher's task (public for its type only). */
	watcherTask() {
		const commands = this;
		return defineTask<WatchInput, WatchState, null>({
			name: WATCHER,
			version: 1,
			initial: () => ({ phase: "start" }),
			phases: {
				start: (task, runtime, context) => commands.#sleep(task, runtime, context, 0),
				watch: async (task, runtime, context) => {
					const { reports, grace } = task.state.checkpoint as Extract<WatchState, { phase: "watch" }>;
					const end = readCommand(task.input.dir);
					// Only the card's, while it is not yet unusual: its state, and nothing to the agent.
					const wakes = commands.#times.firstReportMs * 2 ** reports >= commands.#times.wakeMs;
					if (end.state === "running" && !wakes) {
						const data = commands.#report(task.input, end);
						const conversation = await runtime.conversation(runtime.conversationId, context);
						const state = { type: "write", entry: { kind: COMMAND_STATE_KIND, data }, requestId: `command-state:${task.id}:${reports}` } as const;
						await commands.#sleep(task, runtime, context, reports + 1, async (tx) => {
							await conversation?.admit(tx, state);
						});
						return;
					}
					if (end.state === "running" && grace !== true) {
						// A report due: a little longer first, in case it is the end that comes.
						const key = `end-${reports}-grace`;
						commands.#watch(task.id, task.input.dir, key);
						await runtime.commit(() => ({ status: "sleeping", signals: [Ended.key(key)], until: Date.now() + commands.#times.graceMs, checkpoint: { phase: "watch", reports, grace: true } }), context);
						return;
					}
					const data = commands.#report(task.input, end);
					const conversation = await runtime.conversation(runtime.conversationId, context);
					// For the apps' card, at once; for the model, at its next step. A commit each, as a commit places one
					// submission; the state first, under a request ID of its own, so a rerun of this phase writes it once.
					const event = end.state === "running" ? String(reports) : "end";
					const state = { type: "write", entry: { kind: COMMAND_STATE_KIND, data }, requestId: `command-state:${task.id}:${event}` } as const;
					await runtime.commit(async (tx) => {
						await conversation?.admit(tx, state);
						return undefined;
					}, context);
					const report = { type: "input", content: reportText(data), ...REPORT_INPUT, entry: { kind: COMMAND_REPORT_KIND, data }, requestId: `command:${task.id}:${event}` } as const;
					if (end.state !== "running") {
						commands.#unwatch(task.id);
						await runtime.commit(async (tx) => {
							await conversation?.admit(tx, report);
							return { status: "terminal", outcome: { status: "completed", result: null } };
						}, context);
						return;
					}
					await commands.#sleep(task, runtime, context, reports + 1, async (tx) => {
						await conversation?.admit(tx, report);
					});
				},
			},
			// The conversation is gone: so is its command.
			abort: async (task, runtime, context) => {
				commands.#unwatch(task.id);
				const pid = Number(read(join(task.input.dir, "pid")));
				if (readCommand(task.input.dir).state === "running" && Number.isInteger(pid)) killGroup(pid);
				await runtime.commit(() => ({ status: "terminal", outcome: { status: "aborted" } }), context);
			},
		});
	}

	/**
	 * Sleep until the command ends or the next report is due: the first at `firstReportMs` after its start, then
	 * doubling, the next one still ahead (a server down for a while skips those it missed). `before` goes in the same
	 * commit: the report of this wake.
	 */
	async #sleep(task: WatchTask, runtime: WatchRuntime, context: Context, reports: number, before?: (tx: Parameters<Parameters<WatchRuntime["commit"]>[0]>[0]) => Promise<void>): Promise<void> {
		const { startedAt, dir } = task.input;
		let next = reports;
		while (startedAt + this.#times.firstReportMs * 2 ** next <= Date.now()) next++;
		// A key for each sleep: one a deadline ended is expired for good.
		const key = `end-${next}`;
		this.#watch(task.id, dir, key);
		await runtime.commit(async (tx) => {
			await before?.(tx);
			return { status: "sleeping", signals: [Ended.key(key)], until: startedAt + this.#times.firstReportMs * 2 ** next, checkpoint: { phase: "watch", reports: next } };
		}, context);
	}

	/** A report of the command now. */
	#report(input: WatchInput, end: CommandEnd): CommandReportData {
		const output = join(input.dir, "output");
		const at = Date.now();
		const { text } = outputTail(output);
		const pid = Number(read(join(input.dir, "pid")));
		const last = lastOutputAt(output);
		return {
			callId: input.callId,
			number: input.number,
			command: input.command,
			...(Number.isInteger(pid) ? { pid } : {}),
			startedAt: input.startedAt,
			at,
			state: end.state,
			...(end.state === "exited" || end.state === "killed" ? { code: end.code, ...(end.cpuMs === undefined ? {} : { cpuMs: end.cpuMs }) } : {}),
			...(end.state === "killed" ? { signal: end.signal } : {}),
			...(end.state === "running" ? { silentMs: at - (last ?? input.startedAt) } : {}),
			...(end.state === "lost" && this.#startedAt > input.startedAt ? { restartedAt: this.#startedAt } : {}),
			tail: text,
			output,
		};
	}
}

const WATCHER = "tau.command-watch";

/** The numbers of a conversation's command directories. */
function numbered(base: string): number[] {
	return readdirSync(base).filter((name) => /^\d+$/.test(name)).map(Number);
}

/** As a subagent's report: read at the agent's next step, or starting a turn when it is idle, and kept through Stop. */
const REPORT_INPUT = { whenBusy: "steer", onAbort: "keep" } as const;

const SIGNALS: Record<string, number> = { SIGHUP: 1, SIGINT: 2, SIGQUIT: 3, SIGKILL: 9, SIGTERM: 15 };
function signalNumber(signal: string): number {
	return SIGNALS[signal] ?? 0;
}

/** SIGKILL to the command's process group, as durable's bash kills a command on abort. */
function killGroup(pid: number): void {
	try {
		process.kill(-pid, "SIGKILL");
	} catch {
		try {
			process.kill(pid, "SIGKILL");
		} catch {}
	}
}

/** The output file as it grows, to the call's output: read every 100 ms while the call waits, and once more at its end. */
class OutputTail {
	readonly #path: string;
	readonly #emit: (text: string) => void;
	readonly #decoder = new TextDecoder("utf-8");
	readonly #timer: ReturnType<typeof setInterval>;
	#offset = 0;

	constructor(path: string, emit: (text: string) => void) {
		this.#path = path;
		this.#emit = emit;
		this.#timer = setInterval(() => this.#read(), 100);
	}

	#read(final = false): void {
		let fd: number;
		try {
			fd = openSync(this.#path, "r");
		} catch {
			return;
		}
		try {
			const buffer = Buffer.alloc(64 * 1024);
			for (;;) {
				const read = readSync(fd, buffer, 0, buffer.length, this.#offset);
				if (read === 0) break;
				this.#offset += read;
				const text = this.#decoder.decode(buffer.subarray(0, read), { stream: true });
				if (text !== "") this.#emit(text);
			}
			if (final) {
				const rest = this.#decoder.decode();
				if (rest !== "") this.#emit(rest);
			}
		} finally {
			closeSync(fd);
		}
	}

	close(): void {
		clearInterval(this.#timer);
		this.#read(true);
	}
}

