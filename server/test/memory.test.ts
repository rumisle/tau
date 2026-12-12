import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, test } from "node:test";
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { AgentDoc, type ConversationId, SystemEntry } from "@earendil-works/pi-durable";
import { ConversationReplica, TauClient } from "../src/client.ts";
import { DEV_MODEL } from "../src/dev-model.ts";
import { MetaDoc, type Host, openHost } from "../src/host.ts";
import { estimateTokens, renderTree, selectsMemory } from "../src/memory/extension.ts";
import { description, MemoryStore, normalizePath } from "../src/memory/store.ts";
import { type Server, serve } from "../src/server.ts";

describe("memory store", () => {
	test("paths live under /memories", () => {
		assert.equal(normalizePath("/memories//topics/diet.md/"), "/memories/topics/diet.md");
		assert.equal(normalizePath("/memories"), "/memories");
		assert.throws(() => normalizePath("/etc/passwd"));
		assert.throws(() => normalizePath("/memories/../x"));
		assert.throws(() => normalizePath("memories/x"));
	});

	test("a description is the front matter's", () => {
		assert.equal(description("---\ndescription: Diet; read before food\n---\n- vegetarian"), "Diet; read before food");
		assert.equal(description("- no front matter"), undefined);
		assert.equal(description("---\nnot: [valid\n---\n"), undefined);
	});

	test("a chat's change to a file it has not seen, or that changed since, is refused", () => {
		const store = new MemoryStore();
		const a = { conversation: 1, entry: 10 };
		const b = { conversation: 2, entry: 20 };
		const path = "/memories/topics/diet.md";
		const first = store.change(a, [{ path, content: "eats meat" }]);
		assert.ok("seqs" in first);
		// B never saw it.
		const unseen = store.change(b, [{ path, content: "vegetarian" }]);
		assert.ok("refused" in unseen && unseen.refused.reason === "unseen" && unseen.refused.current?.content === "eats meat");
		store.see(2, path);
		assert.ok("seqs" in store.change(b, [{ path, content: "vegetarian" }]));
		// A saw the version before B's.
		const stale = store.change(a, [{ path, content: "eats meat, no eggs" }]);
		assert.ok("refused" in stale && stale.refused.reason === "changed" && stale.refused.current?.content === "vegetarian");
		// The user's change is checked only against the version it names.
		assert.ok("refused" in store.change({}, [{ path, content: "x" }], new Map([[path, first.seqs[0]]])));
		assert.ok("seqs" in store.change({}, [{ path, content: "vegan" }]));
		assert.equal(store.file(path)?.content, "vegan");
		assert.deepEqual(store.history(path).map((each) => [each.content, each.conversation ?? null]), [["vegan", null], ["vegetarian", 2], ["eats meat", 1]]);
		store.close();
	});

	test("a new file needs nothing seen; one deleted since it was seen is refused", () => {
		const store = new MemoryStore();
		const path = "/memories/profile.md";
		assert.ok("seqs" in store.change({ conversation: 1 }, [{ path, content: "one" }]));
		store.see(2, path);
		assert.ok("seqs" in store.change({ conversation: 1 }, [{ path, content: null }]));
		const refused = store.change({ conversation: 2 }, [{ path, content: "two" }]);
		assert.ok("refused" in refused && refused.refused.current === undefined);
		store.close();
	});

	test("a past version is redacted alone; the file as it is now is not", () => {
		const store = new MemoryStore();
		const path = "/memories/profile.md";
		store.change({ conversation: 1 }, [{ path, content: "Ada\ndiagnosis X" }]);
		store.change({ conversation: 1 }, [{ path, content: "Ada" }]);
		const [now, past] = store.history(path);
		assert.equal(store.redact(now!.seq), "current");
		assert.equal(store.redact(past!.seq), "redacted");
		assert.equal(store.redact(999), "missing");
		const [after, redacted] = store.history(path);
		assert.equal(after!.content, "Ada");
		assert.equal(redacted!.content, undefined);
		assert.ok(redacted!.redacted && redacted!.conversation === 1, "who made it stays");
		store.close();
	});

	test("the prompt has the top files whole, the others by description, cut at the budget", () => {
		const store = new MemoryStore();
		store.change({}, [
			{ path: "/memories/profile.md", content: "Name: Ada" },
			{ path: "/memories/topics/diet.md", content: "---\ndescription: Diet; read before food\n---\n- vegetarian" },
			{ path: "/memories/people/bob.md", content: "Bob" },
		]);
		const tree = renderTree(store, 7);
		assert.match(tree, /<file path="\/memories\/profile.md">\nName: Ada\n<\/file>/);
		assert.match(tree, /- \/memories\/topics\/diet.md: Diet; read before food/);
		assert.match(tree, /- \/memories\/people\/bob.md\n/);
		assert.doesNotMatch(tree, /vegetarian/);
		assert.equal(store.seen(7, "/memories/profile.md"), store.file("/memories/profile.md")!.seq, "the top files shown count as seen");
		assert.equal(store.seen(7, "/memories/topics/diet.md"), undefined);
		store.change({}, [{ path: "/memories/preferences.md", content: Array.from({ length: 200 }, (_, index) => `line ${index} of a long file`).join("\n") }]);
		const cut = renderTree(store, 8, 300);
		assert.ok(estimateTokens(cut) < 340);
		assert.match(cut, /more lines not shown: the top of \/memories is over its budget/);
		assert.equal(store.seen(8, "/memories/preferences.md"), undefined, "a file cut short is not seen");
		store.close();
	});
});

