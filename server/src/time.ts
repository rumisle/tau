// What the model is told of time (docs/time-sense.md): when each user message arrived, and how long each tool call took.
// Both are written into a request as it is sent (durable's `beforeRequest`), from what the messages already hold: a
// user message's `timestamp`, the moment it entered the conversation, and a tool result's `durationMs` and the CPU time
// tau keeps in its `details` (src/commands.ts). Nothing is stored: the transcript, the clients and the history tools
// see the conversation as it was written. The same messages always read the same, and a message reads the same
// whatever follows it, so a request still starts with the one before it and the provider's prompt cache holds.
//
//   <time>Sat 2026-11-28 17:45 GMT+8, 3h 5m after the previous message</time>
//   <harness>
//   [info] Took 9m 12s, CPU 21s.
//   </harness>
//
// - A user message starts with `<time>`, in the server's time zone (Settings). Ten minutes or more after the previous
//   user message, it also says how long after. A subagent's report is a user message to its leader: it gets the time,
//   but the gap is from the user's own previous message. A compaction's summary gets neither.
// - A tool result that took a second or more ends with how long, in its `<harness>` block (the one durable renders
//   diagnostics into, or one of its own); a bash command's CPU time with it when it was measured.
import type { Message, TextContent, ToolResultMessage, UserMessage } from "@earendil-works/pi-ai";
import { GenerationTask, type HookRegistration, hook } from "@earendil-works/pi-durable";

/** The gap to the previous user message that a message's time mentions. */
export const GAP_MS = 10 * 60_000;
/** The shortest tool call whose duration its result gives. */
export const SLOW_TOOL_MS = 1000;

/** How durable's compaction summary starts (harness/compaction.ts, SUMMARY_PREFIX): a message no one sent. */
const COMPACTED = "The conversation history before this point was compacted into the following summary:";
/** A subagent's report (extensions/subagents/subagent.server.ts, subagentReport). */
const REPORT = "<subagent ";
/** A channel's message (src/channels.ts): no more the user's than a report. */
const CHANNEL = "<tau:channel ";
/** A timer's fire (src/timers.ts): not the user either. */
const TIMER = "<tau:timer ";
const HARNESS_OPEN = "<harness>\n";
const HARNESS_CLOSE = "\n</harness>";
const TIME = /^<time>[^<\n]*<\/time>$/;
const TOOK = /^\[info\] Took [^\n]*\.$/;

/** The machine's time zone, the server's until Settings name another. */
export function systemTimeZone(): string {
	return Intl.DateTimeFormat().resolvedOptions().timeZone;
}

/** Whether `zone` is a time zone the runtime knows (an IANA name: `Asia/Shanghai`, `UTC`). */
export function isTimeZone(zone: string): boolean {
	try {
		new Intl.DateTimeFormat("en-US", { timeZone: zone });
		return true;
	} catch {
		return false;
	}
}

/**
 * A span as a person says it, to the precision that matters at its size: `0.4s`, `42s`, `9m 12s`, `42m`, `3h 5m`,
 * `2d 3h`.
 */
export function formatDuration(ms: number): string {
	if (ms < 10_000) return `${(Math.max(0, ms) / 1000).toFixed(1)}s`;
	const seconds = Math.floor(ms / 1000);
	if (seconds < 60) return `${seconds}s`;
	const minutes = Math.floor(seconds / 60);
	if (minutes < 10) return `${minutes}m ${seconds % 60}s`;
	if (minutes < 60) return `${minutes}m`;
	const hours = Math.floor(minutes / 60);
	if (hours < 24) return `${hours}h ${minutes % 60}m`;
	return `${Math.floor(hours / 24)}d ${hours % 24}h`;
}

const formats = new Map<string, Intl.DateTimeFormat>();

