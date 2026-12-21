// The `timers.*` and `timer.*` methods (docs/timers.md, docs/protocol.md): Settings > Timers and a chat's menu list the
// server's timers, open one with its prompt and fires, and run, pause, resume or cancel it as the user.
import type { ConversationId } from "@earendil-works/pi-durable";
import type { Host } from "./host.ts";
import { int, ProtocolError } from "./protocol.ts";
import { TimerError } from "./timers.ts";

export const TIMER_METHODS: ReadonlySet<string> = new Set(["timers.list", "timer.get", "timer.run", "timer.pause", "timer.resume", "timer.cancel"]);

export async function timerRequest(host: Host, method: string, params: Record<string, unknown>): Promise<unknown> {
	switch (method) {
		case "timers.list": {
			const conversationId = int(params, "conversationId", true) as ConversationId | undefined;
			return { timers: await host.timers.list(conversationId) };
		}
		case "timer.get": {
			const id = int(params, "id");
			const timer = await host.timers.get(id);
			if (timer === undefined) throw new ProtocolError("not_found", `No timer ${id}`);
			return { timer };
		}
		case "timer.run":
		case "timer.pause":
		case "timer.resume":
		case "timer.cancel": {
			const id = int(params, "id");
			const action = method.slice("timer.".length) as "run" | "pause" | "resume" | "cancel";
			try {
				return { timer: await host.timers.act(id, action) };
			} catch (error) {
				if (error instanceof TimerError) throw new ProtocolError(/^No timer/.test(error.message) ? "not_found" : "busy", error.message);
				throw error;
			}
		}
		default:
			throw new ProtocolError("bad_request", `Unknown method ${method}`);
	}
}
