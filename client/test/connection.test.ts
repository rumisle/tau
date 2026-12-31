import assert from "node:assert/strict";
import { test } from "node:test";
import { type SocketLike, TauClient } from "../src/connection.ts";

/** A socket that says what it is told to, and like the real one takes what is sent after its end without a word. */
class Socket implements SocketLike {
	readonly #on: Record<string, ((event: any) => void)[]> = {};
	addEventListener(type: string, listener: (event: any) => void): void {
		(this.#on[type] ??= []).push(listener);
	}
	emit(type: string, event: unknown = {}): void {
		for (const listener of this.#on[type] ?? []) listener(event);
	}
	send(data: string): void {
		const { id, method } = JSON.parse(data) as { id: number; method: string };
		if (method === "hello") queueMicrotask(() => this.emit("message", { data: JSON.stringify({ id, result: { protocol: 1, serverId: "s" } }) }));
	}
	close(): void {
		this.emit("close");
	}
}

test("requests waiting when the connection ends are rejected, and so are those made after", async () => {
	const socket = new Socket();
	queueMicrotask(() => socket.emit("open"));
	const client = await TauClient.open(socket);
	const waiting = client.request("slow");
	await Promise.all([assert.rejects(waiting, /connection closed/), client.close()]);
	await assert.rejects(client.request("late"), /connection closed/);
});
