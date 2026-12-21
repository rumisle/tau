// A free scripted model for development (dev/echo, and dev/parrot that answers alike): streams an echo of each message
// naming the model and thinking level that answered, runs `$ <command>` through bash, and starts
// a background subagent for `& <name> [fork] [model=…] [thinking=…]: <task>`, waits before answering `~<seconds> <text>`,
// fails as an overloaded provider would `!overloaded <times> <text>` before answering, fails for good `!fatal <text>`,
// and fails for good once `!flaky <text>` (then answers, as a continue after it finds); `!compact-fail` anywhere in a chat
// fails its compactions' summaries.
// `!read <path>` reads a file with the read tool (an image comes back as one); `!send <path> [<path>…]` sends files to
// the user (src/send-file.ts). `!code <script>` runs a code mode script (docs/codemode.md), `!code @<path>` the one in a file. `!doc <sections>` streams a long Markdown answer (headings, paragraphs, lists, code, tables, math), to read while it
// streams. `!burst <text>` answers as the echo does but all at once, its thinking and text in one go, as a provider that
// buffers; `!burst+<ms> <text>` sends the thinking, then the rest that long after, `!burst-<ms>` the end that long after, `!burst*<ms>` each event that long after the one before. `!opus <N>` first in a chat: N steps of thinking and a bash call of a few seconds, then an answer, the thinking sent a paragraph at once after pauses, as a model that summarizes its thinking (Claude) sends it. A message that /tmp/tau-dev-answers.json (or TAU_DEV_ANSWERS) maps to an answer is answered with it as written, for screenshots of answers. With a cache lifetime (`--dev-cache-ttl <seconds>`) it charges as a costly model whose prompt cache expires
// that long after it was last used, to try cache warming (src/cache.ts) without paying for it. It answers the messages less the times a request adds (src/time.ts); `!raw <n>` answers with the last n messages' text as it got them, times and all.
import { type Api, calculateCost, createAssistantMessageEventStream, type AssistantMessage, type Message, type Model, type Provider } from "@earendil-works/pi-ai";
import { readFileSync } from "node:fs";
import { ownText, parseAttachments } from "./attachments.ts";
import {
	type FauxProviderHandle,
	type FauxResponseFactory,
	fauxAssistantMessage,
	fauxProvider,
	fauxText,
	fauxThinking,
	fauxToolCall,
} from "@earendil-works/pi-ai/providers/faux";
import { FOLLOW_UP_OPENING } from "./compaction.ts";
import { withoutTimes } from "./time.ts";
import { firePrompt } from "./timers.ts";

export const DEV_MODEL = { provider: "dev", modelId: "echo" } as const;
/** With `--dev-cache-ttl`, the dev model's twin without a declared cache lifetime. */
export const DEV_UNCACHED_MODEL_ID = "echo-uncached";
/** A second dev model, answering as the echo does, so that a test can tell which model answered. */
export const DEV_SECOND_MODEL_ID = "parrot";

/** `!tool`'s arguments that are lists, so one value is a list of one. */
const LIST_ARGUMENTS = new Set(["kinds", "paths", "days"]);

/** Errors made so far for each `!overloaded` message. */
const failures = new Map<string, number>();

/** Per million tokens: four times Claude Opus, so that warming the dev model's small prompts (a thousand tokens) pays. */
const CACHED_COST = { input: 60, output: 300, cacheRead: 6, cacheWrite: 75 };

