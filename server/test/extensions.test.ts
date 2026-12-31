import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { ConversationReplica, TauClient } from "../src/client.ts";
import { ServerExtensions } from "../src/extensions/serve.ts";
import { type Host, openHost } from "../src/host.ts";
import { type Server, serve } from "../src/server.ts";

// Extensions with a server half, in a server with a chat (docs/extensions-server.md). Needs nsh.

const at = mkdtempSync(join(tmpdir(), "tau-server-ext-"));
const dir = join(at, "own");
type Any = Record<string, any>;
let host: Host;
let extensions: ServerExtensions;
let server: Server;
let client: TauClient;
let chat: ConversationReplica;
let offer: Any;
const values = new Map<string, unknown>();

async function open() {
	host = await openHost({
		database: join(at, "tau.db"),
		modelCatalog: false,
		extensions: async (halves) => void (extensions = await ServerExtensions.open(halves, { dir, state: join(at, "state"), port: 1, pause: 500 })),
	});
	server = await serve(host, { extensions });
	client = await TauClient.connect(server.url);
	client.on((push) => {
		const { event, value, now } = push as Any;
		// The app of this test says of all that it runs.
		if (event === "extensions") for (const { id, hash, build } of (offer = push as Any).extensions) if (build) void client.request("extensions.report", { id, hash, state: "running" }).catch(() => {});
		if (event === "extensions.value") values.set(value, now);
	});
	offer = await client.request("extensions.subscribe", {});
}
async function close() {
	client.close();
	await server.close();
	extensions.close();
	await host.close();
}
before(async () => {
	mkdirSync(dir);
	await open();
	const { dialog } = (await client.request("conversation.create", {})) as Any;
	chat = new ConversationReplica(dialog.conversation.id);
	await chat.sync(client);
});
after(async () => {
	await close();
	rmSync(at, { recursive: true, force: true });
});

const until = async (what: string, is: () => unknown, ms = 5000) => {
	for (const end = Date.now() + ms; !is(); await new Promise((r) => setTimeout(r, 10))) if (Date.now() > end) assert.fail(`never: ${what}`);
};
const write = (id: string, start: string, top = "") => {
	mkdirSync(join(dir, id), { recursive: true });
	writeFileSync(join(dir, id, "extension.json"), JSON.stringify({ title: id, about: "x" }));
	writeFileSync(join(dir, id, "server.ts"), `import { extension, obj, tool, tools } from "tau/server";\nimport { value, method } from "tau";\n${top}\nexport default extension((tau) => { ${start} });\n`);
};
const running = (id: string) => offer.extensions.find((x: Any) => x.id === id)?.hash;
const says = (name: string, run: string) => `tau.add(tools, tool({ name: "${name}", about: "x", takes: obj({}), run: ${run} }));`;
const apply = async () => ((await client.request("extensions.apply", {})) as Any).applied as Any[];
const call = async (method: string, args?: unknown) => ((await client.request("extensions.call", { method, args })) as Any).result;
let asks = 0;
/** What a tool answered in the chat. */
async function use(tool: string, args = "{}"): Promise<string> {
	const results = () => chat.ordered().filter((e) => e.kind === "pi.tool-result") as Any[];
	const before = results().length;
	await client.request("conversation.submit", { conversationId: chat.id, requestId: `ask-${asks++}-${Date.now()}`, content: `!tool ${tool} ${args}` });
	await until(`an answer of ${tool}`, () => results().length > before && !(chat.docs["pi.live"] as Any)?.run);
	return results().at(-1)!.model[0].content.map((p: Any) => p.text).join("");
}

test("a shopping list: the agent adds, the app sees and removes, and a restart keeps it", async () => {
	cpSync(new URL("../../extension-host/examples/shopping", import.meta.url), join(dir, "shopping"), { recursive: true });
	assert.deepEqual(await apply(), [{ id: "shopping", state: "running" }]);
	await client.request("extensions.watch", { value: "shopping.items" });
	assert.deepEqual(values.get("shopping.items"), []);
	assert.equal(await use("shopping_list", JSON.stringify({ add: "Milk\nBread" })), "Milk\nBread");
	await until("both", () => (values.get("shopping.items") as Any[]).length === 2);
	const [milk] = values.get("shopping.items") as Any[];
	await call("shopping.remove", { id: milk!.id });
	await call("shopping.add", { text: "Eggs" });
	await until("eggs", () => (values.get("shopping.items") as Any[]).map((x) => x.text).join() === "Bread,Eggs");
	await close();
	await open();
	await chat.sync(client);
	assert.equal(await use("shopping_list", '{"add":""}'), "Bread\nEggs");
});