const idle = (replica: ConversationReplica) => (replica.docs["pi.live"] as { run?: unknown } | undefined)?.run === undefined;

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

describe("memory in chats", () => {
	let host: Host;
	let server: Server;
	let client: TauClient;

	before(async () => {
		host = await openHost({ devTokensPerSecond: 20_000, cwd: tmpdir() });
		server = await serve(host);
		client = await TauClient.connect(server.url);
	});
	after(async () => {
		await client.close();
		await server.close();
		await host.close();
	});

	async function chat(params: Record<string, unknown> = {}): Promise<{ replica: ConversationReplica; memory: boolean }> {
		const { dialog } = await client.request("conversation.create", params);
		const replica = new ConversationReplica(dialog.conversation.id);
		await replica.sync(client);
		return { replica, memory: dialog.memory === true };
	}

	async function say(replica: ConversationReplica, content: string): Promise<void> {
		const { submission } = await client.request("conversation.submit", { conversationId: replica.id, requestId: `${replica.id}-${Math.random()}`, content });
		await until(replica, () => replica.submissions.get(submission.id)?.status === "done" && idle(replica));
	}

	async function entries(id: number) {
		const conversation = await host.harness.conversation(id as ConversationId, BACKGROUND_CONTEXT);
		return (await conversation!.entries({ order: "ascending" }, 500, undefined, BACKGROUND_CONTEXT)).items;
	}

	/** The text of the chat's last tool result. */
	async function lastResult(id: number): Promise<string> {
		const result = (await entries(id)).findLast((entry) => entry.kind === "pi.tool-result")!;
		const message = result.model![0] as { content: { type: string; text?: string }[] };
		return message.content.map((part) => part.text ?? "").join("");
	}

	async function memorySections(id: number): Promise<string[]> {
		return (await entries(id)).filter(SystemEntry.is).flatMap((entry) =>
			(entry.model ?? []).flatMap((message) => (message.role === "system" && typeof message.sections?.memory === "string" ? [message.sections.memory] : [])));
	}

	const tool = (replica: ConversationReplica, args: Record<string, unknown>) => say(replica, `!tool memory ${JSON.stringify(args)}`);

	test("off until Settings turn it on; a chat takes its switch when it is created", async () => {
		const hello = await client.request("settings.configure", {});
		assert.deepEqual(hello.memory, { enabled: false, dreamScope: "memory" });
		const before = await chat();
		assert.equal(before.memory, false, "the server's switch is off");
		await say(before.replica, "!tool memory command=view path=/memories");
		assert.match(await lastResult(before.replica.id), /not|unknown|available/i, "no memory tool in a chat without memory");

		const on = await client.request("settings.configure", { memory: { enabled: true } });
		assert.deepEqual(on.memory, { enabled: true, dreamScope: "memory" });
		assert.equal((await chat()).memory, true, "on by default while the server's switch is on");
		assert.equal((await chat({ memory: false })).memory, false);
	});

	test("a chat writes memory, with attribution; its prompt shows the top and keeps it while writes go on elsewhere", async () => {
		const { replica: a } = await chat();
		await tool(a, { command: "create", path: "/memories/profile.md", file_text: "Name: Ada" });
		assert.equal(await lastResult(a.id), "Created /memories/profile.md.");
		const { changes } = await client.request("memory.changes", {});
		assert.equal(changes[0].path, "/memories/profile.md");
		assert.equal(changes[0].conversationId, a.id);
		const call = (await entries(a.id)).findLast((entry) => entry.kind === "pi.assistant" && JSON.stringify(entry.model).includes("toolCall"))!;
		assert.equal(changes[0].entryId, call.id, "the entry with the call");

		const { replica: b } = await chat();
		await say(b, "hello");
		const [shown] = await memorySections(b.id);
		assert.match(shown!, /<file path="\/memories\/profile.md">\nName: Ada\n<\/file>/);
		assert.match(shown!, /What to keep/);

		// A writes again; B's prompt does not move.
		await tool(a, { command: "str_replace", path: "/memories/profile.md", old_str: "Ada", new_str: "Ada Lovelace" });
		assert.equal(await lastResult(a.id), "Changed /memories/profile.md.");
		await say(b, "again");
		assert.equal((await memorySections(b.id)).length, 1, "no memory delta in a running chat");

		// B saw the old version in its prompt: its change is refused with the file as it is now, then goes through.
		await tool(b, { command: "str_replace", path: "/memories/profile.md", old_str: "Name", new_str: "Full name" });
		assert.match(await lastResult(b.id), /^Refused: \/memories\/profile.md changed since you last saw it[\s\S]*Ada Lovelace/);
		await tool(b, { command: "str_replace", path: "/memories/profile.md", old_str: "Name", new_str: "Full name" });
		assert.equal(await lastResult(b.id), "Changed /memories/profile.md.");
		const file = await client.request("memory.file", { path: "/memories/profile.md" });
		assert.equal(file.content, "Full name: Ada Lovelace");
		assert.equal(file.versions.length, 3);
	});

	test("after a compaction cuts the section out, the next request shows the store as it is then", async () => {
		const { replica } = await chat();
		for (const word of ["alpha", "beta", "gamma", "delta"]) await say(replica, `${word} ${"filler ".repeat(60)}`);
		await client.request("memory.write", { path: "/memories/preferences.md", content: "Short answers" });
		await say(replica, "epsilon");
		assert.equal((await memorySections(replica.id)).length, 1);
		assert.doesNotMatch((await memorySections(replica.id))[0]!, /Short answers/);
		await client.request("conversation.compact", { conversationId: replica.id });
		await until(replica, () => replica.ordered().some((entry) => entry.kind === "pi.compaction") && idle(replica), 30_000);
		await say(replica, "zeta");
		const sections = await memorySections(replica.id);
		assert.equal(sections.length, 2);
		assert.match(sections[1]!, /Short answers/);
	});

	test("view, rename and delete; the tree as Settings list it", async () => {
		const { replica } = await chat();
		await tool(replica, { command: "create", path: "/memories/topics/diet.md", file_text: "---\ndescription: Diet; read before food\n---\n- vegetarian" });
		await tool(replica, { command: "view", path: "/memories" });
		assert.match(await lastResult(replica.id), /\/memories\/topics\/diet.md\tDiet; read before food/);
		await tool(replica, { command: "rename", old_path: "/memories/topics", new_path: "/memories/areas" });
		assert.equal(await lastResult(replica.id), "Renamed /memories/topics to /memories/areas.");
		const { files } = await client.request("memory.files", {});
		assert.ok(files.some((each: { path: string; description?: string }) => each.path === "/memories/areas/diet.md" && each.description === "Diet; read before food"));
		await tool(replica, { command: "delete", path: "/memories/areas" });
		assert.equal(await lastResult(replica.id), "Deleted /memories/areas and its 1 file.");
	});

	test("a subagent and a fork keep the chat's memory", async () => {
		const { replica } = await chat();
		await say(replica, "& helper: look around");
		const subagents = (await host.storage.scanConversations({ ownerConversationId: replica.id as ConversationId }, 10, undefined, BACKGROUND_CONTEXT)).items;
		assert.equal(subagents.length, 1);
		assert.ok(selectsMemory(await host.harness.snapshot(AgentDoc, subagents[0]!.id, BACKGROUND_CONTEXT)));
		const plain = await chat({ memory: false });
		await say(plain.replica, "& helper: look around");
		const plainSubagents = (await host.storage.scanConversations({ ownerConversationId: plain.replica.id as ConversationId }, 10, undefined, BACKGROUND_CONTEXT)).items;
		assert.equal(selectsMemory(await host.harness.snapshot(AgentDoc, plainSubagents[0]!.id, BACKGROUND_CONTEXT)), false);
		const at = (await entries(replica.id)).at(-1)!.id;
		const { dialog } = await client.request("conversation.fork", { conversationId: replica.id, at });
		assert.equal(dialog.memory, true);
	});

	test("a dream reviews every chat with memory that has something new, hidden; widened, every chat; what it reviewed counts once it ends well", async () => {
		const plain = await chat({ memory: false });
		await say(plain.replica, "a chat without memory");
		// The subagents' reports and their chats' answers to them are in.
		await host.harness.waitForIdle(BACKGROUND_CONTEXT);
		const dream = async (): Promise<string> => {
			const { conversationId } = await client.request("memory.dream", {});
			assert.equal((await host.harness.snapshot(MetaDoc, conversationId as ConversationId, BACKGROUND_CONTEXT))?.hidden, true);
			await (await host.harness.conversation(conversationId as ConversationId, BACKGROUND_CONTEXT))!.waitForIdle(BACKGROUND_CONTEXT);
			// Its answer is in; its end is counted a moment later.
			for (let tries = 0; tries < 50 && host.memory.store.dreams()[0]?.ended === undefined; tries++) await new Promise((resolve) => setTimeout(resolve, 20));
			assert.equal(host.memory.store.dreams()[0]?.ok, true);
			return JSON.stringify((await entries(conversationId)).find((entry) => entry.kind === "pi.user")!.model);
		};
		const first = await dream();
		assert.match(first, /Chats to review/);
		assert.doesNotMatch(first, new RegExp(`/${plain.replica.id}/`), "a chat without memory is not read");
		await assert.rejects(client.request("memory.dream", {}), /No chat has anything new/);
		await client.request("settings.configure", { memory: { dreamScope: "all" } });
		const widened = await dream();
		assert.match(widened, new RegExp(`/${plain.replica.id}/`), "every chat, once widened");
		assert.doesNotMatch(widened, /Memory review/);
		await client.request("settings.configure", { memory: { dreamScope: "memory" } });
	});

	test("with the server's switch off the tool says so; Settings still change the store", async () => {
		const { replica } = await chat();
		await client.request("settings.configure", { memory: { enabled: false } });
		await tool(replica, { command: "view", path: "/memories" });
		assert.match(await lastResult(replica.id), /Memory is turned off/);
		await client.request("memory.write", { path: "/memories/notes.md", content: "kept" });
		assert.equal((await client.request("memory.file", { path: "/memories/notes.md" })).content, "kept");
		await client.request("memory.write", { path: "/memories/notes.md", content: "kept, changed" });
		const { versions } = await client.request("memory.file", { path: "/memories/notes.md" });
		await assert.rejects(client.request("memory.redact", { seq: versions[0].seq }), /change the file first/);
		await client.request("memory.redact", { seq: versions[1].seq });
		assert.equal((await client.request("memory.file", { path: "/memories/notes.md" })).versions[1].redacted, true);
		await client.request("settings.configure", { memory: { enabled: true } });
	});
});