export function devProvider(options: { tokensPerSecond?: number; cacheTtl?: number } = {}): { provider: Provider } & Omit<FauxProviderHandle, "provider"> {
	const faux = fauxProvider({
		provider: DEV_MODEL.provider,
		models: [
			{ id: DEV_MODEL.modelId, name: "Dev echo", reasoning: true, contextWindow: 200_000, maxTokens: 8_192, ...(options.cacheTtl === undefined ? {} : { cost: CACHED_COST }) },
			{ id: DEV_SECOND_MODEL_ID, name: "Dev parrot", reasoning: true, contextWindow: 200_000, maxTokens: 8_192 },
			// With a cache lifetime, a second model that declares none, as pi-ai's models other than Anthropic's.
			...(options.cacheTtl === undefined ? [] : [{ id: DEV_UNCACHED_MODEL_ID, name: "Dev echo, no cache lifetime", reasoning: true, contextWindow: 200_000, maxTokens: 8_192, cost: CACHED_COST }]),
		],
		tokensPerSecond: options.tokensPerSecond ?? 80,
	});
	// Faux responses are consumed one per request; this one queues itself again so the model never runs dry.
	const respond: FauxResponseFactory = async (sent, streamOptions, _state, model) => {
		faux.appendResponses([respond]);
		// It answers what the user wrote, not the times the request adds (src/time.ts); `!raw <n>` shows them.
		const context = { ...sent, messages: withoutTimes(sent.messages) };
		// `~<seconds> ` first: a model slow to start answering.
		const last = context.messages.findLast((message) => (message.role as string) !== "system");
		const wait = last?.role === "user" ? /^~(\d+(?:\.\d+)?) /.exec(userText(last.content)) : null;
		if (wait !== null) await new Promise((resolve) => setTimeout(resolve, Number(wait[1]) * 1000));
		// A compaction's summarization, durable's own or tau's follow-up to the context (src/compaction.ts): a few seconds,
		// and a summary shaped like a real one.
		const followUp = last?.role === "user" && userText(last.content).startsWith(FOLLOW_UP_OPENING);
		// `!no-follow-up` anywhere in the chat: the follow-up calls a tool instead, so durable's own summary is made.
		if (followUp && context.messages.some((message) => message.role === "user" && userText(message.content).includes("!no-follow-up"))) {
			return fauxAssistantMessage([fauxToolCall("read", { path: "README.md" })], { stopReason: "toolUse" });
		}
		const summarizing = followUp || context.messages.some((message) => (message.role as string) === "system" && JSON.stringify(message).includes("summarization assistant"));
		// `!compact-fail` anywhere in the chat: its summary fails as a provider's error would, for a compaction failure.
		if (summarizing && context.messages.some((message) => message.role === "user" && userText(message.content).includes("!compact-fail"))) {
			return fauxAssistantMessage([], { stopReason: "error", errorMessage: '400 {"type":"error","error":{"type":"invalid_request_error","message":"prompt is too long"}}' });
		}
		if (summarizing) {
			await new Promise((resolve) => setTimeout(resolve, 3000));
			const turns = context.messages.filter((message) => message.role === "user").length;
			return fauxAssistantMessage([fauxText(`## Goal\nTry tau's compaction with the dev model.\n\n## Progress\n- ${turns} messages summarized\n- The echo model answered each one\n\n## Next Steps\n1. Keep chatting after the summary`)]);
		}
		// A title (src/titles.ts): the first words of the user's message, as a model would name the chat by what it asks.
		if (last?.role === "user" && context.messages.some((message) => (message.role as string) === "system" && JSON.stringify(message).includes("Write a title for this conversation"))) {
			const asked = /^User: (.*)/.exec(userText(last.content))?.[1] ?? "";
			const words = asked.replace(/[^\p{L}\p{N}\s-]/gu, " ").split(/\s+/).filter((word) => word !== "").slice(0, 5).join(" ");
			return fauxAssistantMessage([fauxText(words === "" ? "Dev chat" : `${words[0]!.toUpperCase()}${words.slice(1)}`)]);
		}
		// Provider errors: retried ones a number of times for this message, then the answer; a final one at once.
		const text = last?.role === "user" ? userText(last.content) : "";
		const overloaded = /^!overloaded (\d+) /.exec(text);
		if (overloaded !== null && last?.role === "user") {
			const key = `${text}@${last.timestamp}`;
			const failed = failures.get(key) ?? 0;
			if (failed < Number(overloaded[1])) {
				failures.set(key, failed + 1);
				return fauxAssistantMessage([], { stopReason: "error", errorMessage: '529 {"type":"error","error":{"type":"overloaded_error","message":"Overloaded"}}' });
			}
		}
		// `!flaky <text>`: fails for good once for this message, then answers (what a continue after it gets).
		if (text.startsWith("!flaky ") && last?.role === "user") {
			const key = `${text}@${last.timestamp}`;
			if (!failures.has(key)) {
				failures.set(key, 1);
				return fauxAssistantMessage([], { stopReason: "error", errorMessage: '400 {"type":"error","error":{"type":"invalid_request_error","message":"flaky for once"}}' });
			}
		}
		if (text.startsWith("!fatal ")) {
			return fauxAssistantMessage([fauxText("Let me look")], { stopReason: "error", errorMessage: '401 {"type":"error","error":{"type":"authentication_error","message":"invalid x-api-key"}}' });
		}
		const raw = last?.role === "user" ? /^!raw (\d+)/.exec(userText(last.content)) : null;
		if (raw !== null) return fauxAssistantMessage([fauxText(rawText(sent.messages.slice(-Number(raw[1]))))]);
		return reply(context.messages, `${model.provider}/${model.id}, thinking ${streamOptions?.reasoning ?? "off"}`);
	};
	faux.setResponses([respond]);
	if (options.cacheTtl === undefined) return { ...faux, provider: buffering(faux.provider) };
	faux.models[0].promptCache = { short: options.cacheTtl };
	return { ...faux, provider: buffering(expiringCache(faux.provider, options.cacheTtl * 1000)) };
}

