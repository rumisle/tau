import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, test } from "node:test";
import { ConversationReplica, type Entry, TauClient } from "../src/client.ts";
import { type Host, openHost } from "../src/host.ts";
import { type Server, serve } from "../src/server.ts";
import { SUBAGENT_REPORT_KIND } from "../src/reports.ts";

// The names it imports are found once the server is loaded.
const { failureNote } = await import("../../extensions/subagents/subagent.server.ts");

const MAIN = join(import.meta.dirname, "..", "src", "main.ts");

function until(replica: ConversationReplica, predicate: () => boolean, timeoutMs = 15_000): Promise<void> {
	if (predicate()) return Promise.resolve();
	return new Promise((resolve, reject) => {
		const timer = setTimeout(() => {
			stop();
			reject(new Error("timed out"));
		}, timeoutMs);
		const stop = replica.onChange(() => {
			if (!predicate()) return;
			clearTimeout(timer);
			stop();
			resolve();
		});
	});
}

const idle = (replica: ConversationReplica) => (replica.docs["pi.live"] as { run?: unknown } | undefined)?.run === undefined;

function userText(entry: Entry): string {
	const content = (entry.model as { content: string | { type: string; text?: string }[] }[] | undefined)?.[0]?.content;
	return typeof content === "string" ? content : (content ?? []).map((part) => part.text ?? "").join("");
}

/** The reports of a subagent in its leader: `<subagent name="…" status="…">` messages, placed as their own kind. */
function reports(leader: ConversationReplica, status?: "answered" | "failed"): string[] {
	return leader
		.ordered()
		.filter((entry) => entry.kind === SUBAGENT_REPORT_KIND)
		.map(userText)
		.filter((text) => text.startsWith("<subagent ") && (status === undefined || text.includes(`status="${status}"`)));
}

/** A leader that started the subagent `name`, and the subagent's conversation, both subscribed. */
async function started(client: TauClient, name: string, task: string): Promise<{ leader: ConversationReplica; child: ConversationReplica }> {
	const { dialog } = await client.request("conversation.create", {});
	const leader = new ConversationReplica(dialog.conversation.id);
	await leader.sync(client);
	await client.request("conversation.submit", { conversationId: leader.id, requestId: `spawn-${name}`, content: `& ${name}: ${task}` });
	let childId: number | undefined;
	await until(leader, () => {
		const result = leader.ordered().find((entry) => entry.kind === "pi.tool-result");
		childId = (result?.model as { details?: { conversationId?: number } }[] | undefined)?.[0]?.details?.conversationId;
		return childId !== undefined;
	});
	const child = new ConversationReplica(childId!);
	await child.sync(client);
	return { leader, child };
}

/** The text of each tool result in a conversation. */
function toolResults(replica: ConversationReplica): string[] {
	return replica
		.ordered()
		.filter((entry) => entry.kind === "pi.tool-result")
		.map((entry) => ((entry.model as { content: { type: string; text?: string }[] }[])[0]!.content ?? []).map((part) => part.text ?? "").join(""));
}

async function send(client: TauClient, replica: ConversationReplica, content: string, requestId: string, whenBusy?: "steer" | "followUp"): Promise<void> {
	await client.request("conversation.submit", { conversationId: replica.id, requestId, content, ...(whenBusy === undefined ? {} : { whenBusy }) });
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 1_500));

