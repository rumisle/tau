// Rex on tau's port (docs/rex.md): requests under /rex/<token>/ go, byte for byte, to a Rex server's Unix socket, so
// a Rex client reaches the machine at tau's own address. Rex clients send no credentials of their own (no header, and
// they refuse a password in the URL), but they keep a path in the server address, so the token travels in the path.
// Nothing of Rex's protocol is read here: the request head is written again without the prefix, then both sides are
// piped, so compression, pings and resumed streams stay Rex's business, and a newer Rex needs nothing new from tau.
import { timingSafeEqual } from "node:crypto";
import { request as httpRequest, type IncomingMessage, type ServerResponse } from "node:http";
import { connect, type Socket } from "node:net";
import type { Duplex } from "node:stream";

/** Where Rex is mounted on tau's port. */
export const REX_PREFIX = "/rex";

export class RexProxy {
	readonly socketPath: string;
	readonly #token: string | undefined;
	readonly #open = new Set<Duplex>();

	/** Without a token (a loopback server, or --no-auth) Rex is at /rex/ itself. */
	constructor(socketPath: string, token: string | undefined) {
		this.socketPath = socketPath;
		this.#token = token;
	}

	/** Whether a request path is Rex's to answer, whatever its key: everything under /rex. */
	static owns(pathname: string): boolean {
		return pathname === REX_PREFIX || pathname.startsWith(`${REX_PREFIX}/`);
	}

	/**
	 * The target to send Rex, without the prefix and the key, or undefined when the key is missing or wrong. `target`
	 * is the request's own (`request.url`), not decoded, so what follows the key reaches Rex as the client wrote it.
	 */
	target(target: string): string | undefined {
		const url = parse(target);
		if (url === undefined || !RexProxy.owns(url.pathname)) return undefined;
		let rest = url.pathname.slice(REX_PREFIX.length);
		if (this.#token !== undefined) {
			const match = /^\/([^/]*)(\/.*)?$/.exec(rest);
			if (match === null || !sameKey(match[1]!, this.#token)) return undefined;
			rest = match[2] ?? "";
		}
		return `${rest === "" ? "/" : rest}${url.search}`;
	}

	/** A WebSocket handshake under /rex: refused with 404 (wrong key) or 502 (no Rex), or piped to Rex. */
	upgrade(request: IncomingMessage, socket: Duplex, head: Buffer): void {
		socket.on("error", () => socket.destroy());
		const target = this.target(request.url ?? "/");
		if (target === undefined) return refuse(socket, 404, "Not Found");
		const upstream = connect(this.socketPath);
		this.#track(socket);
		this.#track(upstream);
		let connected = false;
		upstream.on("error", () => {
			if (!connected) refuse(socket, 502, "Bad Gateway");
			else socket.destroy();
			upstream.destroy();
		});
		upstream.on("connect", () => {
			connected = true;
			upstream.write(requestHead(request, target));
			if (head.length > 0) upstream.write(head);
			upstream.pipe(socket);
			socket.pipe(upstream);
		});
		socket.on("close", () => upstream.destroy());
		upstream.on("close", () => socket.destroy());
	}

	/** A plain HTTP request under /rex: 404, 502, or Rex's answer. */
	request(request: IncomingMessage, response: ServerResponse): void {
		const target = this.target(request.url ?? "/");
		if (target === undefined) return answer(request, response, 404);
		const upstream = httpRequest({
			socketPath: this.socketPath,
			method: request.method,
			path: target,
			headers: request.headers,
		});
		upstream.on("response", (reply) => {
			response.writeHead(reply.statusCode ?? 502, reply.rawHeaders);
			reply.pipe(response);
		});
		upstream.on("error", () => {
			if (!response.headersSent) answer(request, response, 502);
			else response.destroy();
		});
		response.on("close", () => upstream.destroy());
		request.pipe(upstream);
	}

	/** Ends every connection still piped to Rex, for the server's close. */
	close(): void {
		for (const each of this.#open) each.destroy();
		this.#open.clear();
	}

	#track(stream: Duplex | Socket): void {
		this.#open.add(stream);
		stream.on("close", () => this.#open.delete(stream));
	}
}

/** A request target with Rex's key hidden, for logs: `/rex/<token>/api/control` -> `/rex/…/api/control`. */
export function redactRexKey(target: string | undefined): string {
	if (target === undefined) return "";
	return target.replace(/(^|\/\/[^/]*)(\/rex\/)[^/?#]*/, "$1$2…");
}

function parse(target: string): URL | undefined {
	try {
		return new URL(target, "http://localhost");
	} catch {
		return undefined;
	}
}

function sameKey(given: string, token: string): boolean {
	let key: string;
	try {
		key = decodeURIComponent(given);
	} catch {
		return false;
	}
	const a = Buffer.from(key);
	const b = Buffer.from(token);
	return a.length === b.length && timingSafeEqual(a, b);
}

/** The request's head as Rex should see it: the same method, version and headers, at `target`. */
function requestHead(request: IncomingMessage, target: string): string {
	const lines = [`${request.method} ${target} HTTP/${request.httpVersion}`];
	for (let i = 0; i + 1 < request.rawHeaders.length; i += 2) lines.push(`${request.rawHeaders[i]}: ${request.rawHeaders[i + 1]}`);
	return `${lines.join("\r\n")}\r\n\r\n`;
}

function refuse(socket: Duplex, status: number, reason: string): void {
	if (!socket.writable) return void socket.destroy();
	socket.once("finish", () => socket.destroy());
	socket.end(`HTTP/1.1 ${status} ${reason}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
}

function answer(request: IncomingMessage, response: ServerResponse, status: number): void {
	response.writeHead(status, { "Content-Length": "0", "Cache-Control": "no-store" });
	response.end();
	request.resume();
}
