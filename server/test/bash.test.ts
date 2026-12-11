// Commands that outlive their call (src/bash.ts, docs/time-sense.md): with short times, a call waits 0.3 s for its
// command, its card's state is written at 0.6 s after it started, then doubling, and from 1.2 s these are reports that
// wake the agent too, each 0.2 s later in case the command ends then.
import assert from "node:assert/strict";
import { type ChildProcess, spawn } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, test } from "node:test";
import { ConversationReplica, type Entry, TauClient } from "../src/client.ts";
import { type CommandReportData, COMMAND_REPORT_KIND } from "../src/bash.ts";
import { COMMAND_STATE_KIND } from "../src/reports.ts";
import { type Host, openHost } from "../src/host.ts";
import { type Server, serve } from "../src/server.ts";

const TIMES = { yieldMs: 300, firstReportMs: 600, wakeMs: 1200, graceMs: 200, pollMs: 50 };
const MAIN = join(import.meta.dirname, "..", "src", "main.ts");

function until(replica: ConversationReplica, predicate: () => boolean, timeoutMs = 20_000): Promise<void> {
	if (predicate()) return Promise.resolve();
	return new Promise((resolve, reject) => {
		const timer = setTimeout(() => {
			stop();
			reject(new Error(`timed out: ${JSON.stringify(replica.ordered().map((entry) => entry.kind))}`));
		}, timeoutMs);
		const stop = replica.onChange(() => {
			if (!predicate()) return;
			clearTimeout(timer);
			stop();
			resolve();
		});
	});
}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const results = (replica: ConversationReplica) => replica.ordered().filter((entry) => entry.kind === "pi.tool-result");
const reports = (replica: ConversationReplica) => replica.ordered().filter((entry) => entry.kind === COMMAND_REPORT_KIND);
const data = (entry: Entry) => entry.data as CommandReportData;
const text = (entry: Entry | undefined) => ((entry?.model as { content: string | { type: string; text?: string }[] }[] | undefined)?.[0]?.content ?? []);
const textOf = (entry: Entry | undefined) => {
	const content = text(entry);
	return typeof content === "string" ? content : content.map((part) => part.text ?? "").join("\n");
};
const idle = (replica: ConversationReplica) => (replica.docs["pi.live"] as { run?: unknown } | undefined)?.run === undefined;
const structured = (entry: Entry) => (entry.data as { structuredOutput?: Record<string, unknown> } | undefined)?.structuredOutput ?? ((entry.model as { details?: unknown }[] | undefined)?.[0] as never);

async function chat(client: TauClient): Promise<ConversationReplica> {
	const { dialog } = await client.request("conversation.create", { agent: { model: { provider: "dev", modelId: "echo" } } });
	const replica = new ConversationReplica(dialog.conversation.id);
	await replica.sync(client);
	return replica;
}

async function send(client: TauClient, replica: ConversationReplica, content: string): Promise<void> {
	await client.request("conversation.submit", { conversationId: replica.id, requestId: `${content}-${Math.random()}`, content });
}

/** Sends `content` and waits for its call's result. */
async function call(client: TauClient, replica: ConversationReplica, content: string): Promise<Entry> {
	const before = results(replica).length;
	await send(client, replica, content);
	await until(replica, () => results(replica).length > before);
	return results(replica).at(-1)!;
}

/** The pid a call that returned early says its command has. */
function pidOf(result: Entry): number {
	const pid = Number(/pid (\d+) \(its process group\)/.exec(textOf(result))?.[1]);
	assert.ok(pid > 0, textOf(result));
	return pid;
}

function alive(pid: number): boolean {
	try {
		process.kill(-pid, 0);
		return true;
	} catch {
		return false;
	}
}

