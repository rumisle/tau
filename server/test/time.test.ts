import assert from "node:assert/strict";
import { tmpdir } from "node:os";
import { after, before, describe, test } from "node:test";
import type { Message } from "@earendil-works/pi-ai";
import { ConversationReplica, type Entry, TauClient } from "../src/client.ts";
import { parseTimes } from "../src/commands.ts";
import { type Host, openHost } from "../src/host.ts";
import { type Server, serve } from "../src/server.ts";
import { formatDuration, formatTime, withoutTimes, withTimes } from "../src/time.ts";

const MINUTE = 60_000;
const T0 = Date.parse("2026-11-28T09:45:00Z");

const user = (text: string, timestamp: number): Message => ({ role: "user", content: text, timestamp });
/** A tool result: its output, and durable's rendering of its diagnostics, a text item of its own, when it has some. */
const result = (text: string, durationMs: number | undefined, details?: unknown, harness?: string): Message =>
	({
		role: "toolResult",
		toolCallId: "c",
		toolName: "bash",
		content: [{ type: "text", text }, ...(harness === undefined ? [] : [{ type: "text", text: `<harness>\n${harness}\n</harness>` }])],
		isError: false,
		timestamp: 0,
		...(durationMs === undefined ? {} : { durationMs }),
		...(details === undefined ? {} : { details }),
	}) as Message;
const textOf = (message: Message): string => (typeof message.content === "string" ? message.content : message.content.map((part) => (part.type === "text" ? part.text : "")).join("\n"));

describe("time: what the model is told", () => {
	test("a span reads to the precision that matters at its size", () => {
		assert.equal(formatDuration(400), "0.4s");
		assert.equal(formatDuration(9_960), "10.0s");
		assert.equal(formatDuration(42_700), "42s");
		assert.equal(formatDuration(9 * MINUTE + 12_000), "9m 12s");
		assert.equal(formatDuration(42 * MINUTE + 59_000), "42m");
		assert.equal(formatDuration(3 * 60 * MINUTE + 5 * MINUTE), "3h 5m");
		assert.equal(formatDuration(51 * 60 * MINUTE), "2d 3h");
	});

	test("a moment reads in the zone, with its offset and weekday", () => {
		assert.equal(formatTime(T0, "Asia/Shanghai"), "Sat 2026-11-28 17:45 GMT+8");
		assert.equal(formatTime(T0, "America/New_York"), "Sat 2026-11-28 04:45 GMT-5");
		assert.equal(formatTime(T0, "Asia/Kolkata"), "Sat 2026-11-28 15:15 GMT+5:30");
	});

	test("each user message gets its time, and the gap to the user's previous one from ten minutes", () => {
		const report = '<subagent name="a" conversation="3" status="answered">\ndone\n</subagent>';
		const messages = withTimes(
			[
				user("first", T0),
				user("soon after", T0 + 9 * MINUTE),
				user(report, T0 + 4 * 60 * MINUTE),
				user("later", T0 + 3 * 60 * MINUTE + 14 * MINUTE),
			],
			"Asia/Shanghai",
		);
		assert.deepEqual(
			messages.map((message) => (message.content as { text: string }[])[0]!.text),
			[
				"<time>Sat 2026-11-28 17:45 GMT+8</time>",
				"<time>Sat 2026-11-28 17:54 GMT+8</time>",
				// A report is not the user writing: the gap after it is still from the user's last message.
				"<time>Sat 2026-11-28 21:45 GMT+8, 3h 51m after the previous message</time>",
				"<time>Sat 2026-11-28 20:59 GMT+8, 3h 5m after the previous message</time>",
			],
		);
		assert.equal((messages[0]!.content as { text: string }[])[1]!.text, "first");
	});

	test("a compaction's summary gets no time, and is no previous message", () => {
		const summary = user("The conversation history before this point was compacted into the following summary:\n\n<summary>\nx\n</summary>", T0 + 60 * MINUTE);
		const [kept, next] = withTimes([summary, user("hi", T0 + 65 * MINUTE)], "UTC");
		assert.equal(kept, summary);
		assert.equal((next!.content as { text: string }[])[0]!.text, "<time>Sat 2026-11-28 10:50 UTC</time>");
	});

	test("a tool result that took a second or more says how long, in its harness block, with a command's CPU time", () => {
		const [quick, slow, failed, measured] = withTimes(
			[
				result("ok", 999),
				result("ok", 1_400),
				result("out", 9 * MINUTE + 12_000, undefined, "[error] Command exited with code 1"),
				result("ok", 3_000, { cpuMs: 21 }),
			],
			"UTC",
		);
		assert.equal(textOf(quick!), "ok");
		assert.equal(textOf(slow!), "ok\n<harness>\n[info] Took 1.4s.\n</harness>");
		assert.equal(textOf(failed!), "out\n<harness>\n[error] Command exited with code 1\n[info] Took 9m 12s.\n</harness>");
		assert.equal(textOf(measured!), "ok\n<harness>\n[info] Took 3.0s, CPU 0.0s.\n</harness>");
	});

	test("the same messages always read the same, and a message reads the same whatever follows: the cache holds", () => {
		const messages = [user("a", T0), result("r", 2_000), user("b", T0 + 30 * MINUTE), result("r", 5_000, { cpuMs: 4_000 }), user("c", T0 + 31 * MINUTE)];
		const whole = withTimes(messages, "Asia/Shanghai");
		assert.deepEqual(withTimes(messages, "Asia/Shanghai"), whole);
		for (let length = 1; length <= messages.length; length++) assert.deepEqual(withTimes(messages.slice(0, length), "Asia/Shanghai"), whole.slice(0, length));
		// Nothing is changed in place.
		assert.equal(messages[0]!.content, "a");
		assert.deepEqual(withoutTimes(whole), messages.map((message) => (message.role === "user" ? { ...message, content: [{ type: "text", text: message.content }] } : message)));
	});

	test("times reads the CPU of the shell's children", () => {
		assert.equal(parseTimes("0m0.004s 0m0.006s\n1m1.250s 0m0.750s\n"), 62_000);
		assert.equal(parseTimes("0m0.000000s 0m0.000000s\n0m1.234000s 0m0.100000s"), 1_334);
		assert.equal(parseTimes("garbage"), undefined);
	});
});

