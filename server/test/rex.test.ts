// Rex on tau's port (src/rex-proxy.ts, docs/rex.md): a stand-in Rex on a Unix socket records what reaches it and
// echoes WebSocket messages, so these tests need no Rex installed.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer, type IncomingMessage, type Server as HttpServer } from "node:http";
import { connect } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, test } from "node:test";
import { WebSocket, WebSocketServer } from "ws";
import { type Host, openHost } from "../src/host.ts";
import { redactRexKey } from "../src/rex-proxy.ts";
import { type Server, serve } from "../src/server.ts";

const TOKEN = "a-token-long-enough-to-pass";

type FakeRex = { path: string; seen: { method: string; url: string; headers: IncomingMessage["headers"] }[]; close(): Promise<void> };

/** A stand-in Rex server: plain requests answer with their target, WebSockets echo what they get. */
async function fakeRex(path: string): Promise<FakeRex> {
	const seen: FakeRex["seen"] = [];
	const http: HttpServer = createServer((request, response) => {
		seen.push({ method: request.method!, url: request.url!, headers: request.headers });
		response.writeHead(200, { "Content-Type": "text/plain", "X-Rex": "yes" });
		response.end(`rex saw ${request.url}`);
	});
	const wss = new WebSocketServer({ noServer: true, handleProtocols: (protocols) => [...protocols][0] ?? false });
	http.on("upgrade", (request, socket, head) => {
		seen.push({ method: request.method!, url: request.url!, headers: request.headers });
		wss.handleUpgrade(request, socket, head, (ws) => ws.on("message", (data, binary) => ws.send(data, { binary })));
	});
	await new Promise<void>((resolve) => http.listen(path, resolve));
	return {
		path,
		seen,
		close: async () => {
			for (const client of wss.clients) client.terminate();
			http.closeAllConnections();
			await new Promise<void>((resolve) => http.close(() => resolve()));
		},
	};
}

/** The status code of a raw request's answer (0 when the server closed first). */
function status(port: number, request: string): Promise<number> {
	return new Promise((resolve, reject) => {
		const socket = connect(port, "127.0.0.1", () => socket.write(request));
		let reply = "";
		socket.on("data", (chunk) => {
			reply += chunk;
			const code = /^HTTP\/1\.1 (\d{3})/.exec(reply)?.[1];
			if (code === undefined) return;
			socket.destroy();
			resolve(Number(code));
		});
		socket.on("error", () => resolve(0));
		socket.on("close", () => resolve(0));
		socket.setTimeout(5_000, () => reject(new Error("no answer")));
	});
}

const handshake = (target: string, protocol = "rex.control.v1") =>
	`GET ${target} HTTP/1.1\r\nHost: localhost\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Version: 13\r\n` +
	`Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Protocol: ${protocol}\r\n\r\n`;

/** Opens a WebSocket, sends one message and returns the echo and the subprotocol the server picked. */
async function echo(url: string, message: string, protocol = "rex.control.v1"): Promise<{ reply: string; protocol: string }> {
	const ws = new WebSocket(url, protocol);
	try {
		await new Promise<void>((resolve, reject) => {
			ws.once("open", resolve);
			ws.once("error", reject);
		});
		const reply = new Promise<string>((resolve) => ws.once("message", (data) => resolve(data.toString())));
		ws.send(message);
		return { reply: await reply, protocol: ws.protocol };
	} finally {
		ws.close();
	}
}

const portOf = (server: Server) => Number(new URL(server.url).port);

