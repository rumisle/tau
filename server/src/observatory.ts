// The observatory (lab/observatory), served under /observatory/ on the server's port: its built files as they are, without a
// token (it holds no data, and asks for the token itself), `index.html` for any other path. Hashed assets are cached for
// good, the rest revalidated.
import { createReadStream, existsSync, statSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import { extname, join, normalize, resolve, sep } from "node:path";

const TYPES: Record<string, string> = {
	".html": "text/html; charset=utf-8",
	".js": "text/javascript; charset=utf-8",
	".mjs": "text/javascript; charset=utf-8",
	".css": "text/css; charset=utf-8",
	".json": "application/json",
	".webmanifest": "application/manifest+json",
	".svg": "image/svg+xml",
	".png": "image/png",
	".jpg": "image/jpeg",
	".webp": "image/webp",
	".ico": "image/x-icon",
	".woff": "font/woff",
	".woff2": "font/woff2",
	".wasm": "application/wasm",
	".mp3": "audio/mpeg",
	".mp4": "video/mp4",
	".tgs": "application/x-tgsticker",
	".txt": "text/plain; charset=utf-8",
	".xml": "application/xml",
};

// Vite names built assets by their content: `index-B4x9Qf2a.js`
const HASHED = /-[\w-]{8}\.\w+$/;

const PREFIX = "/observatory";

export class Observatory {
	readonly dir: string;

	constructor(dir: string) {
		this.dir = resolve(dir);
	}

	/** It is built in `dir`. */
	static at(dir: string): Observatory | undefined {
		return existsSync(join(dir, "index.html")) ? new Observatory(dir) : undefined;
	}

	/**
	 * Serves a GET or HEAD for it; false for anything else, which the server handles. Whatever the request's path
	 * holds, it answers or declines, and never throws: a path it cannot decode is a 400.
	 */
	handle(request: IncomingMessage, response: ServerResponse): boolean {
		if (request.method !== "GET" && request.method !== "HEAD") return false;
		let path: string;
		try {
			path = decodeURIComponent(new URL(request.url ?? "/", "http://localhost").pathname);
		} catch {
			return answer(response, 400, "Bad request");
		}
		// A NUL makes the file system calls throw
		if (path.includes("\0")) return answer(response, 400, "Bad request");
		if (path === PREFIX) {
			// Its relative assets resolve under the prefix only with the slash
			response.writeHead(308, { Location: `${PREFIX}/`, "Cache-Control": "no-store" });
			response.end();
			return true;
		}
		if (!path.startsWith(`${PREFIX}/`)) return false;
		path = path.slice(PREFIX.length);
		let file = normalize(join(this.dir, path));
		if (file !== this.dir && !file.startsWith(this.dir + sep)) return false;
		if (!isFile(file)) {
			// A path the app routes (or a file it does not have, which then says so itself)
			if (extname(path) !== "") return answer(response, 404, "Not found");
			file = join(this.dir, "index.html");
		}
		let size: number;
		try {
			size = statSync(file).size;
		} catch {
			// Gone between the two looks (a new build replacing this one)
			return answer(response, 404, "Not found");
		}
		response.writeHead(200, {
			"Content-Type": TYPES[extname(file)] ?? "application/octet-stream",
			"Content-Length": size,
			"Cache-Control": HASHED.test(file) ? "public, max-age=31536000, immutable" : "no-cache",
			"X-Content-Type-Options": "nosniff",
			"Referrer-Policy": "no-referrer",
		});
		if (request.method === "HEAD") response.end();
		else createReadStream(file).on("error", () => response.destroy()).pipe(response);
		return true;
	}
}

function isFile(path: string): boolean {
	try {
		return statSync(path).isFile();
	} catch {
		return false;
	}
}

function answer(response: ServerResponse, status: number, text: string): true {
	response.writeHead(status, { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" });
	response.end(text);
	return true;
}