describe("bash: commands that outlive their call", () => {
	let host: Host;
	let server: Server;
	let client: TauClient;
	before(async () => {
		host = await openHost({ devTokensPerSecond: 4_000, cwd: tmpdir(), commandTimes: TIMES });
		server = await serve(host);
		client = await TauClient.connect(server.url);
	});
	after(async () => {
		await client.close();
		await server.close();
		await host.close();
	});

	test("a command that ends within the call returns as before, with its CPU time, and nothing is reported after", async () => {
		const replica = await chat(client);
		const result = await call(client, replica, "$ echo hello; exit 3");
		assert.match(textOf(result), /hello/);
		assert.match(textOf(result), /Command exited with code 3/);
		assert.doesNotMatch(textOf(result), /Still running/);
		await until(replica, () => idle(replica));
		await wait(TIMES.firstReportMs + 300);
		assert.deepEqual(reports(replica), []);
	});

	test("one still running when the call stops waiting: the call returns what it has, and the end is reported, waking the agent", async () => {
		const replica = await chat(client);
		const result = await call(client, replica, "$ echo started; sleep 0.5; echo done; exit 4");
		assert.match(textOf(result), /started/);
		assert.match(textOf(result), /Still running after 0\.3s, and left running: command 1, pid \d+ \(its process group\)/);
		await until(replica, () => reports(replica).some((entry) => data(entry).state !== "running"));
		const end = reports(replica).at(-1)!;
		assert.equal(data(end).state, "exited");
		assert.equal(data(end).code, 4);
		assert.equal(typeof data(end).cpuMs, "number");
		assert.match(textOf(end), /^<command id="1" pid="\d+" state="exited" ran="0\.\ds" code="4">\n\$ echo started; sleep 0\.5; echo done; exit 4\nstarted\ndone\nOutput: \S+\/1\/output\n/);
		// It woke the agent: an answer after it.
		await until(replica, () => replica.ordered().at(-1)?.kind === "pi.assistant" && idle(replica));
	});

	test("while it runs: its card's state at doubling times, a report to the agent only from the time a command is unusual; then its end", async () => {
		const replica = await chat(client);
		await call(client, replica, "$ for i in 1 2 3 4 5 6 7 8 9 10 11; do echo tick $i; sleep 0.2; done");
		await until(replica, () => reports(replica).some((entry) => data(entry).state === "exited"));
		const all = reports(replica).map(data);
		// One report while it ran, at 1.4 s (due at 1.2 s); it ends at about 2.2 s, before the next at 2.6 s.
		assert.deepEqual(all.map((each) => each.state), ["running", "exited"], JSON.stringify(all.map((each) => [each.state, each.at - each.startedAt])));
		assert.ok(all[0]!.at - all[0]!.startedAt >= 1400);
		assert.match(all[0]!.tail, /tick \d/);
		assert.equal(all[1]!.code, 0);
		// The card's: at 0.6 s too, which woke no one.
		const states = replica.ordered().filter((entry) => entry.kind === COMMAND_STATE_KIND).map((entry) => entry.data as CommandReportData);
		assert.deepEqual(states.map((each) => each.state), ["running", "running", "exited"]);
		assert.ok(states[0]!.at - states[0]!.startedAt < 1000);
	});

	test("each command is numbered in its chat, its directory in $TAU_COMMANDS: what runs is listed with plain shell", async () => {
		const replica = await chat(client);
		await call(client, replica, "$ true");
		const running = await call(client, replica, "$ sleep 30");
		const pid = pidOf(running);
		assert.match(textOf(running), /command 2,/);
		await until(replica, () => idle(replica));
		const list = await call(client, replica, `$ for d in "$TAU_COMMANDS"/*/; do [ -e "$d/status" ] && continue; kill -0 -"$(cat "$d/pid")" 2>/dev/null || continue; echo "$(basename "$d") $(cat "$d/pid") $(cat "$d/command")"; done`);
		// It, and the loop itself, command 3, running as it looks.
		assert.match(textOf(list), new RegExp(`^2 ${pid} sleep 30\n3 \\d+ for d in`));
		const files = await call(client, replica, '$ ls "$TAU_COMMANDS"/1; cat "$TAU_COMMANDS"/1/status | head -1');
		assert.match(textOf(files), /^command\noutput\npid\nstatus\n0\n/);
		process.kill(-pid, "SIGKILL");
	});

	test("a chat keeps its newest five commands, and older ones that still run", async () => {
		const replica = await chat(client);
		const running = await call(client, replica, "$ sleep 30");
		const pid = pidOf(running);
		await until(replica, () => idle(replica));
		for (let i = 0; i < 6; i++) await call(client, replica, `$ echo ${i}`);
		await until(replica, () => idle(replica));
		const listed = await call(client, replica, '$ ls "$TAU_COMMANDS" | sort -n | tr "\\n" " "');
		// Command 1 runs on; 2 and 3 have gone for 4 to 8, the listing itself the eighth.
		assert.equal(textOf(listed).trim(), "1 4 5 6 7 8");
		process.kill(-pid, "SIGKILL");
	});

	test("a command that ends just after a report is due is reported once, ended; every report has its card's state, written at once", async () => {
		const replica = await chat(client);
		await call(client, replica, "$ sleep 1.25");
		await until(replica, () => reports(replica).length === 1 && idle(replica));
		assert.deepEqual(reports(replica).map((entry) => data(entry).state), ["exited"]);
		const states = replica.ordered().filter((entry) => entry.kind === COMMAND_STATE_KIND);
		assert.deepEqual(states.map((entry) => (entry.data as CommandReportData).state), ["running", "exited"]);
		assert.equal(states[0]!.model, undefined);
	});

	test("Stop while the call still waits: the command goes with it, and is not reported", async () => {
		const replica = await chat(client);
		await send(client, replica, "$ echo $$ > /tmp/tau-stop-$PPID.pid; sleep 30");
		await until(replica, () => (replica.docs["pi.live"] as { tools?: unknown[] } | undefined)?.tools?.length === 1);
		await wait(100);
		await client.request("conversation.abort", { conversationId: replica.id });
		await until(replica, () => results(replica).length === 1 && idle(replica));
		assert.match(textOf(results(replica)[0]), /aborted/i);
		await wait(TIMES.firstReportMs + 300);
		assert.deepEqual(reports(replica), []);
	});

	test("Stop after the call returned: the command runs on and reports its end, as a subagent goes on when its leader is stopped", async () => {
		const replica = await chat(client);
		const result = await call(client, replica, "$ sleep 1.2; echo finished");
		const pid = pidOf(result);
		await client.request("conversation.abort", { conversationId: replica.id });
		assert.ok(alive(pid));
		await until(replica, () => reports(replica).some((entry) => data(entry).state === "exited"));
		assert.match(data(reports(replica).at(-1)!).tail, /finished/);
	});

	test("killed by the agent with its process group: the report says by what", async () => {
		const replica = await chat(client);
		const result = await call(client, replica, "$ sleep 30");
		const pid = pidOf(result);
		await until(replica, () => idle(replica));
		await call(client, replica, `$ kill -- -${pid}`);
		await until(replica, () => reports(replica).some((entry) => data(entry).state !== "running"));
		const end = data(reports(replica).find((entry) => data(entry).state !== "running")!);
		assert.equal(end.state, "killed");
		assert.equal(end.signal, "SIGTERM");
		assert.ok(!alive(pid));
	});

	test("a report is not the user's: while the agent works it waits for its next step, as an entry of its own kind, kept through Stop", async () => {
		const replica = await chat(client);
		await call(client, replica, "$ sleep 0.4");
		// Busy writing a long answer when the report comes.
		await send(client, replica, "!doc 400");
		const queued = () => (replica.docs["pi.inbox"] as { items?: { entry?: { kind?: string } }[] } | undefined)?.items?.some((item) => item.entry?.kind === COMMAND_REPORT_KIND) === true;
		await until(replica, queued);
		await client.request("conversation.abort", { conversationId: replica.id });
		await until(replica, () => idle(replica));
		await wait(200);
		assert.ok(queued(), "kept through Stop");
		assert.deepEqual(reports(replica), []);
		// The next message places it, before itself.
		await send(client, replica, "next");
		await until(replica, () => reports(replica).length === 1 && idle(replica));
		const kinds = replica.ordered().map((entry) => entry.kind);
		assert.deepEqual(kinds.slice(kinds.indexOf(COMMAND_REPORT_KIND)), [COMMAND_REPORT_KIND, "pi.user", "pi.assistant"]);
	});
});