test("a new version takes the place of one that works on something", async () => {
	write("slow", says("slow", `async () => { await new Promise((r) => setTimeout(r, 400)); return "first"; }`));
	assert.deepEqual(await apply(), [{ id: "slow", state: "serves" }]);
	assert.deepEqual(offer.extensions.find((x: Any) => x.id === "slow").about, { title: "slow", about: "x" });
	const answer = use("slow");
	await new Promise((r) => setTimeout(r, 150));
	write("slow", says("slow", `() => "second"`));
	const applied = apply();
	assert.equal(await answer, "first");
	await applied;
	assert.equal(await use("slow"), "second");
});

test("what does not start is not used, and what was used goes on", async () => {
	const why = async (id: string) => (await apply()).find((x) => x.id === id && x.state === "failed")?.why as string;
	write("slow", `tau.nothing();`);
	assert.match(await why("slow"), /^server\.ts\(4,.*'nothing' does not exist/);
	write("slow", `throw new Error("No key");`);
	assert.equal(await why("slow"), "No key");
	write("slow", says("bash", `() => "mine"`));
	assert.match(await why("slow"), /a tool named bash already/);
	write("slow", `tau.provide(value<number>("chat.x"), () => 1);`);
	assert.match(await why("slow"), /Only chat can have chat\.x/);
	write("slow", `for (;;);`);
	assert.match(await why("slow"), /ran for 0.5 seconds without a pause/);
	assert.equal(await use("slow"), "second");
});

test("what throws hurts only itself, and is taken back if it is new", async () => {
	write("slow", `${says("slow", `() => { throw new Error("Out of milk"); }`)} tau.handle(method("slow.ask"), () => { throw new Error("Not now"); });`);
	await apply();
	assert.match(await use("slow"), /Out of milk/);
	await assert.rejects(call("slow.ask"), /Not now/);
	await assert.rejects(call("slow.nothing"), /Nobody answers slow\.nothing/);
	const good = running("slow");
	write("slow", `tau.provide(value<number>("slow.x"), () => { throw new Error("In a value"); });`);
	await apply();
	await client.request("extensions.watch", { value: "slow.x" });
	await until("taken back", () => offer.undone.slow === "In a value" && running("slow") === good);
	assert.match(await use("slow"), /Out of milk/);
});

test("off is off for everybody, also after a restart, and a removed one leaves nothing", async () => {
	write("slow", `${says("slow", `() => "here"`)} const t = setInterval(() => { ticks++; }, 5); tau.cleanup(() => clearInterval(t)); tau.provide(value<number>("slow.x"), () => ticks);`, "let ticks = 0;");
	await apply();
	await client.request("extensions.watch", { value: "slow.x" });
	await client.request("extensions.turn", { id: "slow", on: false });
	await until("told", () => offer.off?.includes("slow"));
	assert.equal(values.get("slow.x"), undefined);
	assert.match(await use("slow"), /not available/);
	await close();
	await open();
	await chat.sync(client);
	assert.match(await use("slow"), /not available/);
	await client.request("extensions.turn", { id: "slow", on: true });
	assert.equal(await use("slow"), "here");
	rmSync(join(dir, "slow"), { recursive: true });
	assert.deepEqual(await apply(), [{ id: "slow", state: "removed" }]);
	assert.match(await use("slow"), /not available/);
	assert.ok(!host.registry.snapshot().installed().some((x) => x.name === "x.slow"));
});

test("subagents are off for every chat, go on with what they do, and are heard of once it is on again", async () => {
	const answers = () => chat.ordered().filter((e) => e.kind === "tau.subagent-report").length;
	assert.match(await use("subagent", '{"action":"spawn","name":"slow","message":"~1 done"}'), /Started slow/);
	await client.request("extensions.turn", { id: "subagents", on: false });
	assert.match(await use("subagent", '{"action":"status"}'), /not available/);
	await new Promise((r) => setTimeout(r, 1300));
	assert.equal(answers(), 0);
	await client.request("extensions.turn", { id: "subagents", on: true });
	await until("the answer", () => answers() === 1);
	assert.match(await use("subagent", '{"action":"status"}'), /^slow: idle/);
	await client.request("settings.configure", { subagentDepth: 3 });
	await client.request("extensions.watch", { value: "subagents.depth" });
	assert.equal(values.get("subagents.depth"), 3);
	await close();
	await open();
	await chat.sync(client);
	assert.equal(((await client.request("settings.configure", {})) as Any).subagentDepth, 3);
	assert.equal(answers(), 1);
});

test("the user's own version of one that comes with tau takes its place, and its again when it is gone", async () => {
	await client.request("extensions.copy", { id: "subagents" });
	const file = join(dir, "subagents", "subagent.server.ts");
	writeFileSync(file, readFileSync(file, "utf8").replace("`Started ${name}. ", "`Off goes ${name}. "));
	assert.deepEqual(await apply(), [{ id: "subagents", state: "running" }]);
	const answers = () => chat.ordered().filter((e) => e.kind === "tau.subagent-report").length;
	const before = answers();
	assert.match(await use("subagent", '{"action":"spawn","name":"mine","message":"hi"}'), /Off goes mine/);
	await until("its answer", () => answers() === before + 1);
	assert.equal(((await client.request("settings.configure", {})) as Any).subagentDepth, 3, "what it kept is there");
	rmSync(join(dir, "subagents"), { recursive: true });
	await apply();
	assert.match(await use("subagent", '{"action":"spawn","name":"again","message":"hi"}'), /Started again/);
	await until("its answer", () => answers() === before + 2);
});

test("a widget: versions, a state that devices and the agent change at once, and what it says in its chat", async () => {
	const widget = (args: Any) => use("widget", JSON.stringify(args));
	assert.match(await widget({ action: "write", name: "Packing", html: "<h2>Packing</h2><p>Old</p>" }), /Widget 1, version 1/);
	const done = chat.ordered().filter((e) => e.kind === "pi.tool-result").at(-1) as Any;
	assert.deepEqual(done.model[0].details, { widget: "1", version: 1 });
	assert.match(await widget({ action: "edit", id: "1", edits: [{ old: "p>", new: "b>" }] }), /occurs 2 times/);
	assert.match(await widget({ action: "edit", id: "1", edits: [{ old: "Old", new: "$& New" }] }), /version 2/);
	assert.equal(await widget({ action: "read", id: "1" }), "<h2>Packing</h2><p>$& New</p>");
	assert.equal(await call("widgets.source", { id: "1", version: 1 }), "<h2>Packing</h2><p>Old</p>");

	await client.request("extensions.watch", { value: "widgets.state/1" });
	assert.deepEqual(values.get("widgets.state/1"), { value: {}, revision: 0 });
	const revisions = await Promise.all(["a", "b", "c"].map((x) => call("widgets.change", { id: "1", patch: { packed: { [x]: true } } })));
	assert.deepEqual([...revisions].sort(), [1, 2, 3]);
	await widget({ action: "change_state", id: "1", patch: { packed: { b: null }, note: [1, { x: 2 }] } });
	await until("all", () => (values.get("widgets.state/1") as Any).revision === 4);
	assert.deepEqual((values.get("widgets.state/1") as Any).value, { packed: { a: true, c: true }, note: [1, { x: 2 }] });
	await assert.rejects(call("widgets.change", { id: "1", patch: { big: "x".repeat(600_000) } }), /at most/);
	await assert.rejects(call("widgets.change", { id: "7", patch: {} }), /no widget 7/);

	await call("widgets.report", { id: "1", version: 1, error: "of an old one" });
	await call("widgets.report", { id: "1", version: 2, error: "x is not defined" });
	await call("widgets.report", { id: "1", version: 2, error: "x is not defined" });
	assert.deepEqual(JSON.parse(await widget({ action: "read_state", id: "1" })).errors, ["x is not defined"]);

	for (let i = 0; i < 2; i++) await call("widgets.send", { id: "1", version: 2, value: { packed: 2 }, once: "k" });
	const said = () => chat.ordered().filter((e) => e.kind === "pi.user" && JSON.stringify(e.model).includes("From “Packing” (widget 1, version 2)"));
	await until("said", () => said().length === 1 && !(chat.docs["pi.live"] as Any)?.run);

	await close();
	await open();
	await chat.sync(client);
	await client.request("extensions.watch", { value: "widgets.state/1" });
	assert.equal((values.get("widgets.state/1") as Any).revision, 4);
	assert.match(await widget({ action: "list" }), /^1: Packing, version 2, of this chat$/);
	assert.equal(said().length, 1);
	await widget({ action: "remove", id: "1" });
	assert.equal(await widget({ action: "list" }), "There are none");
	assert.equal(values.get("widgets.state/1"), undefined);
	assert.match(await widget({ action: "write", name: "Next", html: "x" }), /Widget 2,/);
	// Two at once: each is made from what the other left.
	await client.request("extensions.watch", { value: "widgets.all" });
	await widget({ action: "write", id: "2", html: "<b>one</b><i>two</i>" });
	const both = ["one:1", "two:2"].map((x) => x.split(":")).map(([old, to]) => `tools.widget(${JSON.stringify({ action: "edit", id: "2", edits: [{ old, new: to }] })})`);
	await client.request("conversation.submit", { conversationId: chat.id, requestId: "both", content: `!code return await Promise.all([${both}])` });
	await until("both edits", () => (values.get("widgets.all") as Any[])[0]?.versions.length === 4);
	assert.equal(await widget({ action: "read", id: "2" }), "<b>1</b><i>2</i>");
});

test("one that hung the server is left out when it starts again", async () => {
	write("slow", says("slow", `() => "good"`));
	await apply();
	write("slow", says("slow", `() => "bad"`));
	await apply();
	const hash = running("slow");
	await close();
	writeFileSync(join(at, "state", "hung.json"), JSON.stringify([{ id: "slow", hash }]));
	await open();
	await chat.sync(client);
	assert.match(offer.undone.slow, /hung/);
	assert.equal(await use("slow"), "good");
	assert.match(readFileSync(join(dir, ".bin/tau"), "utf8"), /PORT=1 /);
	assert.match(execFileSync("sh", ["-c", "tau ext 2>&1 || true"], { encoding: "utf8" }), /^tau ext apply <name>/);
});

test("what fails later, in a timer or after an await, does not end the server. What hangs then does, and it starts again without it", async () => {
	const at = mkdtempSync(join(tmpdir(), "tau-server-ext-"));
	const own = join(at, "own");
	const main = join(import.meta.dirname, "..", "src", "main.ts");
	let runs = 0;
	let to: TauClient | undefined;
	let said: Any = {};
	let child!: ReturnType<typeof spawn>;
	/** As systemd: it is started again whenever it ends. */
	const start = () => {
		child = spawn(process.execPath, ["--no-warnings", main, "--db", join(at, "tau.db"), "--port", "0", "--no-web", "--extensions", own], { env: { ...process.env, TAU_WATCHED: "2" }, stdio: ["ignore", "pipe", "ignore"] });
		child.on("exit", () => child.killed || start());
		child.stdout!.on("data", async (text: Buffer) => {
			const url = /listening on (\S+)/.exec(String(text))?.[1];
			if (url === undefined) return;
			to = await TauClient.connect(url);
			to.on((push) => void ((push as Any).event === "extensions" && (said = push)));
			said = await to.request("extensions.subscribe", {});
			runs++;
		});
	};
	const put = (body: string) => {
		mkdirSync(join(own, "later"), { recursive: true });
		writeFileSync(join(own, "later", "extension.json"), '{ "title": "Later", "about": "x" }');
		writeFileSync(join(own, "later", "server.ts"), `import { extension } from "tau/server";\nexport default extension((tau) => { ${body} });\n`);
	};
	try {
		mkdirSync(own);
		start();
		await until("the server", () => runs === 1, 10_000);
		put("tau.cleanup(() => {});");
		await to!.request("extensions.apply", {});
		const good = said.extensions[0].hash;
		for (const [body, why] of [[`setTimeout(() => { throw new Error("In a timer"); }, 50);`, "In a timer"], [`void (async () => { await null; throw new Error("After an await"); })();`, "After an await"]]) {
			put(body!);
			await to!.request("extensions.apply", {});
			await until(why!, () => said.undone.later === why && said.extensions[0]?.hash === good);
		}
		assert.equal(runs, 1);
		put(`setTimeout(() => { for (;;); }, 300);`);
		await to!.request("extensions.apply", {});
		await until("the next run", () => runs === 2, 20_000);
		assert.match(said.undone.later, /hung/);
		assert.equal(said.extensions[0].hash, good);
	} finally {
		child.kill("SIGKILL");
		rmSync(at, { recursive: true, force: true });
	}
});
