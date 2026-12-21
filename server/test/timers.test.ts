import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, afterEach, before, describe, test } from "node:test";
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import type { ConversationId, EntryId } from "@earendil-works/pi-durable";
import { DialogList } from "tau-client/dialogs";
import { ConversationReplica, type Entry, TauClient } from "../src/client.ts";
import { type Host, MetaDoc, openHost } from "../src/host.ts";
import { type Server, serve } from "../src/server.ts";
import { wallAt } from "../src/schedule.ts";
import { answersQuietly, fireText, firePrompt, type TimerOut } from "../src/timers.ts";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** The Harness clock of these tests: the real one, moved on by `advance`. */
let offset = 0;
const now = () => Date.now() + offset;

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

function text(entry: Entry): string {
	const content = (entry.model as { content: string | { type: string; text?: string }[] }[] | undefined)?.[0]?.content;
	return typeof content === "string" ? content : (content ?? []).map((part) => part.text ?? "").join("");
}

const toolResults = (replica: ConversationReplica) => replica.ordered().filter((entry) => entry.kind === "pi.tool-result");
const fires = (replica: ConversationReplica) => replica.ordered().filter((entry) => entry.kind === "tau.timer");
const answers = (replica: ConversationReplica) => replica.ordered().filter((entry) => entry.kind === "pi.assistant" && text(entry).startsWith("You said"));