/** For `!burst`: the whole stream held back, then its events at once, as a provider that buffers sends them. */
function buffering(base: Provider): Provider {
	return {
		...base,
		streamSimple(model, sent, streamOptions) {
			const inner = base.streamSimple(model, sent, streamOptions);
			const context = { ...sent, messages: withoutTimes(sent.messages) };
			const last = context.messages.findLast((message) => (message.role as string) !== "system");
			if (opusRounds(context.messages) !== null) return paced(inner);
			const burst = last?.role === "user" ? /^!burst(?:([+*-])(\d+))?/.exec(userText(last.content)) : null;
			if (burst === null) return inner;
			const outer = createAssistantMessageEventStream();
			const gap = Number(burst[2] ?? 0);
			void (async () => {
				const events = [];
				for await (const event of inner) events.push(event);
				for (const event of events) {
					const before = burst[1] === "*" || (burst[1] === "+" ? event.type === "text_start" : burst[1] === "-" && event.type === "done");
					if (before && gap > 0) await new Promise((resolve) => setTimeout(resolve, gap));
					outer.push(event);
				}
				outer.end(await inner.result());
			})();
			return outer;
		},
	};
}

/** `!opus N` as the first message of a chat: its rounds, else null. */
function opusRounds(messages: readonly Message[]): number | null {
	const first = messages.find((message) => message.role === "user");
	const match = first === undefined ? null : /^!opus (\d+)/.exec(userText((first as Extract<Message, { role: "user" }>).content));
	return match === null ? null : Number(match[1]);
}

/**
 * For `!opus`: thinking as a model that summarizes it sends it, a paragraph at once after a pause, and a longer pause
 * after the last; the rest as it streams.
 */
function paced(inner: ReturnType<Provider["streamSimple"]>): ReturnType<Provider["streamSimple"]> {
	const outer = createAssistantMessageEventStream();
	const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
	void (async () => {
		let held: Parameters<typeof outer.push>[0][] = [];
		for await (const event of inner) {
			if (event.type === "thinking_start") {
				held.push(event);
			} else if (event.type === "thinking_delta") {
				held.push(event);
				if (event.delta.includes("\n\n")) {
					for (const each of held) outer.push(each);
					held = [];
					await wait(1200);
				}
			} else if (event.type === "thinking_end") {
				for (const each of held) outer.push(each);
				held = [];
				outer.push(event);
				await wait(3000);
			} else {
				outer.push(event);
			}
		}
		outer.end(await inner.result());
	})();
	return outer;
}

/**
 * The faux provider's cache never expires and costs nothing: this one forgets a session's prompt `ttl` after its last
 * request, caps the output at `maxTokens` as a provider would, and prices the usage.
 */