describe("subagent reports", () => {
	let host: Host;
	let server: Server;
	let client: TauClient;
	before(async () => {
		host = await openHost({ devTokensPerSecond: 2_000, cwd: tmpdir() });
		server = await serve(host);
		client = await TauClient.connect(server.url);
	});
	after(async () => {
		await client.close();
		await server.close();
		await host.close();
	});

	test("every run that answers reports to the leader, also one the user starts in the subagent's chat", async () => {
		const { leader, child } = await started(client, "helper", "first task");
		await until(leader, () => reports(leader, "answered").length === 1);
		assert.match(reports(leader)[0]!, /^<subagent name="helper" conversation="\d+" status="answered" then="idle until sent a message">\nYou said: first task/);
		await until(child, () => idle(child));
		// The user follows up in the subagent's own chat: its answer goes to the leader too.
		await send(client, child, "a question from the user", "user-1");
		await until(leader, () => reports(leader, "answered").length === 2);
		assert.match(reports(leader)[1]!, /You said: a question from the user/);
		await until(leader, () => idle(leader) && idle(child));
		await settle();
		assert.equal(reports(leader).length, 2, "each run once");
	});

	test("a steer joins the subagent's run, and its answer is reported once", async () => {
		const { leader, child } = await started(client, "worker", "$ sleep 2 && echo slept");
		await until(child, () => !idle(child));
		await send(client, child, "steer this way", "steer-1", "steer");
		await until(leader, () => reports(leader, "answered").length >= 1, 20_000);
		await until(leader, () => idle(leader) && idle(child), 20_000);
		await settle();
		const answered = reports(leader, "answered");
		assert.equal(answered.length, 1, answered.join("\n---\n"));
		assert.match(answered[0]!, /You said: steer this way/);
	});

	test("a failed run sends the leader a short note; a stopped one sends nothing", async () => {
		const { leader, child } = await started(client, "fragile", "hello");
		await until(leader, () => reports(leader, "answered").length === 1);
		await until(child, () => idle(child));
		await send(client, child, "!fatal broken", "fatal-1");
		await until(leader, () => reports(leader, "failed").length === 1);
		assert.match(reports(leader, "failed")[0]!, /fragile failed: the model failed \(401: invalid x-api-key\)\./);
		// Stopped while it works: no report, no note.
		await send(client, child, "$ sleep 5", "sleep-1");
		await until(child, () => !idle(child));
		await client.request("conversation.abort", { conversationId: child.id });
		await until(child, () => idle(child));
		await settle();
		assert.equal(reports(leader).length, 2, reports(leader).join("\n---\n"));
		assert.equal((child.docs["pi.live"] as { runFailure?: { reason: string } }).runFailure?.reason, "aborted");
	});

	test("a report that waits for the leader's step is kept through the leader's Stop, and the leader's next run reads it", async () => {
		const { leader, child } = await started(client, "slow", "$ sleep 2 && echo finished");
		await until(leader, () => idle(leader));
		// The leader works in a long command when the answer comes: the report waits in its queue, as a steer.
		await send(client, leader, "$ sleep 8", "leader-sleep");
		await until(leader, () => !idle(leader));
		const inbox = () => (leader.docs["pi.inbox"] as { items?: unknown[] } | undefined)?.items?.length ?? 0;
		await until(leader, () => inbox() === 1, 20_000);
		await client.request("conversation.abort", { conversationId: leader.id });
		await until(leader, () => idle(leader));
		await settle();
		assert.equal(inbox(), 1, "the Stop left the report queued");
		assert.equal(reports(leader).length, 0, "not placed yet: the Stop starts no run");
		await send(client, leader, "go on", "leader-next");
		await until(leader, () => reports(leader, "answered").length === 1 && idle(leader), 20_000);
		assert.match(reports(leader)[0]!, /finished/);
		await until(child, () => idle(child));
	});

	test("a send switches a subagent's model and effort, with or without a message, also while it works", async () => {
		const { leader, child } = await started(client, "switcher", "first");
		await until(leader, () => reports(leader, "answered").length === 1 && idle(leader) && idle(child));
		const call = async (args: object, requestId: string) => {
			const before = toolResults(leader).length;
			await send(client, leader, `!tool subagent ${JSON.stringify(args)}`, requestId);
			await until(leader, () => toolResults(leader).length > before && idle(leader));
			return toolResults(leader).at(-1)!;
		};
		const answeredBy = () => (child.ordered().findLast((entry) => entry.kind === "pi.assistant")?.model as { model: string }[])[0]!.model;

		// Without a message: nothing runs, the next request does on what it switched to.
		assert.equal(await call({ action: "send", name: "switcher", model: "dev/parrot", thinking: "high" }, "switch-1"), "switcher runs on dev/parrot, thinking high from its next request.");
		await settle();
		assert.ok(idle(child));
		assert.equal(reports(leader).length, 1);
		assert.equal(await call({ action: "status" }, "status-1"), "switcher: idle, dev/parrot, thinking high");
		await call({ action: "send", name: "switcher", message: "second" }, "send-2");
		await until(leader, () => reports(leader, "answered").length === 2);
		assert.match(reports(leader)[1]!, /as dev\/parrot, thinking high/);
		await until(child, () => idle(child));

		// While it works: its next request, after the command, runs on the new model.
		await call({ action: "send", name: "switcher", message: "$ sleep 2 && echo slept" }, "send-3");
		await until(child, () => !idle(child) && answeredBy() === "parrot" && child.ordered().at(-1)?.kind === "pi.assistant");
		assert.match(await call({ action: "send", name: "switcher", model: "echo", thinking: "off" }, "switch-2"), /^switcher runs on dev\/echo, thinking off/);
		await until(leader, () => reports(leader, "answered").length === 3, 20_000);
		assert.match(reports(leader)[2]!, /slept/);
		assert.equal(answeredBy(), "echo");
		await until(child, () => idle(child));

		// A model the server has no credentials for changes nothing.
		assert.match(await call({ action: "send", name: "switcher", model: "nope/none" }, "switch-3"), /^No model nope\/none\. Available: /);
		assert.equal(await call({ action: "send", name: "switcher" }, "switch-4"), "send needs a message.");
		assert.equal(await call({ action: "status", name: "switcher" }, "status-2"), "switcher: idle, dev/echo");
	});

	test("what a subagent does, what is queued for it, and when it reads a message: in status, a send's result and the report", async () => {
		const { leader, child } = await started(client, "runner", "$ sleep 30 && echo long");
		const call = async (args: object, requestId: string) => {
			const before = toolResults(leader).length;
			await send(client, leader, `!tool subagent ${JSON.stringify(args)}`, requestId);
			await until(leader, () => toolResults(leader).length > before && idle(leader));
			return toolResults(leader).at(-1)!;
		};
		await until(child, () => (child.docs["pi.live"] as { tools?: { status: string }[] } | undefined)?.tools?.some((slot) => slot.status === "running") === true);
		await until(leader, () => idle(leader));
		assert.match(await call({ action: "status", name: "runner" }, "status-1"), /^runner: working \(running bash for [\d.]+s\), /);
		// Steering waits for the command; a follow-up for the answer. Both show as queued.
		assert.match(await call({ action: "send", name: "runner", message: "steer later" }, "steer-1"), /^Sent to runner\. Queued as steering: it is running bash for [\d.]+s and reads it at its next step, when that is done\. Send with interrupt: true to have it read it now\.$/);
		assert.match(await call({ action: "send", name: "runner", message: "after that", followUp: true }, "follow-1"), /Queued as a follow-up: it is running bash for [\d.]+s and reads it once it has answered\.$/);
		assert.match(await call({ action: "status", name: "runner" }, "status-2"), /^runner: working \(running bash for [\d.]+s; 1 steering message and 1 follow-up queued\), /);
		// Interrupted: the command and what was queued stop, and the message starts a run at once.
		assert.match(await call({ action: "send", name: "runner", message: "urgent", interrupt: true }, "urgent-1"), /^Sent to runner\. Stopped running bash for [\d.]+s and withdrew the 1 steering message and 1 follow-up queued for it; it starts on this now\.$/);
		await until(leader, () => reports(leader, "answered").length === 1, 10_000);
		assert.match(reports(leader)[0]!, /then="idle until sent a message">\n[\s\S]*urgent/);
		await until(child, () => idle(child));
		assert.equal(await call({ action: "status", name: "runner" }, "status-3").then((text) => text.split(",")[0]), "runner: idle");
		assert.equal(await call({ action: "send", name: "runner", message: "hello again" }, "idle-1"), "Sent to runner. It was idle and starts on it now.");
		await until(leader, () => reports(leader, "answered").length === 2 && idle(leader));
		await until(child, () => idle(child));

		// A follow-up sent while it works: its report says it goes on with it.
		await call({ action: "send", name: "runner", message: "$ sleep 2 && echo short" }, "short-1");
		await call({ action: "send", name: "runner", message: "then this", followUp: true }, "follow-2");
		await until(leader, () => reports(leader, "answered").length === 4 && idle(leader), 20_000);
		assert.match(reports(leader)[2]!, /then="working on the 1 follow-up queued for it">\n[\s\S]*short/);
		assert.match(reports(leader)[3]!, /then="idle until sent a message">\n[\s\S]*then this/);
		await until(child, () => idle(child));
	});

	test("the note says why in a few words, and nothing for a stop or a new context", () => {
		assert.equal(failureNote("helper", "interrupted", "x"), "helper failed: the server stopped while it was answering.");
		assert.equal(failureNote("helper", "turn_limit", "3 turns"), "helper failed: it reached its turn limit (3 turns).");
		assert.equal(failureNote("helper", "aborted", undefined), undefined);
		assert.equal(failureNote("helper", "reset", undefined), undefined);
	});
});