/** A moment in `zone`: `Sat 2026-11-28 17:45 GMT+8`. */
export function formatTime(timestamp: number, zone: string): string {
	let format = formats.get(zone);
	if (format === undefined) {
		format = new Intl.DateTimeFormat("en-US", {
			timeZone: zone,
			weekday: "short",
			year: "numeric",
			month: "2-digit",
			day: "2-digit",
			hour: "2-digit",
			minute: "2-digit",
			hourCycle: "h23",
			timeZoneName: "shortOffset",
		});
		formats.set(zone, format);
	}
	const part = Object.fromEntries(format.formatToParts(timestamp).map(({ type, value }) => [type, value]));
	const offset = part.timeZoneName === "GMT" || part.timeZoneName === "GMT+0" ? "UTC" : part.timeZoneName;
	return `${part.weekday} ${part.year}-${part.month}-${part.day} ${part.hour}:${part.minute} ${offset}`;
}

function firstText(message: UserMessage): string {
	if (typeof message.content === "string") return message.content;
	const first = message.content[0];
	return first?.type === "text" ? first.text : "";
}

/** `messages` as the model reads them, with the times; the messages themselves are not changed. */
export function withTimes(messages: readonly Message[], zone: string): Message[] {
	let previous: number | undefined;
	return messages.map((message) => {
		if (message.role === "user") {
			const text = firstText(message);
			if (text.startsWith(COMPACTED)) return message;
			const at = message.timestamp;
			const gap = previous !== undefined && at - previous >= GAP_MS ? `, ${formatDuration(at - previous)} after the previous message` : "";
			if (!text.startsWith(REPORT) && !text.startsWith(CHANNEL) && !text.startsWith(TIMER)) previous = at;
			const time: TextContent = { type: "text", text: `<time>${formatTime(at, zone)}${gap}</time>` };
			const content = typeof message.content === "string" ? [{ type: "text", text: message.content } as const] : message.content;
			return { ...message, content: [time, ...content] };
		}
		if (message.role === "toolResult") return withDuration(message);
		return message;
	});
}

function withDuration(message: ToolResultMessage): ToolResultMessage {
	const ms = (message as { durationMs?: number }).durationMs;
	if (ms === undefined || ms < SLOW_TOOL_MS) return message;
	const cpuMs = (message.details as { cpuMs?: unknown } | undefined)?.cpuMs;
	const line = `[info] Took ${formatDuration(ms)}${typeof cpuMs === "number" ? `, CPU ${formatDuration(cpuMs)}` : ""}.`;
	const last = message.content.at(-1);
	if (last?.type === "text" && last.text.startsWith(HARNESS_OPEN) && last.text.endsWith(HARNESS_CLOSE)) {
		const text = `${last.text.slice(0, -HARNESS_CLOSE.length)}\n${line}${HARNESS_CLOSE}`;
		return { ...message, content: [...message.content.slice(0, -1), { ...last, text }] };
	}
	return { ...message, content: [...message.content, { type: "text", text: `${HARNESS_OPEN}${line}${HARNESS_CLOSE}` }] };
}

/** What `withTimes` added, taken out again: for the dev model, which answers what the user wrote. */
export function withoutTimes(messages: readonly Message[]): Message[] {
	return messages.map((message) => {
		if (message.role === "user" && typeof message.content !== "string") {
			const first = message.content[0];
			if (first?.type === "text" && TIME.test(first.text)) return { ...message, content: message.content.slice(1) };
		}
		if (message.role === "toolResult") {
			const last = message.content.at(-1);
			if (last?.type === "text" && last.text.startsWith(HARNESS_OPEN) && last.text.endsWith(HARNESS_CLOSE)) {
				const lines = last.text.slice(HARNESS_OPEN.length, -HARNESS_CLOSE.length).split("\n");
				const kept = lines.filter((line) => !TOOK.test(line));
				if (kept.length === lines.length) return message;
				const rest = message.content.slice(0, -1);
				return { ...message, content: kept.length === 0 ? rest : [...rest, { ...last, text: `${HARNESS_OPEN}${kept.join("\n")}${HARNESS_CLOSE}` }] };
			}
		}
		return message;
	});
}

/** Times into every request a generation sends, in the zone `zone()` names then. */
export function timeHook(zone: () => string): HookRegistration {
	return hook(GenerationTask, {
		beforeRequest: (request) => ({ messages: withTimes(request.messages, zone()) }),
	});
}