describe("rex on tau's port", () => {
	let host: Host;
	let dir: string;
	let rex: FakeRex;
	let server: Server;
	let port: number;
	before(async () => {
		dir = mkdtempSync(join(tmpdir(), "tau-rex-"));
		rex = await fakeRex(join(dir, "rex.sock"));
		host = await openHost({ cwd: tmpdir() });
		server = await serve(host, { token: TOKEN, rexSocket: rex.path });
		port = portOf(server);
	});
	after(async () => {
		await server.close();
		await rex.close();
		await host.close();
		rmSync(dir, { recursive: true, force: true });
	});

	test("a WebSocket under /rex/<token>/ reaches Rex without the prefix, with its subprotocol", async () => {
		rex.seen.length = 0;
		const result = await echo(`ws://127.0.0.1:${port}/rex/${TOKEN}/api/control`, '{"type":"hello"}');
		assert.deepEqual(result, { reply: '{"type":"hello"}', protocol: "rex.control.v1" });
		assert.equal(rex.seen.length, 1);
		assert.equal(rex.seen[0]!.url, "/api/control");
		assert.equal(rex.seen[0]!.headers["sec-websocket-protocol"], "rex.control.v1");
	});

	test("binary data streams pass through unchanged, both ways", async () => {
		const ws = new WebSocket(`ws://127.0.0.1:${port}/rex/${TOKEN}/api/data`, "rex.data.terminal.v1");
		await new Promise<void>((resolve, reject) => {
			ws.once("open", resolve);
			ws.once("error", reject);
		});
		const bytes = Buffer.from(Array.from({ length: 300_000 }, (_, i) => i % 251));
		const reply = new Promise<Buffer>((resolve) => ws.once("message", (data) => resolve(data as Buffer)));
		ws.send(bytes);
		assert.ok((await reply).equals(bytes));
		ws.close();
	});

	test("a wrong or missing key is a 404, and Rex sees nothing", async () => {
		rex.seen.length = 0;
		for (const target of [`/rex/${TOKEN}x/api/control`, "/rex/api/control", "/rex/", "/rex", `/rex/${TOKEN.slice(1)}/api/control`]) {
			assert.equal(await status(port, handshake(target)), 404, `upgrade ${target}`);
			assert.equal(await status(port, `GET ${target} HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n`), 404, `GET ${target}`);
		}
		assert.equal(rex.seen.length, 0);
	});

	test("tau's own WebSocket still needs the token", async () => {
		assert.equal(await status(port, handshake("/", "tau.v1")), 401);
		const ws = new WebSocket(`ws://127.0.0.1:${port}`, "tau.v1", { headers: { authorization: `Bearer ${TOKEN}` } });
		await new Promise<void>((resolve, reject) => {
			ws.once("open", resolve);
			ws.once("error", reject);
		});
		ws.close();
	});

	test("a plain request under /rex/<token>/ is Rex's answer, query and all", async () => {
		rex.seen.length = 0;
		const response = await fetch(`http://127.0.0.1:${port}/rex/${TOKEN}/server_status?full=1`);
		assert.equal(response.status, 200);
		assert.equal(response.headers.get("x-rex"), "yes");
		assert.equal(await response.text(), "rex saw /server_status?full=1");
		assert.equal(rex.seen[0]!.url, "/server_status?full=1");
	});

	test("closing the server ends the connections piped to Rex", async () => {
		const other = await serve(host, { token: TOKEN, rexSocket: rex.path });
		const ws = new WebSocket(`ws://127.0.0.1:${portOf(other)}/rex/${TOKEN}/api/control`, "rex.control.v1");
		await new Promise<void>((resolve, reject) => {
			ws.once("open", resolve);
			ws.once("error", reject);
		});
		const closed = new Promise<void>((resolve) => ws.once("close", () => resolve()));
		await other.close();
		await closed;
	});

	test("the key never shows in a logged target", () => {
		assert.equal(redactRexKey(`/rex/${TOKEN}/api/control`), "/rex/…/api/control");
		assert.equal(redactRexKey(`http://host:7878/rex/${TOKEN}/api/data?x=1`), "http://host:7878/rex/…/api/data?x=1");
		assert.equal(redactRexKey(`/rex/${TOKEN}`), "/rex/…");
		assert.equal(redactRexKey("/files/abc"), "/files/abc");
	});
});

describe("rex on tau's port, other cases", () => {
	let host: Host;
	let dir: string;
	before(async () => {
		dir = mkdtempSync(join(tmpdir(), "tau-rex-"));
		host = await openHost({ cwd: tmpdir() });
	});
	after(async () => {
		await host.close();
		rmSync(dir, { recursive: true, force: true });
	});

	test("without Rex running, its requests get 502", async () => {
		const server = await serve(host, { token: TOKEN, rexSocket: join(dir, "missing.sock") });
		try {
			assert.equal(await status(portOf(server), handshake(`/rex/${TOKEN}/api/control`)), 502);
			assert.equal((await fetch(`http://127.0.0.1:${portOf(server)}/rex/${TOKEN}/server_status`)).status, 502);
		} finally {
			await server.close();
		}
	});

	test("a server without a token has Rex at /rex/ itself", async () => {
		const rex = await fakeRex(join(dir, "open.sock"));
		const server = await serve(host, { rexSocket: rex.path });
		try {
			const result = await echo(`ws://127.0.0.1:${portOf(server)}/rex/api/control`, "hi");
			assert.equal(result.reply, "hi");
			assert.equal(rex.seen[0]!.url, "/api/control");
		} finally {
			await server.close();
			await rex.close();
		}
	});

	test("without --rex, /rex is nobody's: a WebSocket there needs tau's token", async () => {
		const server = await serve(host, { token: TOKEN });
		try {
			assert.equal(await status(portOf(server), handshake(`/rex/${TOKEN}/api/control`)), 401);
		} finally {
			await server.close();
		}
	});
});
