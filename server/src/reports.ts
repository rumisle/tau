// Reports: facts that reach a conversation from outside its run, placed as entries of their own kinds rather than as
// the user's messages (docs/time-sense.md, "Reports"). The model reads each as a user message; the apps, search and
// history know them by kind. Here without imports of the server's other modules, which import this one.
import type { Message } from "@earendil-works/pi-ai";
import type { EntryRecord } from "@earendil-works/pi-durable";

/** A subagent's report to its leader (extensions/subagents/subagent.server.ts): `<subagent name="…" conversation="…" status="…">…</subagent>`. */
export const SUBAGENT_REPORT_KIND = "tau.subagent-report";
/** A command's report (src/bash.ts): `<command pid="…" state="…" ran="…">…</command>`. */
export const COMMAND_REPORT_KIND = "tau.command";
/**
 * A command's state as it changes (src/bash.ts), for the apps' cards: written at once, since nothing of it goes to the
 * model, while its report waits for the agent's next step. Never a chat's last message.
 */
export const COMMAND_STATE_KIND = "tau.command-state";

/** A timer's fire (src/timers.ts): `<tau:timer id="…" title="…" …>prompt</tau:timer>`. */
export const TIMER_FIRE_KIND = "tau.timer";

/** The text of a user message, its text parts joined. */
function text(message: Message | undefined): string {
	if (message?.role !== "user") return "";
	return typeof message.content === "string" ? message.content : message.content.map((part) => (part.type === "text" ? part.text : "")).join("");
}

/** A subagent's report, by kind, or by its text in a transcript from before the kind (a `pi.user` entry). */
export function isSubagentReport(entry: EntryRecord): boolean {
	if (entry.kind === SUBAGENT_REPORT_KIND) return true;
	return entry.kind === "pi.user" && text(entry.model?.[0] as Message | undefined).startsWith("<subagent ");
}

/** A report's preview in the chat list: "worker: the answer", "$ make: exited 0". */
export function reportPreview(entry: EntryRecord): string | undefined {
	if (entry.kind === SUBAGENT_REPORT_KIND) {
		const match = /^<subagent name="([^"]*)"[^>]*>\n?([\s\S]*?)\n?<\/subagent>/.exec(text(entry.model?.[0] as Message | undefined));
		return match === null ? undefined : `${match[1]}: ${match[2]}`;
	}
	if (entry.kind === TIMER_FIRE_KIND) {
		const data = entry.data as { title?: string } | undefined;
		return `Timer: ${data?.title ?? ""}`;
	}
	if (entry.kind === COMMAND_REPORT_KIND) {
		const data = entry.data as { command?: string; state?: string; code?: number; signal?: string } | undefined;
		const state = data?.state === "exited" ? `exited ${data.code}` : data?.state === "killed" ? `killed by ${data.signal}` : data?.state === "lost" ? "ended without a status" : "running";
		return `$ ${data?.command ?? ""}: ${state}`;
	}
	return undefined;
}