function expiringCache(base: Provider, ttl: number): Provider {
	const used = new Map<string, number>();
	const adjust = (model: Model<Api>, message: AssistantMessage, expired: boolean, maxTokens: number | undefined): void => {
		const usage = message.usage;
		if (expired) {
			usage.cacheWrite += usage.cacheRead;
			usage.cacheRead = 0;
		}
		if (maxTokens !== undefined) usage.output = Math.min(usage.output, maxTokens);
		usage.totalTokens = usage.input + usage.output + usage.cacheRead + usage.cacheWrite;
		usage.cost = calculateCost(model, usage);
	};
	return {
		...base,
		streamSimple(model, context, streamOptions) {
			const session = streamOptions?.sessionId;
			const now = Date.now();
			const expired = session === undefined || now - (used.get(session) ?? Number.NEGATIVE_INFINITY) > ttl;
			if (session !== undefined) used.set(session, now);
			const outer = createAssistantMessageEventStream();
			void (async () => {
				// As pi-ai's APIs do while they build the body: the caller's onPayload may replace it, or throw, which ends the
				// stream with an error before anything is sent.
				try {
					await streamOptions?.onPayload?.({ model: model.id, messages: context.messages.length }, model);
				} catch (error) {
					const usage = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } };
					const message: AssistantMessage = { role: "assistant", content: [], api: model.api, provider: model.provider, model: model.id, usage, stopReason: "error", errorMessage: (error as Error).message, timestamp: now };
					outer.push({ type: "error", reason: "error", error: message });
					outer.end(message);
					return;
				}
				// A cap of a few tokens, as a cache refresh sends: a real provider stops at once, after reading the prompt.
				// `!refresh-fail` anywhere in the chat: refused, as a provider's error would, for a refresh that fails.
				const cap = streamOptions?.maxTokens;
				if (cap !== undefined && cap <= 16 && context.messages.some((message) => message.role === "user" && userText(message.content).includes("!refresh-fail"))) {
					const usage = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } };
					const message: AssistantMessage = { role: "assistant", content: [], api: model.api, provider: model.provider, model: model.id, usage, stopReason: "error", errorMessage: '529 {"type":"error","error":{"type":"overloaded_error","message":"Overloaded"}}', timestamp: now };
					outer.push({ type: "error", reason: "error", error: message });
					outer.end(message);
					return;
				}
				if (cap !== undefined && cap <= 16) {
					const prompt = Math.ceil(context.messages.map((message) => JSON.stringify(message.content)).join("").length / 4);
					const usage = { input: 0, output: cap, cacheRead: expired ? 0 : prompt, cacheWrite: expired ? prompt : 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } };
					const message: AssistantMessage = { role: "assistant", content: [{ type: "text", text: "." }], api: model.api, provider: model.provider, model: model.id, usage, stopReason: "length", timestamp: now };
					adjust(model, message, false, cap);
					outer.push({ type: "done", reason: "length", message });
					return;
				}
				const inner = base.streamSimple(model, context, streamOptions);
				for await (const event of inner) {
					if (event.type === "done") adjust(model, event.message, expired, streamOptions?.maxTokens);
					else if (event.type === "error") adjust(model, event.error, expired, streamOptions?.maxTokens);
					outer.push(event);
				}
				outer.end(await inner.result());
			})();
			return outer;
		},
	};
}