describe("subagent reports across restarts", () => {
	const dir = mkdtempSync(join(tmpdir(), "tau-subagent-"));
	after(() => rmSync(dir, { recursive: true, force: true }));

	test("a server killed while a subagent works reports its answer once after the restart, and a failure once", async () => {
		const database = join(dir, "crash.sqlite");
		const port = 20_000 + Math.floor(Math.random() * 20_000);
		const launch = () =>
			spawn(process.execPath, ["--no-warnings", MAIN, "--db", database, "--port", String(port), "--dev-tps", "15", "--cwd", tmpdir()], {
				stdio: ["ignore", "pipe", "inherit"],
			});
		const ready = (child: ReturnType<typeof launch>) =>
			new Promise<void>((resolve) => child.stdout!.on("data", (data) => data.toString().includes("listening") && resolve()));
		const url = `ws://127.0.0.1:${port}`;

		let server = launch();
		await ready(server);
		let client = await TauClient.connect(url);
		// Killed while the subagent's model is asked: the request counts as a failed attempt, and the retry answers.
		const { leader, child } = await started(client, "survivor", "~2 take your time");
		await until(child, () => !idle(child));
		await new Promise((resolve) => setTimeout(resolve, 500));
		server.kill("SIGKILL");
		await client.closed;

		server = launch();
		await ready(server);
		client = await TauClient.connect(url);
		await leader.sync(client);
		await child.sync(client);
		await until(leader, () => reports(leader, "answered").length >= 1, 60_000);
		await until(child, () => idle(child), 60_000);
		await until(leader, () => idle(leader), 60_000);

		// A failure, then a restart: the note is sent at once and again at start, under one request ID.
		await send(client, child, "!fatal broken", "fatal-restart");
		await until(leader, () => reports(leader, "failed").length === 1);
		await client.close();
		server.kill("SIGTERM");
		await new Promise((resolve) => server.on("exit", resolve));

		server = launch();
		await ready(server);
		client = await TauClient.connect(url);
		await leader.sync(client);
		await settle();
		await until(leader, () => idle(leader));
		assert.equal(reports(leader, "answered").length, 1, reports(leader).join("\n---\n"));
		assert.equal(reports(leader, "failed").length, 1, reports(leader).join("\n---\n"));
		await client.close();
		server.kill("SIGTERM");
	});
});
