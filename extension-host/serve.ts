// Stands before the tau server on a port of its own, and answers the requests about extensions itself: `node serve.ts`.
// It goes once the server answers them (then the app's address is the server's again).

import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import { fileURLToPath } from "node:url";
import { type RawData, WebSocket, WebSocketServer } from "ws";
import { typesIn } from "./build.ts";
import { Extensions } from "./extensions.ts";
import { APP, BUILT_IN } from "./where.ts";

const PORT = Number(process.env.PORT ?? 7879);
const TAU = process.env.TAU ?? "http://127.0.0.1:7878";
const home = process.env.TAU_EXTENSIONS ?? `${os.homedir()}/.config/tau/extensions`;
const state = process.env.TAU_EXTENSIONS_STATE ?? `${os.homedir()}/.local/state/tau-extensions`;

const extensions = new Extensions(home, state);
await extensions.start();
fs.writeFileSync(`${home}/README.md`, fs.readFileSync(new URL("README.md", import.meta.url), "utf8").replaceAll("{APP}", APP).replaceAll("{BUILT_IN}", BUILT_IN).replaceAll("{TYPES}", typesIn(state)));
fs.mkdirSync(`${home}/.bin`, { recursive: true });
fs.writeFileSync(`${home}/.bin/tau`, `#!/bin/sh\nshift\nPORT=${PORT} exec node --no-warnings ${fileURLToPath(new URL("ext.ts", import.meta.url))} "$@"\n`, { mode: 0o755 });

type Json = Record<string, unknown>;
async function answer(method: string, p: Json): Promise<unknown> {
  switch (method) {
    case "extensions.get":
      return { data: extensions.get(String(p.id), String(p.hash)).toString("base64") };
    case "extensions.report":
      if (p.state !== "running" && p.state !== "off" && p.state !== "failed" && p.state !== "refused") throw new Error("A report says running, off, refused or failed");
      return extensions.report(String(p.id), String(p.hash), { state: p.state, ...(p.why === undefined ? {} : { why: String(p.why).slice(0, 2000) }), ...(p.on === undefined ? {} : { on: String(p.on).slice(0, 20) }) }), {};
    case "extensions.apply":
      return { applied: await extensions.apply(Array.isArray(p.only) ? p.only.map(String) : undefined) };
    case "extensions.list":
      return { lines: extensions.list() };
    case "extensions.undo":
      return extensions.undo(String(p.id));
    case "extensions.turn":
      return await extensions.turn(String(p.id), p.on === true), {};
    case "extensions.copy":
      return { at: extensions.copy(String(p.id)) };
    default:
      throw new Error(`No method ${method}`);
  }
}

const server = http.createServer((req, res) => {
  const up = http.request(new URL(req.url ?? "/", TAU), { method: req.method, headers: req.headers }, (from) => {
    res.writeHead(from.statusCode ?? 502, from.headers);
    from.pipe(res);
  });
  up.on("error", () => (res.headersSent ? res.destroy() : res.writeHead(502).end()));
  req.pipe(up);
});

const sockets = new WebSocketServer({ noServer: true });
server.on("upgrade", (req, socket, head) => {
  const offered = (req.headers["sec-websocket-protocol"] ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  // The server checks the token. Nothing here is answered before it has let the client in.
  const up = new WebSocket(new URL(req.url ?? "/", TAU.replace(/^http/, "ws")), offered, { headers: req.headers.authorization ? { authorization: req.headers.authorization } : {}, maxPayload: 1 << 30 });
  up.on("error", () => socket.destroy());
  socket.on("error", () => up.close());
  up.once("open", () => sockets.handleUpgrade(req, socket, head, (client) => join(client, up)));
});

function join(client: WebSocket, up: WebSocket) {
  const hellos = new Set<unknown>();
  let stop = () => {};
  const send = (message: unknown) => client.readyState === WebSocket.OPEN && client.send(JSON.stringify(message));
  client.on("message", (raw: RawData, binary: boolean) => {
    const text = String(raw);
    let m: { id?: unknown; method?: unknown; params?: Json };
    try {
      m = JSON.parse(text) ?? {};
    } catch {
      return up.send(binary ? raw : text);
    }
    if (m.method === "hello") hellos.add(m.id);
    if (typeof m.method !== "string" || !m.method.startsWith("extensions.")) return up.send(binary ? raw : text);
    if (m.method === "extensions.subscribe") {
      stop();
      stop = extensions.onChange((offer) => send({ event: "extensions", ...offer }), (m.params?.builds ?? {}) as Json);
      return send({ id: m.id, result: extensions.offer() });
    }
    answer(m.method, m.params ?? {}).then(
      (result) => send({ id: m.id, result }),
      (e: Error) => send({ id: m.id, error: { code: "bad_request", message: e.message } }),
    );
  });
  up.on("message", (raw: RawData, binary: boolean) => {
    if (!hellos.size) return client.send(binary ? raw : String(raw));
    const m = JSON.parse(String(raw)) as { id?: unknown; result?: Json };
    if (m.id !== undefined && hellos.delete(m.id) && m.result) m.result.extensions = true;
    send(m);
  });
  client.on("close", () => (stop(), up.close()));
  up.on("close", () => client.close());
  client.on("error", () => client.terminate());
}

server.listen(PORT, () => console.log(`Extensions in ${home}, on port ${PORT} before ${TAU}`));