/** `who`: the model that answered and its thinking level, which the echo names (so a test can tell). */
function reply(messages: readonly Message[], who: string) {
	// System messages carry prompt changes; the request is about the message before them.
	const last = messages.findLast((message) => (message.role as string) !== "system");
	const rounds = opusRounds(messages);
	if (rounds !== null) {
		const done = messages.filter((message) => message.role === "toolResult").length;
		const paragraph = (n: number) =>
			`Step ${done + 1}, thought ${n}: I'm checking whether the names are actually taken or just showing wildcard records, and they probably are wildcards. Then I'm looking at the next idea, though it seems likely taken or not real.\n\n`;
		if (done < rounds) {
			return fauxAssistantMessage([fauxThinking(paragraph(1) + paragraph(2)), fauxToolCall("bash", { command: `sleep ${2 + (done % 3) * 2}; echo step ${done + 1}` })], { stopReason: "toolUse" });
		}
		const words = Array.from({ length: 60 }, (_, i) => ["the", "names", "that", "were", "free", "when", "checked", "and", "their", "prices"][i % 10]).join(" ");
		return fauxAssistantMessage([fauxThinking(paragraph(1) + paragraph(2)), fauxText(`Done after ${rounds} steps.\n\n${words}.\n\n${words}.`)]);
	}
	if (last?.role === "toolResult" && last.toolName === "codemode") return fauxAssistantMessage([fauxText(last.isError ? "The script failed." : "Ran the script.")]);
	// The history tools' JSON is for the model; the card shows it.
	if (last?.role === "toolResult" && last.toolName.startsWith("history_")) return fauxAssistantMessage([fauxText(last.isError ? "That failed." : "Looked it up.")]);
	if (last?.role === "toolResult") {
		const output = last.content.map((part) => (part.type === "text" ? part.text : `[${part.type}]`)).join("");
		return fauxAssistantMessage([fauxText(`Ran it${last.isError ? " (it failed)" : ""}:\n\n\`\`\`\n${output.trimEnd()}\n\`\`\``)]);
	}
	// A timer's fire (src/timers.ts) is answered as its prompt, as if the user wrote it.
	const fired = last?.role === "user" ? firePrompt(userText(last.content)) : undefined;
	const text = fired ?? (last?.role === "user" ? userText(last.content) : "");
	// Commands are what the user wrote, after any attachments block.
	const command = fired?.trim() ?? (last?.role === "user" ? ownText(last.content).trim() : "");
	if (command.startsWith("!send ")) {
		return fauxAssistantMessage([fauxToolCall("send_file", { paths: command.slice(6).trim().split(/\s+/) })], { stopReason: "toolUse" });
	}
	if (command.startsWith("!code ")) {
		const script = command.slice(6);
		const code = script.startsWith("@") ? readFileSync(script.slice(1).trim(), "utf8") : script;
		return fauxAssistantMessage([fauxToolCall("codemode", { code })], { stopReason: "toolUse" });
	}
	// `!tool <name> <JSON arguments | key=value …>`: a call of any tool, as a model makes it (the history tools' cards, for one).
	const tool = /^!tool ([\w-]+)(?: ([\s\S]*))?$/.exec(command);
	if (tool !== null) {
		let args: Record<string, unknown> = {};
		const given = (tool[2] ?? "").trim();
		if (given.startsWith("{")) {
			try {
				args = JSON.parse(given) as Record<string, unknown>;
			} catch {
				return fauxAssistantMessage([fauxText(`Not JSON: ${given}`)]);
			}
		} else {
			// Or `key=value` pairs, which a phone's keyboard types without curly quotes: numbers and booleans as such,
			// a value with commas a list, and the arguments that are lists always one (kinds=user is ["user"]).
			for (const pair of given.split(/\s+/).filter((each) => each.includes("="))) {
				const [key, value] = [pair.slice(0, pair.indexOf("=")), pair.slice(pair.indexOf("=") + 1)];
				args[key] = value.includes(",") || LIST_ARGUMENTS.has(key) ? value.split(",").filter((each) => each !== "") : /^-?\d+$/.test(value) ? Number(value) : value === "true" ? true : value === "false" ? false : value;
			}
		}
		return fauxAssistantMessage([fauxToolCall(tool[1]!, args as Parameters<typeof fauxToolCall>[1])], { stopReason: "toolUse" });
	}
	if (text.startsWith("$ ")) {
		return fauxAssistantMessage([fauxToolCall("bash", { command: text.slice(2) })], { stopReason: "toolUse" });
	}
	// `!longcall N`: a bash call of N lines, long enough to stop while the model still writes it.
	const longCall = /^!longcall (\d+)/.exec(text);
	if (longCall !== null) {
		const lines = Array.from({ length: Number(longCall[1]) }, (_, index) => `echo line ${index + 1}`);
		return fauxAssistantMessage([fauxToolCall("bash", { command: lines.join("\n") })], { stopReason: "toolUse" });
	}
	if (text.startsWith("!read ")) {
		return fauxAssistantMessage([fauxToolCall("read", { path: text.slice(6).trim() })], { stopReason: "toolUse" });
	}
	// `& name fork model=dev/echo thinking=high: task`, each option optional.
	const subagent = /^& ([\w-]+)((?: [\w=./-]+)*): ([\s\S]+)$/.exec(text);
	if (subagent !== null) {
		const options: Record<string, unknown> = {};
		for (const option of subagent[2]!.trim().split(" ").filter((each) => each !== "")) {
			const [key, value] = option.split("=");
			options[key!] = value ?? true;
		}
		return fauxAssistantMessage([fauxToolCall("subagent", { action: "spawn", name: subagent[1]!, message: subagent[3]!, ...options })], { stopReason: "toolUse" });
	}
	// Answers written beforehand: a message that /tmp/tau-dev-answers.json (or TAU_DEV_ANSWERS) maps to an answer gets
	// it as written, for screenshots of how answers render (the UI tests write it).
	const scripted = scriptedAnswer(text);
	if (scripted !== undefined) return fauxAssistantMessage([fauxText(scripted)]);
	// `!quiet …`: a short answer to a message of any length, as for a big paste.
	if (text.startsWith("!quiet")) return fauxAssistantMessage([fauxText("Noted.")]);
	const doc = /^!doc (\d+)/.exec(text);
	if (doc !== null) return fauxAssistantMessage([fauxText(longDocument(Number(doc[1])))]);
	const turns = messages.filter((message) => message.role === "user").length;
	return fauxAssistantMessage([
		fauxThinking(`The user said ${JSON.stringify(text)}. Turn ${turns}.`),
		fauxText(`You said: ${text}\n\nThis is the dev echo model as ${who} (turn ${turns}). Start a message with \`$ \` to run a shell command.`),
	]);
}