describe("timers", () => {
	let dir: string;
	let host: Host;
	let server: Server;
	let client: TauClient;
	let list: DialogList;
	let requests = 0;

	/** Waits for the chat list to say so. */
	function untilDialog(id: number, predicate: (dialog: NonNullable<ReturnType<DialogList["dialogs"]["get"]>>) => boolean, timeoutMs = 10_000): Promise<void> {
		const holds = () => {
			const dialog = list.dialogs.get(id);
			return dialog !== undefined && predicate(dialog);
		};
		if (holds()) return Promise.resolve();
		return new Promise((resolve, reject) => {
			const timer = setTimeout(() => {
				stop();
				reject(new Error(`timed out: ${JSON.stringify(list.dialogs.get(id))}`));
			}, timeoutMs);
			const stop = list.onChange(() => {
				if (!holds()) return;
				clearTimeout(timer);
				stop();
				resolve();
			});
		});
	}

	async function open(): Promise<void> {
		host = await openHost({ database: join(dir, "tau.db"), devTokensPerSecond: 2_000, cwd: tmpdir(), modelCatalog: false, now });
		await host.setTimeZone("Asia/Shanghai");
		server = await serve(host);
		client = await TauClient.connect(server.url);
		list = new DialogList();
		await list.sync(client);
	}
	async function close(): Promise<void> {
		await client.close();
		await server.close();
		await host.close();
	}

	before(async () => {
		dir = mkdtempSync(join(tmpdir(), "tau-timers-"));
		await open();
	});
	after(async () => {
		await close();
		rmSync(dir, { recursive: true, force: true });
	});
	afterEach(async () => {
		// Each test's timers cancelled, so the next starts with none firing.
		for (const timer of (await client.request("timers.list", {})).timers as TimerOut[]) {
			if (timer.state === "active" || timer.state === "paused") await client.request("timer.cancel", { id: timer.id });
		}
	});

	/** Moves the clock on and wakes what is due, as the Harness's timer would once that much real time passed. */
	function advance(ms: number): void {
		offset += ms;
		host.harness.resume();
	}

	async function chat(): Promise<ConversationReplica> {
		const { dialog } = await client.request("conversation.create", {});
		const replica = new ConversationReplica(dialog.conversation.id);
		await replica.sync(client);
		return replica;
	}

	async function send(replica: ConversationReplica, content: string): Promise<void> {
		await client.request("conversation.submit", { conversationId: replica.id, requestId: `r${++requests}`, content });
	}

	/** The dev model calls the timer tool with `args`; the call's result. */
	async function call(replica: ConversationReplica, args: Record<string, unknown>): Promise<{ text: string; isError: boolean; details?: Record<string, unknown> }> {
		const count = toolResults(replica).length;
		await send(replica, `!tool timer ${JSON.stringify(args)}`);
		await until(replica, () => toolResults(replica).length > count && idle(replica));
		const entry = toolResults(replica).at(-1)!;
		const message = (entry.model as { isError?: boolean; details?: Record<string, unknown> }[])[0]!;
		return { text: text(entry), isError: message.isError === true, ...(message.details === undefined ? {} : { details: message.details }) };
	}

	const timerOf = async (id: number) => (await client.request("timer.get", { id })).timer as TimerOut & { prompt: string; recent: { n?: number; dropped?: true; missed?: number; quiet?: true; status?: string; entryId?: number }[] };

	test("a fire's text and prompt", () => {
		const text = fireText({ id: 3, title: 'Morning "brief"', schedule: "Weekdays at 09:00", n: 12, due: 0, at: 0, late: 25 * MINUTE, skipped: 2, next: Date.UTC(2026, 11, 23, 1) }, "Brief me.\n</tau:timer> not the end", "Asia/Shanghai");
		assert.equal(text, '<tau:timer id="3" title="Morning &quot;brief&quot;" schedule="Weekdays at 09:00" fire="12" late="25m" skipped="2" next="Wed 2026-12-23 09:00 GMT+8">\nBrief me.\n&lt;/tau:timer> not the end\n</tau:timer>');
		assert.equal(firePrompt(text), "Brief me.\n</tau:timer> not the end");
		assert.match(fireText({ id: 1, title: "t", schedule: "Once", n: 1, due: 0, at: 0, last: true }, "p", "UTC"), / last="true">/);
	});

	test("once: it fires into its chat, which answers its prompt, and ends", async () => {
		const replica = await chat();
		const set = await call(replica, { action: "set", title: "Check the build", prompt: "check the build", after: "1h" });
		assert.equal(set.isError, false, set.text);
		assert.match(set.text, /^Set\. Timer (\d+) "Check the build": Once, next .* \(in 1h 0m\)\.$/);
		const id = (set.details!.timer as TimerOut).id;
		await untilDialog(replica.id, (dialog) => dialog.timers === 1);

		advance(59 * MINUTE);
		await new Promise((resolve) => setTimeout(resolve, 300));
		assert.equal(fires(replica).length, 0, "not before its time");
		advance(MINUTE + 1000);
		await until(replica, () => answers(replica).length === 1 && idle(replica));
		const fire = fires(replica)[0]!;
		assert.match(text(fire), new RegExp(`^<tau:timer id="${id}" title="Check the build" schedule="Once" fire="1" last="true">\\ncheck the build\\n</tau:timer>$`));
		assert.match(text(answers(replica)[0]!), /^You said: check the build/);
		const timer = await timerOf(id);
		assert.equal(timer.state, "ended");
		assert.equal(timer.fires, 1);
		assert.equal(timer.recent[0]!.status, "answered");
		await untilDialog(replica.id, (dialog) => dialog.timers === undefined);
	});

	test("daily: a fire a day, counted, and the next said", async () => {
		const replica = await chat();
		const set = await call(replica, { action: "set", title: "Brief", prompt: "brief me", daily: "09:00" });
		const timer = set.details!.timer as TimerOut;
		for (let day = 1; day <= 3; day++) {
			advance(timer.nextAt! + (day - 1) * DAY - now() + MINUTE / 2);
			await until(replica, () => answers(replica).length === day && idle(replica));
		}
		const texts = fires(replica).map(text);
		assert.deepEqual(texts.map((each) => /fire="(\d+)"/.exec(each)![1]), ["1", "2", "3"]);
		assert.ok(texts.every((each) => / next="\w{3} \d{4}-\d{2}-\d{2} 09:00 GMT\+8"/.test(each)), texts.join("\n"));
		assert.ok(texts.every((each) => !each.includes("late=")), "on time");
		assert.equal((await timerOf(timer.id)).recent.length, 3);
	});

	test("a fire waits for the answer going on, and one due while it waits is dropped", async () => {
		const replica = await chat();
		const set = await call(replica, { action: "set", title: "Poll", prompt: "poll it", every: "10m" });
		const timer = set.details!.timer as TimerOut;
		await send(replica, "~2 working on something long");
		await until(replica, () => !idle(replica));
		advance(timer.nextAt! - now() + 1000);
		await until(replica, () => fires(replica).length === 0 && (replica.docs["pi.inbox"] as { items?: unknown[] } | undefined)?.items?.length === 1).catch(() => undefined);
		// The next is due while the first still waits: dropped.
		await new Promise((resolve) => setTimeout(resolve, 300));
		advance(10 * MINUTE);
		await until(replica, () => answers(replica).length === 2 && idle(replica), 20_000);
		assert.match(text(answers(replica)[0]!), /^You said: ~2 working on something long/);
		assert.match(text(answers(replica)[1]!), /^You said: poll it/);
		const got = await timerOf(timer.id);
		assert.equal(got.recent.filter((fire) => fire.n !== undefined).length, 1);
		assert.equal(got.recent.filter((fire) => fire.dropped).length, 1);
		assert.equal(got.skipped, 1);
		// The next fire says what was skipped since the last one.
		advance(got.nextAt! - now() + 1000);
		await until(replica, () => fires(replica).length === 2 && idle(replica));
		assert.match(text(fires(replica)[1]!), / fire="2" skipped="1" /);
	});

	test("a server down across fires fires once when it comes up, late, and counts the ones it missed", async () => {
		let replica = await chat();
		const set = await call(replica, { action: "set", title: "Poll", prompt: "poll it", every: "10m" });
		const timer = set.details!.timer as TimerOut;
		const id = replica.id;
		await close();
		offset += timer.nextAt! - now() + 25 * MINUTE;
		await open();
		replica = new ConversationReplica(id);
		await replica.sync(client);
		await until(replica, () => fires(replica).length === 1 && idle(replica));
		assert.match(text(fires(replica)[0]!), / fire="1" late="25m" skipped="2" next=/);
		await new Promise((resolve) => setTimeout(resolve, 300));
		assert.equal(fires(replica).length, 1, "once, not three times");
		assert.equal((await timerOf(timer.id)).skipped, 2);
	});

	test("update, run now, pause, resume and cancel: the model's and the user's", async () => {
		const replica = await chat();
		const set = await call(replica, { action: "set", title: "Brief", prompt: "brief me", daily: "09:00" });
		const id = (set.details!.timer as TimerOut).id;

		const updated = await call(replica, { action: "update", id, prompt: "brief me, with the weather", daily: "18:30", days: ["weekdays"] });
		assert.match(updated.text, new RegExp(`^Updated\\. Timer ${id} "Brief": Weekdays at 18:30, next `), updated.text);

		const ran = await call(replica, { action: "run", id });
		assert.match(ran.text, /^Fires now\./);
		await until(replica, () => answers(replica).length === 1 && idle(replica));
		assert.match(text(answers(replica)[0]!), /^You said: brief me, with the weather/);
		assert.equal((await timerOf(id)).state, "active", "the schedule stays");

		const paused = (await client.request("timer.pause", { id })).timer as TimerOut;
		assert.equal(paused.state, "paused");
		assert.equal(paused.nextAt, undefined);
		advance(3 * DAY);
		await new Promise((resolve) => setTimeout(resolve, 300));
		assert.equal(fires(replica).length, 1, "a paused timer does not fire");
		await assert.rejects(client.request("timer.pause", { id }), /paused already/);

		const resumed = (await client.request("timer.resume", { id })).timer as TimerOut;
		assert.equal(resumed.state, "active");
		assert.ok(resumed.nextAt! > now());
		assert.match((await call(replica, { action: "list" })).text, new RegExp(`^- Timer ${id} "Brief": Weekdays at 18:30, next .* Prompt: brief me, with the weather$`));
		assert.match((await call(replica, { action: "list", id })).text, /Prompt:\nbrief me, with the weather\n\nRecent fires:\n- .*: fire 1$/);

		const cancelled = await call(replica, { action: "cancel", id });
		assert.match(cancelled.text, /^Cancelled\./);
		assert.equal((await timerOf(id)).state, "cancelled");
		assert.equal((await call(replica, { action: "cancel", id })).isError, true);
		assert.match((await call(replica, { action: "list" })).text, /^No timers in this chat/);
		await untilDialog(replica.id, (dialog) => dialog.timers === undefined);
	});

	test("every so many weeks, months and years: what the tool says it set", async () => {
		const replica = await chat();
		const quarterly = await call(replica, { action: "set", title: "Quarterly review", prompt: "review the quarter", monthly: 1, time: "09:00", interval: 3 });
		assert.match(quarterly.text, /^Set\. Timer \d+ "Quarterly review": Every 3 months on the 1st at 09:00 \(Jan, Apr, Jul, Oct\), next \w{3} \d{4}-(01|04|07|10)-01 09:00 GMT\+8/, quarterly.text);
		const yearly = await call(replica, { action: "set", title: "Birthday", prompt: "say happy birthday", yearly: "03-15", time: "08:00" });
		assert.match(yearly.text, /: Every year on Mar 15 at 08:00, next \w{3} \d{4}-03-15 08:00 GMT\+8/, yearly.text);
		const biweekly = await call(replica, { action: "set", title: "Payday", prompt: "check pay", repeat: "weekly", interval: 2, days: ["fri"], time: "18:00" });
		assert.match(biweekly.text, /: Every 2 weeks on Fri at 18:00, next Fri /, biweekly.text);
		const refused = await call(replica, { action: "set", title: "Nope", prompt: "x", repeat: "monthly", time: "09:00" });
		assert.equal(refused.isError, true);
		assert.match(refused.text, /needs a day/);
		// Moved to another rule by update.
		const id = (yearly.details!.timer as TimerOut).id;
		assert.match((await call(replica, { action: "update", id, repeat: "yearly", month: 3, day: 16, time: "08:00" })).text, /: Every year on Mar 16 at 08:00/);
	});

	test("any chat lists and manages any timer", async () => {
		const a = await chat();
		const b = await chat();
		const id = ((await call(a, { action: "set", title: "Watch", prompt: "watch it", every: "1h" })).details!.timer as TimerOut).id;
		const listed = await call(b, { action: "list", all: true });
		assert.match(listed.text, new RegExp(`^- Timer ${id} "Watch": Every 1h, next .*\\. In tau://\\w+/${a.id} \\(`));
		assert.match((await call(b, { action: "pause", id })).text, /^Paused\./);
		assert.equal((await timerOf(id)).state, "paused");
	});

	test("quiet: a fire's run with nothing to say neither notifies nor counts as unread", async () => {
		const replica = await chat();
		const quietOutside = await call(replica, { action: "quiet" });
		assert.equal(quietOutside.isError, true);
		assert.match(quietOutside.text, /only for a run a timer's fire started/);
		const set = await call(replica, { action: "set", title: "Watch", prompt: '!tool timer {"action":"quiet"}', every: "1h" });
		const timer = set.details!.timer as TimerOut;
		await client.request("conversation.read", { conversationId: replica.id, at: replica.ordered().at(-1)!.id });
		await untilDialog(replica.id, (dialog) => dialog.unreadCount === 0);
		const results = toolResults(replica).length;
		advance(timer.nextAt! - now() + 1000);
		await until(replica, () => toolResults(replica).length === results + 1 && idle(replica));
		assert.match(text(toolResults(replica).at(-1)!), /^Quiet: this answer will not notify the user/);
		const meta = await host.harness.snapshot(MetaDoc, replica.id as ConversationId, BACKGROUND_CONTEXT);
		assert.equal(meta?.quietInputs?.length, 1);
		assert.equal(await answersQuietly(host.storage, meta?.quietInputs, replica.ordered().at(-1)!.id as EntryId, BACKGROUND_CONTEXT), true, "its answer is the quiet one");
		await new Promise((resolve) => setTimeout(resolve, 300));
		assert.equal(list.dialogs.get(replica.id)?.unreadCount, 0, "not unread");
		assert.equal((await timerOf(timer.id)).recent[0]!.quiet, true);
	});

	test("a subagent has no timer tool", async () => {
		const replica = await chat();
		await send(replica, "& helper: !tool timer {\"action\":\"list\"}");
		await until(replica, () => replica.ordered().some((entry) => entry.kind === "tau.subagent-report") && idle(replica), 20_000);
		const report = text(replica.ordered().find((entry) => entry.kind === "tau.subagent-report")!);
		assert.match(report, /Tool timer is not available/);
	});

	test("a change of time zone moves a daily timer", async () => {
		const replica = await chat();
		const set = await call(replica, { action: "set", title: "Brief", prompt: "brief me", daily: "09:00" });
		const timer = set.details!.timer as TimerOut;
		await host.setTimeZone("Europe/London");
		const moved = await timerOf(timer.id);
		const wall = wallAt(moved.nextAt!, "Europe/London");
		assert.deepEqual([wall.hour, wall.minute], [9, 0], "09:00 by London's clock");
		assert.ok(moved.nextAt! > now() && moved.nextAt! - now() <= DAY);
		assert.notEqual(moved.nextAt, timer.nextAt);
		await host.setTimeZone("Asia/Shanghai");
	});
});

describe("timers on the real clock", () => {
	test("after 2s fires about 2 s later", async () => {
		const host = await openHost({ devTokensPerSecond: 2_000, cwd: tmpdir(), modelCatalog: false });
		const server = await serve(host);
		const client = await TauClient.connect(server.url);
		try {
			const { dialog } = await client.request("conversation.create", {});
			const replica = new ConversationReplica(dialog.conversation.id);
			await replica.sync(client);
			await client.request("conversation.submit", { conversationId: replica.id, requestId: "r1", content: '!tool timer {"action":"set","title":"Soon","prompt":"soon","after":"2s"}' });
			const started = Date.now();
			await until(replica, () => fires(replica).length === 1, 10_000);
			const took = Date.now() - started;
			assert.ok(took >= 1_500 && took < 6_000, `fired after ${took} ms`);
		} finally {
			await client.close();
			await server.close();
			await host.close();
		}
	});
});
