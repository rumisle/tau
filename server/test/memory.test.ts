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
import { dreamTimes } from "../src/memory/dream.ts";
import { estimateTokens, renderTree, selectsMemory } from "../src/memory/extension.ts";
import { description, MemoryStore, normalizePath } from "../src/memory/store.ts";
import { type Server, serve } from "../src/server.ts";

describe("memory store", () => {
	test("paths start at /", () => {
		assert.equal(normalizePath("//topics/diet.md/"), "/topics/diet.md");
		assert.equal(normalizePath("/"), "/");
		assert.throws(() => normalizePath("topics/diet.md"));
		assert.throws(() => normalizePath("/topics/../x"));
	});

	test("a description is the front matter's", () => {
		assert.equal(description("---\ndescription: Diet; read before food\n---\n- vegetarian"), "Diet; read before food");
		assert.equal(description("- no front matter"), undefined);
		assert.equal(description("---\nnot: [valid\n---\n"), undefined);
	});

	test("each dream counts the files it changed", () => {
		const store = new MemoryStore();
		store.addDream(7, 1);
		store.addDream(8, 2);
		store.change({ conversation: 7 }, [{ path: "/a.md", content: "a" }, { path: "/b.md", content: "b" }]);
		store.change({ conversation: 7 }, [{ path: "/a.md", content: "a2", version: store.file("/a.md")!.seq }]);
		store.change({ conversation: 9 }, [{ path: "/c.md", content: "c" }]);
		assert.deepEqual([...store.dreamFiles()], [[7, 2]]);
	});

	test("a change names the version it was based on; a new file names none", () => {
		const store = new MemoryStore();
		const path = "/topics/diet.md";
		const created = store.change({ conversation: 1 }, [{ path, content: "eats meat" }]);
		assert.ok("versions" in created);
		const v1 = created.versions[0]!;
		const exists = store.change({ conversation: 2 }, [{ path, content: "x" }]);
		assert.ok("refused" in exists && exists.refused.reason === "exists" && exists.refused.current?.seq === v1);
		assert.ok("versions" in store.change({ conversation: 2 }, [{ path, content: "vegetarian", version: v1 }]));
		const stale = store.change({ conversation: 1 }, [{ path, content: "eats meat, no eggs", version: v1 }]);
		assert.ok("refused" in stale && stale.refused.reason === "stale" && stale.refused.current?.content === "vegetarian");
		const missing = store.change({}, [{ path: "/nothing.md", content: "x", version: 3 }]);
		assert.ok("refused" in missing && missing.refused.reason === "missing");
		assert.deepEqual(store.history(path).map((each) => [each.content, each.conversation ?? null]), [["vegetarian", 2], ["eats meat", 1]]);
		store.close();
	});

	test("a past version is redacted alone; the file as it is now is not", () => {
		const store = new MemoryStore();
		const path = "/profile.md";
		const first = store.change({ conversation: 1 }, [{ path, content: "Ada\ndiagnosis X" }]);
		assert.ok("versions" in first);
		store.change({ conversation: 1 }, [{ path, content: "Ada", version: first.versions[0] }]);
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

	test("the prompt has the top files whole with their versions, the others by description, cut at the budget", () => {
		const store = new MemoryStore();
		store.change({}, [
			{ path: "/profile.md", content: "Name: Ada" },
			{ path: "/topics/diet.md", content: "---\ndescription: Diet; read before food\n---\n- vegetarian" },
			{ path: "/people/bob.md", content: "Bob" },
		]);
		const tree = renderTree(store);
		assert.match(tree, new RegExp(`<file path="/profile.md" version="${store.file("/profile.md")!.seq}">\nName: Ada\n</file>`));
		assert.match(tree, /- \/topics\/diet.md: Diet; read before food/);
		assert.match(tree, /- \/people\/bob.md\n/);
		assert.doesNotMatch(tree, /vegetarian/);
		store.change({}, [{ path: "/preferences.md", content: Array.from({ length: 200 }, (_, index) => `line ${index} of a long file`).join("\n") }]);
		const cut = renderTree(store, 300);
		assert.ok(estimateTokens(cut) < 340);
		assert.match(cut, /more lines not shown: the top of the tree is over its budget/);
		store.close();
	});

	test("dreams are at 5:12 in the server's time zone", () => {
		const zone = "Asia/Shanghai";
		// 2026-12-12 10:00 in Shanghai.
		const now = Date.UTC(2026, 11, 12, 2, 0);
		const { last, next } = dreamTimes(now, zone);
		assert.equal(last, Date.UTC(2026, 11, 11, 21, 12));
		assert.equal(next, Date.UTC(2026, 11, 12, 21, 12));
		// Before 5:12: yesterday's and today's.
		const early = dreamTimes(Date.UTC(2026, 11, 11, 20, 0), zone);
		assert.equal(early.last, Date.UTC(2026, 11, 10, 21, 12));
		assert.equal(early.next, Date.UTC(2026, 11, 11, 21, 12));
		// A zone with daylight saving: 5:12 is 5:12 on either side of it.
		const spring = dreamTimes(Date.UTC(2026, 2, 9, 12, 0), "America/New_York");
		assert.equal(spring.last, Date.UTC(2026, 2, 9, 9, 12));
		assert.equal(spring.next, Date.UTC(2026, 2, 10, 9, 12));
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
	const version = (path: string) => host.memory.store.file(path)!.seq;

	test("off until Settings turn it on; a chat takes its switch when it is created", async () => {
		const hello = await client.request("settings.configure", {});
		assert.deepEqual(hello.memory, { enabled: false, dreamScope: "memory" });
		const before = await chat();
		assert.equal(before.memory, false, "the server's switch is off");
		await say(before.replica, "!tool memory command=view path=/");
		assert.match(await lastResult(before.replica.id), /not|unknown|available/i, "no memory tool in a chat without memory");

		const on = await client.request("settings.configure", { memory: { enabled: true } });
		assert.deepEqual(on.memory, { enabled: true, dreamScope: "memory" });
		assert.equal((await chat()).memory, true, "on by default while the server's switch is on");
		assert.equal((await chat({ memory: false })).memory, false);
	});

	test("a chat writes memory, linked to the entry with its call; its prompt shows the top and keeps it while writes go on elsewhere", async () => {
		const { replica: a } = await chat();
		await tool(a, { command: "create", path: "/profile.md", file_text: "Name: Ada" });
		const v1 = version("/profile.md");
		assert.equal(await lastResult(a.id), `Created /profile.md (version ${v1}).`);
		const { changes } = await client.request("memory.changes", {});
		assert.equal(changes[0].path, "/profile.md");
		assert.equal(changes[0].conversationId, a.id);
		const call = (await entries(a.id)).findLast((entry) => entry.kind === "pi.assistant" && JSON.stringify(entry.model).includes("toolCall"))!;
		assert.equal(changes[0].entryId, call.id, "the entry with the call");

		const { replica: b } = await chat();
		await say(b, "hello");
		const [shown] = await memorySections(b.id);
		assert.match(shown!, new RegExp(`<file path="/profile.md" version="${v1}">\nName: Ada\n</file>`));
		assert.match(shown!, /What to keep/);

		// A writes again; B's prompt does not move.
		await tool(a, { command: "str_replace", path: "/profile.md", version: v1, old_str: "Ada", new_str: "Ada Lovelace" });
		const v2 = version("/profile.md");
		assert.equal(await lastResult(a.id), `Changed /profile.md (version ${v2}).`);
		await say(b, "again");
		assert.equal((await memorySections(b.id)).length, 1, "no memory delta in a running chat");

		// B changes the version its prompt showed: refused with the file as it is now, then made on that.
		await tool(b, { command: "str_replace", path: "/profile.md", version: v1, old_str: "Name", new_str: "Full name" });
		assert.match(await lastResult(b.id), new RegExp(`^Refused: /profile.md is at version ${v2} now, not ${v1}[\\s\\S]*Ada Lovelace[\\s\\S]*version: ${v2}`));
		await tool(b, { command: "str_replace", path: "/profile.md", old_str: "Name", new_str: "Full name" });
		assert.match(await lastResult(b.id), /^Refused: \/profile.md exists, at version/, "a change to a file names its version");
		await tool(b, { command: "str_replace", path: "/profile.md", version: v2, old_str: "Name", new_str: "Full name" });
		assert.equal(await lastResult(b.id), `Changed /profile.md (version ${version("/profile.md")}).`);
		const file = await client.request("memory.file", { path: "/profile.md" });
		assert.equal(file.content, "Full name: Ada Lovelace");
		assert.equal(file.versions.length, 3);
	});

	test("after a compaction cuts the section out, the next request shows the store as it is then", async () => {
		const { replica } = await chat();
		for (const word of ["alpha", "beta", "gamma", "delta"]) await say(replica, `${word} ${"filler ".repeat(60)}`);
		await client.request("memory.write", { path: "/preferences.md", content: "Short answers" });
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

	test("view, rename and delete, file by file; the tree as Settings list it", async () => {
		const { replica } = await chat();
		await tool(replica, { command: "create", path: "/topics/diet.md", file_text: "---\ndescription: Diet; read before food\n---\n- vegetarian" });
		await tool(replica, { command: "view", path: "/" });
		assert.match(await lastResult(replica.id), new RegExp(`\\t${version("/topics/diet.md")}\\t/topics/diet.md\\tDiet; read before food`));
		await tool(replica, { command: "rename", old_path: "/topics", new_path: "/areas", version: 1 });
		assert.match(await lastResult(replica.id), /is a directory: rename its files one by one/);
		await tool(replica, { command: "rename", old_path: "/topics/diet.md", new_path: "/areas/diet.md", version: version("/topics/diet.md") });
		assert.match(await lastResult(replica.id), /^Renamed \/topics\/diet.md to \/areas\/diet.md/);
		const { files } = await client.request("memory.files", {});
		assert.ok(files.some((each: { path: string; description?: string }) => each.path === "/areas/diet.md" && each.description === "Diet; read before food"));
		await tool(replica, { command: "delete", path: "/areas/diet.md", version: version("/areas/diet.md") });
		assert.equal(await lastResult(replica.id), "Deleted /areas/diet.md.");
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

	test("a dream is told when the last one was; it finds and reads only chats in its scope; widened, every chat", async () => {
		const plain = await chat({ memory: false });
		await say(plain.replica, "kumquat without memory");
		const withMemory = await chat();
		await say(withMemory.replica, "kumquat with memory");
		await host.harness.waitForIdle(BACKGROUND_CONTEXT);
		const dream = async (): Promise<number> => {
			const { conversationId } = await client.request("memory.dream", {});
			assert.equal((await host.harness.snapshot(MetaDoc, conversationId as ConversationId, BACKGROUND_CONTEXT))?.hidden, true);
			await (await host.harness.conversation(conversationId as ConversationId, BACKGROUND_CONTEXT))!.waitForIdle(BACKGROUND_CONTEXT);
			// Its answer is in; its end is counted a moment later.
			for (let tries = 0; tries < 50 && host.memory.store.dreams()[0]?.ended === undefined; tries++) await new Promise((resolve) => setTimeout(resolve, 20));
			assert.equal(host.memory.store.dreams()[0]?.ok, true);
			return conversationId;
		};
		const chats = async (caller: number) => {
			const found = await host.history.search(caller as ConversationId, { query: "kumquat" }, BACKGROUND_CONTEXT);
			return new Set(found.hits.map((hit) => hit.chat.link));
		};
		const first = await dream();
		assert.match(JSON.stringify((await entries(first)).find((entry) => entry.kind === "pi.user")!.model), /There was no dream before this one/);
		const inScope = await chats(first);
		assert.ok(inScope.has(host.history.link(withMemory.replica.id)));
		assert.ok(!inScope.has(host.history.link(plain.replica.id)), "a chat without memory is out of the scope");
		assert.ok((await chats(withMemory.replica.id)).has(host.history.link(plain.replica.id)), "a chat's own search is not scoped");
		await assert.rejects(host.history.read(first as ConversationId, { link: host.history.link(plain.replica.id) }, BACKGROUND_CONTEXT), /out of this dream's scope/, "nor read by its link");
		await host.history.read(first as ConversationId, { link: host.history.link(withMemory.replica.id) }, BACKGROUND_CONTEXT);

		await client.request("settings.configure", { memory: { dreamScope: "all" } });
		const second = await dream();
		assert.match(JSON.stringify((await entries(second)).find((entry) => entry.kind === "pi.user")!.model), /The last dream was at/);
		assert.ok((await chats(second)).has(host.history.link(plain.replica.id)), "every chat, once widened");
		await host.history.read(second as ConversationId, { link: host.history.link(plain.replica.id) }, BACKGROUND_CONTEXT);
		const { dreams } = await client.request("memory.dreams", {});
		assert.deepEqual(dreams.map((each: { conversationId: number }) => each.conversationId).slice(0, 2), [second, first], "every dream, newest first");
		assert.equal(dreams[0].ok, true);
		assert.equal(typeof dreams[0].files, "number");
		await client.request("settings.configure", { memory: { dreamScope: "memory" } });
	});

	test("with the server's switch off the tool says so; Settings still change the store, by version", async () => {
		const { replica } = await chat();
		await client.request("settings.configure", { memory: { enabled: false } });
		await tool(replica, { command: "view", path: "/" });
		assert.match(await lastResult(replica.id), /Memory is turned off/);
		const { seq } = await client.request("memory.write", { path: "/notes.md", content: "kept" });
		await assert.rejects(client.request("memory.write", { path: "/notes.md", content: "again" }), /exists, at version/);
		await client.request("memory.write", { path: "/notes.md", content: "kept, changed", seq });
		const { versions } = await client.request("memory.file", { path: "/notes.md" });
		await assert.rejects(client.request("memory.redact", { seq: versions[0].seq }), /change the file first/);
		await client.request("memory.redact", { seq: versions[1].seq });
		assert.equal((await client.request("memory.file", { path: "/notes.md" })).versions[1].redacted, true);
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
		host.memory.store.addDream(conversation.id, Date.now());
		await host.close();
		host = await openHost({ database: join(dir, "tau.db"), devTokensPerSecond: 20_000, cwd: tmpdir(), modelCatalog: false });
		try {
			for (let tries = 0; tries < 100 && host.memory.store.dreams()[0]?.ended === undefined; tries++) await new Promise((resolve) => setTimeout(resolve, 10));
			assert.equal(host.memory.store.dreams()[0]?.ok, true);
			assert.ok(host.memory.store.lastGoodDream() !== undefined);
		} finally {
			await host.close();
		}
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});