/** Messages' text as the model got them, a line `<role>:` before each: for `!raw`. */
function rawText(messages: readonly Message[]): string {
	return messages
		.map((message) => {
			const content = message.content;
			const text = typeof content === "string" ? content : content.map((part) => (part.type === "text" ? part.text : `[${part.type}]`)).join("\n");
			return `${message.role}:\n${text}`;
		})
		.join("\n\n");
}

function userText(content: Extract<Message, { role: "user" }>["content"]): string {
	if (typeof content === "string") return content;
	// An attachments block reads as the files' names.
	return content
		.map((part) => {
			if (part.type !== "text") return "[image]";
			const files = parseAttachments(part.text);
			return files === undefined ? part.text : `[${files.map((file) => file.path.split("/").at(-1)).join(", ")}] `;
		})
		.join("");
}

/** A long answer of every kind of block, `sections` times over, numbered so a screen shows where it is. */
export function longDocument(sections: number): string {
	const parts: string[] = [];
	for (let index = 1; index <= sections; index++) {
		parts.push(`## Section ${index}`);
		parts.push(
			`Paragraph ${index}.1: the server commits each step of the run before showing it, so a restart picks up where it stopped. ` +
				`This sentence is long enough to wrap over several lines on a phone, which is the point of it.`,
		);
		parts.push(`- point ${index}.a, short\n- point ${index}.b, a little longer than the first one\n- point ${index}.c`);
		if (index % 2 === 1) {
			parts.push("```swift\nfunc section" + index + "() -> Int {\n    let value = " + index + " * 2\n    return value + 1\n}\n```");
		} else {
			parts.push(`| Name | Value |\n| --- | --- |\n| alpha ${index} | ${index * 3} |\n| beta ${index} | ${index * 5} |`);
		}
		parts.push(`Paragraph ${index}.2 ends the section with $e^{i\\pi} + 1 = 0$ inline and one more line of text after it.`);
	}
	return parts.join("\n\n");
}

function scriptedAnswer(text: string): string | undefined {
	try {
		const answers = JSON.parse(readFileSync(process.env.TAU_DEV_ANSWERS ?? "/tmp/tau-dev-answers.json", "utf8")) as Record<string, unknown>;
		const answer = answers[text.trim()];
		return typeof answer === "string" ? answer : undefined;
	} catch {
		return undefined;
	}
}