describe("bash: commands across a restart of the server", () => {
	const dir = mkdtempSync(join(tmpdir(), "tau-bash-"));
	after(() => rmSync(dir, { recursive: true, force: true }));

	function launch(database: string, port: number): ChildProcess {
		return spawn(process.execPath, ["--no-warnings", MAIN, "--db", database, "--port", String(port), "--dev-tps", "2000", "--cwd", dir], {
			stdio: ["ignore", "pipe", "inherit"],
			env: { ...process.env, TAU_COMMAND_TIMES: JSON.stringify({ ...TIMES, firstReportMs: 60_000 }) },
		});
	}

	async function listening(child: ChildProcess): Promise<string> {
		return new Promise((resolve, reject) => {
			let seen = "";
			child.stdout!.on("data", (chunk) => {
				seen += String(chunk);
				const url = /(ws:\/\/\S+)/.exec(seen)?.[1];
				if (url !== undefined) resolve(url);
			});
			child.once("exit", (code) => reject(new Error(`exited ${code}: ${seen}`)));
		});
	}

	async function stop(child: ChildProcess): Promise<void> {
		const exited = new Promise((resolve) => child.once("exit", resolve));
		child.kill("SIGKILL");
		await exited;
	}

	test("one that ended while the server was down is reported once it is back; one killed meanwhile, as lost", async () => {
		const database = join(dir, "tau.db");
		let server = launch(database, 47_911);
		let client = await TauClient.connect(await listening(server));
		const replica = await chat(client);
		// A command that outlives this server (its own process group): it ends while the server is down.
		const ends = await call(client, replica, "$ sleep 1; echo outlived");
		// One killed while the server is down: lost, without a status.
		const killed = await call(client, replica, "$ sleep 30");
		const killedPid = pidOf(killed);
		pidOf(ends);
		await until(replica, () => idle(replica));
		await client.close();
		await stop(server);
		process.kill(-killedPid, "SIGKILL");
		await wait(1200);
		assert.ok(existsSync(join(database.replace(/\.db$/, ".commands"), String(replica.id))));
		server = launch(database, 47_912);
		client = await TauClient.connect(await listening(server));
		const again = new ConversationReplica(replica.id);
		await again.sync(client);
		await until(again, () => reports(again).filter((entry) => data(entry).state !== "running").length === 2);
		const ended = reports(again).map(data);
		const outlived = ended.find((each) => each.state === "exited")!;
		assert.equal(outlived.code, 0);
		assert.match(outlived.tail, /outlived/);
		const lost = ended.find((each) => each.state === "lost")!;
		assert.ok(lost.restartedAt !== undefined);
		assert.match(textOf(reports(again).find((entry) => data(entry).state === "lost")), /It ended without an exit status.*The tau server restarted at/);
		await client.close();
		await stop(server);
	});
});