describe("time: in a conversation", () => {
	let host: Host;
	let server: Server;
	let client: TauClient;
	before(async () => {
		host = await openHost({ devTokensPerSecond: 4_000, cwd: tmpdir() });
		server = await serve(host);
		client = await TauClient.connect(server.url);
	});
	after(async () => {
		await client.close();
		await server.close();
		await host.close();
	});

	const idle = (replica: ConversationReplica) => (replica.docs["pi.live"] as { run?: unknown } | undefined)?.run === undefined;
	const answers = (replica: ConversationReplica) => replica.ordered().filter((entry) => entry.kind === "pi.assistant");
	const text = (entry: Entry | undefined) => ((entry?.model as { content: { type: string; text?: string }[] }[] | undefined)?.[0]?.content ?? []).map((part) => part.text ?? "").join("\n");

	function until(replica: ConversationReplica, predicate: () => boolean): Promise<void> {
		if (predicate()) return Promise.resolve();
		return new Promise((resolve, reject) => {
			const timer = setTimeout(() => {
				stop();
				reject(new Error("timed out"));
			}, 30_000);
			const stop = replica.onChange(() => {
				if (!predicate()) return;
				clearTimeout(timer);
				stop();
				resolve();
			});
		});
	}

	async function chat(): Promise<ConversationReplica> {
		const { dialog } = await client.request("conversation.create", { agent: { model: { provider: "dev", modelId: "echo" } } });
		const replica = new ConversationReplica(dialog.conversation.id);
		await replica.sync(client);
		return replica;
	}

	/** Sends `content`, waits for the run to end, and gives its last answer's text. */
	async function send(replica: ConversationReplica, content: string): Promise<string> {
		const before = answers(replica).length;
		await client.request("conversation.submit", { conversationId: replica.id, requestId: `${content}-${Math.random()}`, content });
		await until(replica, () => answers(replica).length > before && idle(replica));
		return text(answers(replica).at(-1));
	}

	/** Runs `command`, then gives what the model read of its result and of the message after it. */
	async function seen(replica: ConversationReplica, command: string): Promise<string> {
		await send(replica, `$ ${command}`);
		return send(replica, "!raw 3");
	}

	test("the model reads when a message came and how long a command took, with its CPU time; the transcript has neither", async () => {
		const replica = await chat();
		const zone = await client.request("settings.configure", { timeZone: "Asia/Tokyo" });
		assert.equal(zone.timeZone, "Asia/Tokyo");
		const sleeping = await seen(replica, "sleep 1.2");
		assert.match(sleeping, /\[info\] Took 1\.\ds, CPU 0\.[0-2]s\.\n<\/harness>/);
		assert.match(sleeping, /user:\n<time>\w{3} \d{4}-\d\d-\d\d \d\d:\d\d GMT\+9<\/time>\n!raw 3$/);
		// Wall time and CPU time apart: the command waited.
		const busy = await seen(replica, `node -e "const t = Date.now(); while (Date.now() - t < 1500) {}"`);
		const cpu = Number(/CPU (\d\.\d)s/.exec(busy)?.[1]);
		assert.ok(cpu >= 1.2, busy);
		// The command shell is its parent: an exec, or a trap of the command's own, changes nothing.
		const replaced = await seen(replica, `trap 'echo bye' EXIT; exec node -e "const t = Date.now(); while (Date.now() - t < 1200) {}"`);
		assert.ok(Number(/CPU (\d\.\d)s/.exec(replaced)?.[1]) >= 1.0, replaced);
		// A quick command says nothing of time.
		assert.doesNotMatch(await seen(replica, "true"), /Took/);
		// Stored as written: no times in the entries.
		for (const entry of replica.ordered()) if (entry.kind !== "pi.assistant") assert.doesNotMatch(JSON.stringify(entry.model ?? []), /<time>|Took \d/);
		await client.request("settings.configure", { timeZone: null });
	});

	test("the time zone is the machine's until Settings name one, and an unknown one is refused", async () => {
		const hello = await client.request("settings.configure", {});
		assert.equal(hello.timeZone, null);
		assert.equal(hello.systemTimeZone, Intl.DateTimeFormat().resolvedOptions().timeZone);
		await assert.rejects(client.request("settings.configure", { timeZone: "Mars/Olympus" }), /Unknown time zone/);
	});
});
