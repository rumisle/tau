import assert from "node:assert/strict";
import { tmpdir } from "node:os";
import { after, before, describe, test } from "node:test";
import { ConversationReplica, type Entry, TauClient } from "../src/client.ts";
import { channelName, mentioned } from "../src/channels.ts";
import { type Host, openHost } from "../src/host.ts";
import { type Server, serve } from "../src/server.ts";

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
const settle = () => new Promise((resolve) => setTimeout(resolve, 1_000));

function text(entry: Entry): string {
	const content = (entry.model as { content: string | { type: string; text?: string }[] }[] | undefined)?.[0]?.content;
	return typeof content === "string" ? content : (content ?? []).map((part) => part.text ?? "").join("");
}

const toolResults = (replica: ConversationReplica) => replica.ordered().filter((entry) => entry.kind === "pi.tool-result").map(text);
const deliveries = (replica: ConversationReplica) => replica.ordered().filter((entry) => entry.kind === "tau.channel");
const answers = (replica: ConversationReplica) => replica.ordered().filter((entry) => entry.kind === "pi.assistant").length;

describe("channels", () => {
	let host: Host;
	let server: Server;
	let client: TauClient;
	let requests = 0;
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

	async function chat(): Promise<ConversationReplica> {
		const { dialog } = await client.request("conversation.create", {});
		const replica = new ConversationReplica(dialog.conversation.id);
		await replica.sync(client);
		return replica;
	}

	/** The dev model calls the channel tool with `args`; the call's result. */
	async function call(replica: ConversationReplica, args: Record<string, unknown>): Promise<string> {
		const before = toolResults(replica).length;
		await client.request("conversation.submit", { conversationId: replica.id, requestId: `r${++requests}`, content: `!tool channel ${JSON.stringify(args)}` });
		await until(replica, () => toolResults(replica).length > before && idle(replica));
		return toolResults(replica).at(-1)!;
	}

	test("names and mentions", () => {
		assert.equal(channelName("#Tau"), "tau");
		assert.equal(channelName("tau/observatory"), "tau/observatory");
		assert.equal(channelName("#"), undefined);
		assert.equal(channelName("two words"), undefined);
		assert.deepEqual(mentioned("@12 and @7, @12 again, not me@5.dev, @6x or @x6"), [12, 7]);
	});

	test("a message reaches every member but its sender; a mention wakes, any other waits", async () => {
		const a = await chat();
		const b = await chat();
		const c = await chat();
		assert.match(await call(a, { action: "join", channel: "#lab" }), new RegExp(`^Created and joined #lab \\(tau://\\w+/\\d+\\)\\. You are ${a.id} here;[^\\n]*\\nMembers: ${a.id} \\(you\\)\\.`));
		const channelId = Number(/tau:\/\/\w+\/(\d+)/.exec(toolResults(a)[0]!)![1]);
		assert.match(await call(b, { action: "join", channel: "lab" }), new RegExp(`Members: ${a.id}( \\([^)]*\\))?, ${b.id} \\(you\\)\\.`));
		await call(c, { action: "join", channel: "#lab" });

		// Not named: written into b and c, and neither runs.
		const answersB = answers(b);
		assert.match(await call(a, { action: "say", channel: "#lab", text: "the build needs node 22" }), /^Posted #\d+ in #lab, to 2 members\.$/);
		await until(b, () => deliveries(b).length === 1);
		await until(c, () => deliveries(c).length === 1);
		await settle();
		assert.equal(answers(b), answersB, "b was not woken");
		assert.equal(deliveries(a).length, 0, "the sender gets none");
		assert.match(text(deliveries(b)[0]!), new RegExp(`^<tau:channel name="#lab" from="${a.id}" title="[^"]*" link="tau://\\w+/${channelId}/\\d+">\\nthe build needs node 22\\n</tau:channel>$`));

		// Named: b wakes and answers it; a conversation outside the channel is not told.
		const said = await call(a, { action: "say", channel: "#lab", text: `@${b.id} can you check? cc @999999` });
		assert.match(said, new RegExp(`woke ${b.id}( \\([^)]*\\))?\\. Not in #lab, so not told: 999999\\.$`));
		await until(b, () => deliveries(b).length === 2 && answers(b) > answersB && idle(b));
		assert.equal(deliveries(c).length, 2);

		// The user writes in the channel's chat: a write there, delivered to all; @a wakes a.
		const channel = new ConversationReplica(channelId);
		await channel.sync(client);
		const answersA = answers(a);
		const { submission } = await client.request("conversation.submit", { conversationId: channelId, requestId: "user-1", content: `@${a.id} please stop` });
		assert.equal(submission.status, "done");
		await until(a, () => deliveries(a).length === 1 && answers(a) > answersA && idle(a));
		await until(c, () => deliveries(c).length === 3);
		assert.match(text(deliveries(a)[0]!), /from="user" link=/);
		const messages = channel.ordered().filter((entry) => entry.kind === "tau.channel.message");
		assert.deepEqual(messages.map((entry) => { const from = (entry.data as { from: "user" | { conversationId: number } }).from; return from === "user" ? "user" : from.conversationId; }), [a.id, a.id, "user"]);
		assert.equal(answers(channel), 0, "a channel runs no model");

		// Left: no more.
		assert.match(await call(c, { action: "leave", channel: "#lab" }), /^Left #lab\.$/);
		await call(a, { action: "say", channel: "#lab", text: "one more" });
		await until(b, () => deliveries(b).length === 4);
		await settle();
		assert.equal(deliveries(c).length, 3);
		// A newcomer reads what was said.
		const d = await chat();
		const joined = await call(d, { action: "join", channel: "#lab" });
		assert.match(joined, new RegExp(`Recent messages:\\n#\\d+ ${a.id}( \\([^)]*\\))?: the build needs node 22\\n#\\d+ ${a.id}[^\\n]*: @${b.id} can you check\\? cc @999999\\n#\\d+ user: @${a.id} please stop\\n#\\d+ ${a.id}[^\\n]*: one more$`));
		// history_read reads the channel as any chat.
		const link = /tau:\/\/\w+\/\d+/.exec(joined)![0];
		const before = toolResults(d).length;
		await client.request("conversation.submit", { conversationId: d.id, requestId: "history-1", content: `!tool history_read ${JSON.stringify({ link })}` });
		await until(d, () => toolResults(d).length > before && idle(d));
		const read = toolResults(d).at(-1)!;
		assert.match(read, new RegExp(`user: @${a.id} please stop`));
		assert.match(read, /: one more/);
	});

	test("a quiet member gets only what names it, and can join again to get everything", async () => {
		const a = await chat();
		const q = await chat();
		await call(a, { action: "join", channel: "#quiet" });
		const joined = await call(q, { action: "join", channel: "#quiet", quiet: true });
		assert.match(joined, new RegExp(`^Joined #quiet quietly \\(tau://\\w+/\\d+\\)\\.[^\\n]*\\nOnly messages that name you \\(@${q.id}\\) reach you, and wake you; read the rest with history_read on tau://`));
		assert.match(joined, new RegExp(`Members: ${a.id}( \\([^)]*\\))?, ${q.id} \\(you, quiet\\)\\.`));

		// Not named: q gets nothing, and a is told so.
		assert.match(await call(a, { action: "say", channel: "#quiet", text: "chatter" }), /^Posted #\d+ in #quiet, to 0 members\. 1 quiet member not named, so not told\.$/);
		// Named: q gets it and wakes.
		const answersQ = answers(q);
		assert.match(await call(a, { action: "say", channel: "#quiet", text: `@${q.id} a question` }), new RegExp(`to 1 member; woke ${q.id}`));
		await until(q, () => deliveries(q).length === 1 && answers(q) > answersQ && idle(q));
		assert.match(text(deliveries(q)[0]!), /a question/);

		// Joined again without quiet: every message.
		assert.match(await call(q, { action: "join", channel: "#quiet" }), new RegExp(`${q.id} \\(you\\)\\.`));
		assert.match(await call(a, { action: "say", channel: "#quiet", text: "more chatter" }), /^Posted #\d+ in #quiet, to 1 member\.$/);
		await until(q, () => deliveries(q).length === 2);
	});
});