test("a dream left going by a stopped server is followed after the restart", async () => {
	const dir = mkdtempSync(join(tmpdir(), "tau-memory-"));
	try {
		let host = await openHost({ database: join(dir, "tau.db"), devTokensPerSecond: 20_000, cwd: tmpdir(), modelCatalog: false });
		const conversation = await host.harness.createConversation({ ownership: { kind: "ownerless" }, agent: { model: DEV_MODEL } }, BACKGROUND_CONTEXT);
		await conversation.submit({ type: "input", content: "reviewed" }, BACKGROUND_CONTEXT);
		await conversation.waitForIdle(BACKGROUND_CONTEXT);
		host.memory.store.addDream({ conversation: conversation.id, started: Date.now(), covers: { "5": 42 } });
		await host.close();
		host = await openHost({ database: join(dir, "tau.db"), devTokensPerSecond: 20_000, cwd: tmpdir(), modelCatalog: false });
		try {
			for (let tries = 0; tries < 100 && host.memory.store.dreams()[0]?.ended === undefined; tries++) await new Promise((resolve) => setTimeout(resolve, 10));
			assert.equal(host.memory.store.dreams()[0]?.ok, true);
			assert.equal(host.memory.store.reviewed(5), 42);
		} finally {
			await host.close();
		}
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});
