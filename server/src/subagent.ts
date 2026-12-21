// The `subagent` tool: background subagents, after durable's test/examples/23-subagent-background.ts. The model starts
// named subagents that keep working while it goes on, messages them (steer or follow-up), stops them, and asks how
// they are doing. A subagent never blocks the conversation that started it (its leader): its conversation is owned by
// a background task, so the leader's Stop and idle waits leave it alone. Its ID goes out in the call's details, which
// the app shows as a link into the subagent's own transcript.
//
// Every run of a subagent that answers reports its answer to the leader, whoever started the run: the leader's
// message, a steer, or the user writing in the subagent's own chat. The report is a run-end task (durable's
// `afterRun`): created with the run's end, resumed after a crash, and sent under a request ID of its answer, so it
// arrives once. A run that fails sends the leader a short note instead (`SubagentFailures`, from `pi.live.runFailure`);
// one stopped sends nothing.
//
// A subagent works only between a message and its answer, which the leader's model easily forgets when an answer ends
// with what it will do next. So each place the leader looks says what the subagent does: a report's `then` (idle, or
// the steering messages and follow-ups queued for it, which start its next run), a send's result (it starts now; or it
// is running bash for 4m and reads the message at its next step, or once it has answered), and status (what it runs,
// for how long, and what is queued). A send with `interrupt` stops its work and withdraws its queue first, so the
// message starts a run at once: steering otherwise waits for the call in progress, which can take minutes.
import type { Context } from "@earendil-works/chord/context";
import { bool, lit, obj, opt, str, union } from "@earendil-works/pi-schema";
import { type AssistantMessage, clampThinkingLevel, type ModelThinkingLevel } from "@earendil-works/pi-ai";
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { SUBAGENT_REPORT_KIND } from "./reports.ts";
import {
	AgentDoc,
	AssistantEntry,
	type ConversationId,
	configure,
	defineDoc,
	defineExtension,
	defineTask,
	defineTool,
	type EntryId,
	type Extension,
	GenerationTask,
	type Harness,
	hook,
	InboxDoc,
	type InboxState,
	LiveDoc,
	type LiveState,
	type ModelRef,
	hookTask,
	type TaskId,
	type Tx,
} from "@earendil-works/pi-durable";
import { onCommit } from "./commits.ts";
import { MetaDoc, ServerDoc, SettingsDoc } from "./host.ts";
import { isNested, modelCallId, SubagentEntry } from "./shown.ts";
import { formatDuration } from "./time.ts";
import { hiddenIn, VersionsDoc } from "./versions.ts";
import { MemorySelection, selectsMemory } from "./memory/extension.ts";
import { TimersSelection } from "./timers.ts";

function taskTitle(task: string): string {
	const line = task.replace(/\s+/g, " ").trim();
	if (line.length <= 48) return line;
	const cut = line.slice(0, 49);
	const space = cut.lastIndexOf(" ");
	return `${(space > 24 ? cut.slice(0, space) : line.slice(0, 48)).replace(/[,;:.\s]+$/, "")}…`;
}

function textOf(message: AssistantMessage | undefined): string {
	return (message?.content ?? []).flatMap((part) => (part.type === "text" ? [part.text] : [])).join("");
}

function escapeAttribute(value: string): string {
	return value.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
}

/**
 * How an answer comes back: `<subagent name="…" conversation="…" status="answered">…</subagent>`, and as the run's
 * report (`RunReport`) with `then="…"`, what the subagent does after it: nothing until it is sent a message, or the
 * messages queued for it meanwhile. The model reads it as a report; the app shows it as the subagent's card, not as the
 * user's message.
 */
export function subagentReport(name: string, conversationId: ConversationId, status: "answered" | "failed", text: string): string {
	return `<subagent name="${escapeAttribute(name)}" conversation="${conversationId}" status="${status}">\n${text}\n</subagent>`;
}

/** "1 steering message and 2 follow-ups": the messages queued for a conversation; undefined for none. */
export function queuedText(inbox: InboxState | undefined): string | undefined {
	const items = inbox?.items ?? [];
	const steering = items.filter((item) => item.mode === "steer").length;
	const followUps = items.filter((item) => item.mode === "followUp").length;
	const parts = [
		...(steering === 0 ? [] : [`${steering} steering message${steering === 1 ? "" : "s"}`]),
		...(followUps === 0 ? [] : [`${followUps} follow-up${followUps === 1 ? "" : "s"}`]),
	];
	return parts.length === 0 ? undefined : parts.join(" and ");
}

/** What a report says the subagent does after its answer: idle, or the messages queued for it, which start its next run. */
export function thenText(inbox: InboxState | undefined): string {
	const queued = queuedText(inbox);
	return queued === undefined ? "idle until sent a message" : `working on the ${queued} queued for it`;
}

/**
 * What a working subagent is doing, as its live state and newest answer tell: "running bash for 4m 10s", "writing its
 * answer"; undefined while idle. `since` is the time of the answer that called the running tools.
 */
export function doingText(live: LiveState | undefined, since: number | undefined, now: number): string | undefined {
	if (live?.run === undefined) return undefined;
	const running = (live.tools ?? []).filter((slot) => slot.status === "running" || slot.status === "sleeping" || slot.status === "waiting");
	if (running.length > 0) {
		const names = [...new Set(running.map((slot) => slot.name))].join(", ");
		const verb = running.every((slot) => slot.status !== "running") ? "waiting on" : "running";
		return `${verb} ${names}${since === undefined ? "" : ` for ${formatDuration(Math.max(0, now - since))}`}`;
	}
	if (live.run.afterRun !== undefined) return "finishing its answer";
	const at = lastLine(live.generation?.message as AssistantMessage | undefined);
	return at === undefined ? "writing its next message" : `writing its next message, now at: ${at}`;
}

/** The last line an answer in progress has written, text or thinking, cut to 80 characters. */
function lastLine(message: AssistantMessage | undefined): string | undefined {
	for (const block of [...(message?.content ?? [])].reverse()) {
		const text = block.type === "text" ? block.text : block.type === "thinking" ? block.thinking : "";
		const line = text.split("\n").map((each) => each.trim()).findLast((each) => each !== "" && !each.startsWith("```"));
		if (line !== undefined) return line.length > 80 ? `${line.slice(0, 79)}…` : line;
	}
	return undefined;
}

/** Said in a report whose work was given in a part of the chat an edit hid (src/versions.ts). */
export const EDITED_AWAY = "The message that gave this subagent its work is in a part of this chat the user has since edited away.";

/** Whether `name`'s work was given in a part of `leader` that a version not shown holds. Doc reads only. */
async function editedAway(tx: Tx, leader: ConversationId, name: string): Promise<boolean> {
	const agent = (await tx.doc(Subagents, leader)).agents[name];
	if (agent?.calledAt === undefined) return false;
	return hiddenIn((await tx.doc(VersionsDoc, leader)).hidden, agent.calledAt);
}

/** A report with a line of fact before its text. */
function withFact(report: string, fact: string): string {
	const open = report.indexOf("\n");
	return `${report.slice(0, open + 1)}${fact}\n\n${report.slice(open + 1)}`;
}

type Agent = {
	conversationId: ConversationId;
	/** Answers reported by `Reporter`s, the per-message reports of before run-end reports. */
	reported: EntryId[];
	/** The newest entry of this chat when the subagent was last given work (spawn or send). */
	calledAt?: EntryId;
};

/** How many levels of subagents a chat may have below it, unless Settings change it (`SettingsDoc.subagentDepth`). */
export const DEFAULT_SUBAGENT_DEPTH = 2;
export const MAX_SUBAGENT_DEPTH = 5;

/** How deep a conversation is: 0 for a chat, 1 for its subagent, and so on, by its owners. Table reads. */
async function depthOf(tx: Tx, id: ConversationId): Promise<number> {
	let depth = 0;
	for (let current: ConversationId | undefined = id; depth < 64; depth++) {
		const owner: ConversationId | undefined = (await tx.conversation(current!))?.owner?.conversationId;
		if (owner === undefined) break;
		current = owner;
	}
	return depth;
}

/** A chat's link, as the app copies one (docs/links.md): the server by the start of its ID. */
function chatLink(serverId: string, id: ConversationId): string {
	return `tau://${serverId.slice(0, 8).toLowerCase()}/${id}`;
}

/**
 * What a subagent at `depth` is told, and whether it has the subagent tool: below the depth Settings allow, it may
 * start subagents of its own. Facts only: who started it, and where its answers go.
 */
async function subagentAgent(tx: Tx, name: string, leader: ConversationId, depth: number, forked: boolean): Promise<{ extensions: { add?: Extension[]; remove?: Extension[] }; instructions: string }> {
	const limit = (await tx.doc(SettingsDoc)).subagentDepth ?? DEFAULT_SUBAGENT_DEPTH;
	// The selection is written whole: memory as the leader has it (docs/memory.md).
	const memory = selectsMemory(await tx.doc(AgentDoc, leader)) ? [MemorySelection] : [];
	const title = (await tx.doc(MetaDoc, leader)).title;
	const link = chatLink((await tx.doc(ServerDoc)).id, leader);
	const chat = title === undefined ? `the chat ${link}` : `the chat "${title}" (${link})`;
	const instructions = forked
		? `You are the subagent "${name}", forked from ${chat}: the messages before the task are that chat's, up to where it started you. At the end of each run, your last message goes back to it as your report.`
		: `You are the subagent "${name}" of ${chat}, which started you with the message below. At the end of each run, your last message goes back to that chat as your report.`;
	// No timers: a subagent's would fire into a chat the user does not see (docs/timers.md); it asks its leader for one.
	return { extensions: depth < limit ? { add: [Subagent, ...memory], remove: [TimersSelection] } : { add: memory, remove: [Subagent, TimersSelection] }, instructions };
}

/** The conversation's subagents by name, and the `Reporter` of each message sent before run-end reports. */
export const Subagents = defineDoc<{ agents: Record<string, Agent>; reporters: Record<string, TaskId> }>({
	kind: "tau.subagents",
	version: 1,
	scope: "conversation",
	history: "latest",
	// A fork starts without subagents: they belong to the original.
	fork: "initial",
	initial: () => ({ agents: {}, reporters: {} }),
	checkpointWhen: () => false,
});

// A subagent outlives this conversation's turns: its conversation is owned by an anchor, a background task that
// finishes at once. A background task is a boundary: this conversation's Stop and idle waits end there.
const Anchor = defineTask<null, { phase: "done" }, null>({
	name: "tau.subagent-anchor",
	version: 1,
	initial: () => ({ phase: "done" }),
	phases: {
		done: (_anchor, runtime, taskContext) =>
			runtime.commit(() => ({ status: "terminal", outcome: { status: "completed", result: null } }), taskContext),
	},
	abort: (_anchor, runtime, taskContext) =>
		runtime.commit(() => ({ status: "terminal", outcome: { status: "aborted" } }), taskContext),
});

/**
 * A subagent's leader, in the subagent's own conversation: whom its runs report to. Absent in a subagent started before
 * run-end reports until its leader next sends to it, and in a fork of a subagent, which reports to nobody.
 */
export const SubagentOf = defineDoc<{ leader?: ConversationId; name?: string }>({
	kind: "tau.subagent-of",
	version: 1,
	scope: "conversation",
	history: "latest",
	fork: "initial",
	initial: () => ({}),
	checkpointWhen: () => false,
});

/** Every subagent with a leader (`SubagentOf`): those whose failures are checked at start. */
const SubagentsIndex = defineDoc<{ conversations: number[] }>({
	kind: "tau.subagents-index",
	version: 1,
	scope: "session",
	initial: () => ({ conversations: [] }),
	checkpointWhen: () => false,
});

// Before run-end reports, a reporter delivered one message to a subagent, waited for the answer to it, and posted it
// back, so an answer to a steer or to the user in the subagent's chat was never reported. Kept so that reporters a
// server left running finish after an upgrade; a subagent with one running keeps them until they are done.
type ReporterInput = { name: string; conversationId: ConversationId; message: string; followUp: boolean };
type ReporterState = { phase: "deliver" } | { phase: "report"; report?: string };
const Reporter = defineTask<ReporterInput, ReporterState, null>({
	name: "tau.subagent-reporter",
	version: 1,
	initial: () => ({ phase: "deliver" }),
	phases: {
		deliver: async (reporter, runtime, taskContext) => {
			const { name, conversationId, message, followUp } = reporter.input;
			const subagent = (await runtime.conversation(conversationId, taskContext))!;
			const request = { type: "input", content: message, whenBusy: followUp ? "followUp" : "steer" } as const;
			const submission = await subagent.submit({ ...request, requestId: `subagent:${reporter.id}` }, taskContext);
			const settled = await submission.wait(taskContext);
			await runtime.commit(async (tx) => {
				const next = (report?: string) => ({ status: "running", checkpoint: { phase: "report", report } }) as const;
				// Stopped, or withdrawn while queued: nothing to report.
				if (settled.status === "unanswered") {
					return next(settled.reason === "aborted" ? undefined : subagentReport(name, conversationId, "failed", `The subagent stopped: ${settled.reason}.`));
				}
				if (settled.type !== "input") return next();
				const agent = (await tx.doc(Subagents, runtime.conversationId)).agents[name]!;
				if (agent.reported.includes(settled.answer)) return next();
				agent.reported.push(settled.answer);
				const answer = (await tx.entry(AssistantEntry, settled.answer))?.model?.[0] as AssistantMessage | undefined;
				return next(subagentReport(name, conversationId, "answered", textOf(answer)));
			}, taskContext);
		},
		// As a steer: it starts a turn when this conversation is idle, or reaches it at its next step, so a conversation
		// still working reads it then, not after its whole answer.
		report: async (reporter, runtime, taskContext) => {
			const report = reporter.state.checkpoint.report;
			if (report !== undefined) {
				const main = (await runtime.conversation(runtime.conversationId, taskContext))!;
				const input = { type: "input", content: report, ...REPORT_INPUT } as const;
				await main.submit({ ...input, requestId: `subagent-report:${reporter.id}` }, taskContext);
			}
			await runtime.commit(() => ({ status: "terminal", outcome: { status: "completed", result: null } }), taskContext);
		},
	},
	abort: (_reporter, runtime, taskContext) =>
		runtime.commit(() => ({ status: "terminal", outcome: { status: "aborted" } }), taskContext),
});

// How a report or a note goes to the leader: as a steer, and kept through the leader's Stop. The subagent cannot send
// it again, so a Stop that withdrew it would lose the answer; kept, it waits in the queue, starts no run, and the
// leader's next run reads it with the message that starts it.
// Placed as an entry of its own kind (src/reports.ts): not the user's message, so not in the queue the apps show.
const REPORT_INPUT = { whenBusy: "steer", onAbort: "keep", entry: { kind: SUBAGENT_REPORT_KIND } } as const;

// A subagent's run that answered, reported to its leader: a run-end task of the run (`afterRun`), so the subagent is
// busy until the report is sent, Stop drops it, and a crash resumes it. Admitted in the task's terminal commit, under
// the answer's request ID: sent once.
type RunReportInput = { leader: ConversationId; name: string; report: string; requestId: string };
const RunReport = defineTask<RunReportInput, { phase: "report" }, null>({
	name: "tau.subagent-run-report",
	version: 1,
	initial: () => ({ phase: "report" }),
	phases: {
		report: async (task, runtime, taskContext) => {
			const leader = await runtime.conversation(task.input.leader, taskContext);
			await runtime.commit(async (tx) => {
				// What the subagent does next: its run ends with this task, and what is queued for it starts the next.
				const then = thenText(await tx.doc(InboxDoc, runtime.conversationId));
				const report = task.input.report.replace(/^(<subagent [^>]*?)>/, `$1 then="${escapeAttribute(then)}">`);
				const content = (await editedAway(tx, task.input.leader, task.input.name)) ? withFact(report, EDITED_AWAY) : report;
				// As a steer: it starts a turn when the leader is idle, or reaches it at its next step, so a leader still
				// working reads it then, not after its whole answer. The leader's Stop keeps it queued (REPORT_INPUT).
				if (leader !== undefined) await leader.admit(tx, { type: "input", content, ...REPORT_INPUT, requestId: task.input.requestId });
				return { status: "terminal", outcome: { status: "completed", result: null } };
			}, taskContext);
		},
	},
	abort: (_task, runtime, taskContext) => runtime.commit(() => ({ status: "terminal", outcome: { status: "aborted" } }), taskContext),
});

const reportAfterRun = hook(GenerationTask, {
	afterRun: async (run, api, context) => {
		const of = await api.snapshot(SubagentOf, api.conversationId, context);
		if (of?.leader === undefined || of.name === undefined) return undefined;
		const answer = (await api.entry(AssistantEntry, run.answer, context))?.model?.[0] as AssistantMessage | undefined;
		const report = subagentReport(of.name, api.conversationId, "answered", textOf(answer));
		return { tasks: [hookTask(RunReport, { leader: of.leader, name: of.name, report, requestId: `subagent-answer:${api.conversationId}:${run.answer}` })] };
	},
});

/** "401 {"error":{"message":"invalid x-api-key"}}" as "401: invalid x-api-key"; other text as it is. */
function cleanError(raw: string): string {
	const text = raw.trim();
	const brace = text.indexOf("{");
	if (brace === -1) return text;
	let json: unknown;
	try {
		json = JSON.parse(text.slice(brace));
	} catch {
		return text;
	}
	const message = (value: unknown): string | undefined => {
		if (typeof value === "string" && value !== "") return value;
		if (typeof value !== "object" || value === null) return undefined;
		const object = value as { error?: unknown; message?: unknown };
		return message(object.error) ?? (typeof object.message === "string" && object.message !== "" ? object.message : undefined);
	};
	const found = message(json);
	if (found === undefined) return text;
	const prefix = text.slice(0, brace).trim();
	return prefix === "" ? found : `${prefix}: ${found}`;
}

/** How a run that ended without an answer is told to the leader; undefined for what someone did (stop, a new context). */
export function failureNote(name: string, reason: string, given: string | undefined): string | undefined {
	// A provider's error is often its status and a JSON body: the body's innermost message says it (as the app's
	// ModelErrorText.clean), and a long one's start.
	const cleaned = given === undefined ? undefined : cleanError(given);
	const detail = cleaned === undefined || cleaned.length <= 300 ? cleaned : `${cleaned.slice(0, 299)}…`;
	const why = (() => {
		switch (reason) {
			case "aborted":
			case "reset":
				return undefined;
			case "model_error":
				return `the model failed${detail === undefined ? "" : ` (${detail})`}`;
			case "no_model":
				return detail ?? "no model";
			case "interrupted":
				return "the server stopped while it was answering";
			case "restart_limit":
				return "the server stopped too many times while it ran";
			case "turn_limit":
				return `it reached its turn limit${detail === undefined ? "" : ` (${detail})`}`;
			case "nothing_to_answer":
				return "it had nothing to answer";
			case "orphaned":
				return `it could not run here${detail === undefined ? "" : ` (${detail})`}`;
			default:
				return detail ?? reason;
		}
	})();
	return why === undefined ? undefined : `${name} failed: ${why}.`;
}

type RunFailure = { taskId: number; reason: string; detail?: string };

/**
 * Tells a subagent's leader when one of its runs failed, from the subagent's `pi.live.runFailure`, which no hook
 * reports: as the commit that ends the run is stored, and at start for those a stop of the server came between (the
 * failure stays until the subagent's next run). A request ID of the failed run's task makes it arrive once.
 */
export class SubagentFailures {
	readonly #harness: Harness;
	readonly #unsubscribe: () => void;
	readonly #sent = new Set<string>();
	#closed = false;

	constructor(harness: Harness) {
		this.#harness = harness;
		this.#unsubscribe = onCommit(harness, (publication) => {
			for (const change of publication.changes) {
				if (change.type !== "document" || change.kind !== "change" || change.conversationId === undefined || change.record.kind !== LiveDoc.definition.kind) continue;
				const live = change.value as { run?: unknown; runFailure?: RunFailure };
				if (live.run !== undefined || live.runFailure === undefined) continue;
				const id = change.conversationId;
				const failure = live.runFailure;
				// Commit listeners must not call Session APIs.
				setTimeout(() => void this.#note(id, failure), 0);
			}
		});
	}

	/** The failures a stop of the server came between, as `SubagentsIndex` lists the subagents. */
	async sweep(): Promise<void> {
		const index = await this.#harness.snapshot(SubagentsIndex, BACKGROUND_CONTEXT);
		for (const id of index?.conversations ?? []) {
			const live = await this.#harness.snapshot(LiveDoc, id as ConversationId, BACKGROUND_CONTEXT);
			if (live?.run === undefined && live?.runFailure !== undefined) await this.#note(id as ConversationId, live.runFailure as RunFailure);
		}
	}

	close(): void {
		this.#closed = true;
		this.#unsubscribe();
	}

	async #note(id: ConversationId, failure: RunFailure): Promise<void> {
		const requestId = `subagent-failed:${id}:${failure.taskId}`;
		if (this.#closed || this.#sent.has(requestId)) return;
		this.#sent.add(requestId);
		try {
			const of = await this.#harness.snapshot(SubagentOf, id, BACKGROUND_CONTEXT);
			if (of?.leader === undefined || of.name === undefined) return;
			const note = failureNote(of.name, failure.reason, failure.detail);
			if (note === undefined) return;
			const leader = await this.#harness.conversation(of.leader, BACKGROUND_CONTEXT);
			const report = subagentReport(of.name, id, "failed", note);
			const away = await leader?.commit((tx) => editedAway(tx, of.leader!, of.name!), BACKGROUND_CONTEXT);
			const content = away === true ? withFact(report, EDITED_AWAY) : report;
			await leader?.submit({ type: "input", content, ...REPORT_INPUT, requestId }, BACKGROUND_CONTEXT);
		} catch (error) {
			this.#sent.delete(requestId);
			if (!this.#closed) console.error(`[tau] subagent ${id}: failure not reported:`, error);
		}
	}
}

const THINKING_LEVELS = ["off", "minimal", "low", "medium", "high", "xhigh", "max"] as const;

/**
 * The entry a forked subagent starts from: the one before the assistant message making this call, so the copy holds the
 * whole conversation up to the request, and not the call itself, whose result it would never see.
 */
async function forkPoint(tx: Tx, conversationId: ConversationId, callId: string): Promise<EntryId | undefined> {
	let cursor: Parameters<Tx["scanEntries"]>[2];
	let found = false;
	for (let pages = 0; pages < 20; pages++) {
		const page = await tx.scanEntries({ conversationId }, 50, cursor);
		for (const entry of page.items) {
			if (found) return entry.id;
			const message = (entry as { model?: AssistantMessage[] }).model?.[0];
			if (entry.kind === "pi.assistant" && message?.content?.some((part) => part.type === "toolCall" && part.id === callId)) found = true;
		}
		if (page.next === undefined) return undefined;
		cursor = page.next;
	}
	return undefined;
}

/** Makes `leader` the subagent's leader: its runs report there from now on. */
async function lead(tx: Tx, leader: ConversationId, child: ConversationId, name: string): Promise<void> {
	const of = await tx.doc(SubagentOf, child);
	of.leader = leader;
	of.name = name;
	const index = await tx.doc(SubagentsIndex);
	if (!index.conversations.includes(child)) index.conversations.push(child);
}

const subagentTool = defineTool({
	name: "subagent",
	description:
		"Run work in the background with named subagents, each with the same tools and working directory and its own " +
		"conversation. They never block you: start them, keep answering, and each answer arrives later as a message " +
		'starting with <subagent name="…">, at your next step if you are still working; it needs no reply unless the ' +
		"user should hear about it. A subagent works only between a message and its answer: once it answers it is idle " +
		"until it is sent another message, whatever its answer says it will do next; the report's then says which. " +
		"Actions: spawn (name, message: the task), send (name, message: steering by default, which a working subagent " +
		"reads at its next step, after the call it is running, which can take minutes; followUp: true waits for its " +
		"current answer instead; interrupt: true stops what it is doing first, so it reads the message at once, and " +
		"withdraws what was queued for it), stop (name: stops its current work and withdraws what was queued), status " +
		"(name, or every subagent without one: what it is doing and what is queued for it). Use subagents " +
		"for independent investigations that would fill this conversation with tool output; start several to work in " +
		"parallel. A spawn can take fork: true to start from a copy of this conversation, for work that needs what was " +
		"said so far; model (provider/id) and thinking to run on another model or effort, such as a fast one for search. " +
		"A send can take them too, with or without a message: the subagent switches from its next request, and the new " +
		"model reads its whole conversation once without the prompt cache.",
	parameters: obj({
		action: union([lit("spawn"), lit("send"), lit("stop"), lit("status")]),
		name: opt(str({ description: "A short name, such as reader or tests" })),
		message: opt(str({ description: "The task for spawn, or the message for send" })),
		followUp: opt(bool()),
		interrupt: opt(bool({ description: "send: stop the subagent's current work first, so it reads the message at once" })),
		fork: opt(bool({ description: "spawn: start from a copy of this conversation instead of empty" })),
		model: opt(str({ description: 'spawn or send: provider/id of the model to run on; on spawn, yours when omitted. The ones available: models.getAvailableOfType("chat") in code mode' })),
		thinking: opt(union(THINKING_LEVELS.map((level) => lit(level)))),
	}, { open: true }),
	// A call cut off by a crash is not run again: a repeated stop could stop newer work. The model sees the call was
	// interrupted and can ask with status.
	replay: "unsafe",
	execute: async (args, api, callContext: Context) => {
		const { action, name, message, followUp, fork, interrupt } = args;
		let model: ModelRef | undefined;
		let thinkingLevel: ModelThinkingLevel | undefined;
		const nested = isNested(api.callId);
		/** From a script, what the call did goes in an entry of its own (src/shown.ts), in the commit that does it. */
		const show = async (tx: Tx, conversationId: ConversationId) => {
			if (!nested || action === "status" || name === undefined) return;
			await tx.appendEntry(SubagentEntry, api.conversationId, {
				data: {
					callId: api.callId,
					action,
					name,
					...(message === undefined || action === "stop" ? {} : { message }),
					conversationId,
					...(model === undefined ? {} : { model: `${model.provider}/${model.modelId}` }),
					...(thinkingLevel === undefined ? {} : { thinking: thinkingLevel }),
					...(fork === true ? { fork: true as const } : {}),
					at: api.now(),
				},
			});
		};
		const reply = (text: string, conversationId?: ConversationId) => ({
			output: [{ type: "text" as const, text }],
			...(conversationId === undefined || name === undefined
				? {}
				: { details: { name, conversationId, action, ...(model === undefined ? {} : { model: `${model.provider}/${model.modelId}` }), ...(thinkingLevel === undefined ? {} : { thinking: thinkingLevel }), ...(fork === true ? { fork: true } : {}) } }),
		});
		const registry = (await api.snapshot(Subagents, api.conversationId, callContext)) ?? { agents: {}, reporters: {} };
		/**
		 * What a subagent is doing and what is queued for it: "working (running bash for 4m 10s; 1 steering message
		 * queued)", "idle". A running call's time counts from when its task started.
		 */
		const describe = async (conversationId: ConversationId) => {
			const live = await api.snapshot(LiveDoc, conversationId, callContext);
			const starts: number[] = [];
			for (const slot of live?.tools ?? []) {
				if (slot.taskId === undefined || slot.status === "pending" || slot.status === "done") continue;
				const startedAt = (await api.getTask(slot.taskId, callContext))?.startedAt;
				if (startedAt !== undefined) starts.push(startedAt);
			}
			const since = starts.length === 0 ? undefined : Math.min(...starts);
			const inbox = await api.snapshot(InboxDoc, conversationId, callContext);
			const doing = doingText(live, since, api.now());
			const queued = queuedText(inbox);
			const details = [...(doing === undefined ? [] : [doing]), ...(queued === undefined ? [] : [`${queued} queued`])];
			return { busy: doing !== undefined, doing, queued, text: `${doing === undefined ? "idle" : "working"}${details.length === 0 ? "" : ` (${details.join("; ")})`}` };
		};

		if (action === "status") {
			const names = name === undefined ? Object.keys(registry.agents) : [name];
			const lines: string[] = [];
			for (const each of names) {
				const found = Object.hasOwn(registry.agents, each) ? registry.agents[each] : undefined;
				if (found === undefined) continue;
				const state = await describe(found.conversationId);
				// What it runs on, so that a switch (send with model or thinking) knows what it switches from.
				const runsOn = await api.snapshot(AgentDoc, found.conversationId, callContext);
				const parts = [state.text, runsOn?.model === undefined ? "the server's default model" : `${runsOn.model.provider}/${runsOn.model.modelId}`];
				if (runsOn?.thinkingLevel !== undefined) parts.push(`thinking ${runsOn.thinkingLevel}`);
				lines.push(`${each}: ${parts.join(", ")}`);
			}
			return reply(lines.length === 0 ? "No subagents." : lines.join("\n"));
		}
		if (name === undefined || name.trim() === "") return reply(`${action} needs a name.`);
		const agent = Object.hasOwn(registry.agents, name) ? registry.agents[name] : undefined;
		if (action !== "spawn" && agent === undefined) return reply(`No subagent named ${name}.`);

		if (action === "stop") {
			await (await api.conversation(agent!.conversationId, callContext))!.abort(callContext);
			if (nested) await api.commit((tx) => show(tx, agent!.conversationId), callContext);
			return reply(`Stopped ${name}.`, agent!.conversationId);
		}
		// A send that only switches the model or effort needs no message.
		const switching = args.model !== undefined || args.thinking !== undefined;
		const hasMessage = message !== undefined && message.trim() !== "";
		if (!hasMessage && !(action === "send" && switching)) return reply(`${action} needs a message.`);

		// Another model or effort: one the server has credentials for, at a level it has (pi's clampThinkingLevel). A
		// spawn starts as a copy of this agent, a send changes the subagent's: what is not given stays theirs, and their
		// thinking level is fitted to a new model, as the app's model picker fits it.
		if (switching) {
			const current = action === "send" ? ((await api.snapshot(AgentDoc, agent!.conversationId, callContext)) ?? {}) : await api.agent(callContext);
			const available = await api.models.getAvailable();
			let found = available.find((each) => args.model === undefined || `${each.provider}/${each.id}` === args.model || each.id === args.model);
			if (args.model === undefined) {
				found = current.model === undefined ? undefined : api.models.getModel(current.model.provider, current.model.modelId);
			} else if (found === undefined) {
				const names = available.slice(0, 40).map((each) => `${each.provider}/${each.id}`);
				return reply(`No model ${args.model}. Available: ${names.join(", ")}.`);
			}
			if (found !== undefined && args.model !== undefined) model = { provider: found.provider, modelId: found.id };
			const asked = args.thinking ?? current.thinkingLevel ?? "off";
			const fitted = found === undefined ? asked : clampThinkingLevel(found, asked);
			if (args.thinking !== undefined || fitted !== asked) thinkingLevel = fitted;
		}
		const change = {
			...(model === undefined ? {} : { model }),
			...(thinkingLevel === undefined ? {} : { thinkingLevel: thinkingLevel === "off" ? null : thinkingLevel }),
		};
		const runsOn = [model === undefined ? undefined : `${model.provider}/${model.modelId}`, thinkingLevel === undefined ? undefined : `thinking ${thinkingLevel}`].filter((each) => each !== undefined).join(", ");

		type Created = { error: string } | { conversationId: ConversationId; admit: boolean };
		const created = await api.commit(async (tx): Promise<Created> => {
			const state = await tx.doc(Subagents, api.conversationId);
			// Tables are read before the first write.
			// From a script, the call the model made: the script's.
			const at = action === "spawn" && fork === true && !Object.hasOwn(state.agents, name) ? await forkPoint(tx, api.conversationId, modelCallId(api.callId)) : undefined;
			// Where in this chat the work was given: a report says so when an edit has since hidden it (src/versions.ts).
			const calledAt = await tx.latestEntryId(api.conversationId);
			if (action === "spawn") {
				if (Object.hasOwn(state.agents, name)) return { error: `${name} already exists; use send.` };
				const depth = await depthOf(tx, api.conversationId);
				// Owned by a background task of this conversation: its Stop and idle waits skip it.
				const anchor = await tx.createTask(Anchor, null, { ownership: { kind: "conversation" }, background: true });
				// Owned by a task of this conversation: it starts as a copy of this agent, and with fork, of its transcript.
				const ownership = { kind: "task", taskId: anchor } as const;
				const child = at === undefined ? await tx.createConversation({ ownership }) : await tx.forkConversation(api.conversationId, at, { ownership });
				await configure(tx, child.id, { ...(await subagentAgent(tx, name, api.conversationId, depth + 1, at !== undefined)), ...change });
				(await tx.doc(MetaDoc, child.id)).title = `${name}: ${taskTitle(message!)}`;
				state.agents[name] = { conversationId: child.id, reported: [], ...(calledAt === undefined ? {} : { calledAt }) };
				await lead(tx, api.conversationId, child.id, name);
				return { conversationId: child.id, admit: true };
			}
			const conversationId = state.agents[name]!.conversationId;
			// Before the message goes in, so that it runs on what the call switches to; after this commit's reads of tables.
			const configureFirst = () => (switching ? configure(tx, conversationId, change) : Promise.resolve());
			if (!hasMessage) {
				await configureFirst();
				await show(tx, conversationId);
				return { conversationId, admit: false };
			}
			if (calledAt !== undefined) state.agents[name]!.calledAt = calledAt;
			// A subagent started before run-end reports, with a reporter still waiting on it: its messages go on through
			// reporters, else it would report one answer twice. Without one, it reports its runs from now on.
			const of = await tx.doc(SubagentOf, conversationId);
			if (of.leader === undefined) {
				for (const reporter of Object.values(state.reporters)) {
					const record = await tx.task(reporter);
					const input = record?.input as ReporterInput | undefined;
					if (input?.conversationId === conversationId && record!.state.status !== "terminal" && record!.state.status !== "completing") {
						await configureFirst();
						state.reporters[api.taskId] = await tx.createTask(Reporter, { name, conversationId, message: message!, followUp: followUp === true }, { ownership: { kind: "conversation" }, background: true });
						await show(tx, conversationId);
						return { conversationId, admit: false };
					}
				}
				await lead(tx, api.conversationId, conversationId, name);
			}
			await configureFirst();
			return { conversationId, admit: true };
		}, callContext);
		if ("error" in created) return reply(created.error);

		const { conversationId } = created;
		const text = message!;
		const whenBusy = action === "send" && followUp === true ? "followUp" : "steer";
		// What the subagent was doing when the message went in, which says when it reads it.
		let delivery = "";
		if (created.admit) {
			const subagent = (await api.conversation(conversationId, callContext))!;
			let before = action === "send" ? await describe(conversationId) : undefined;
			// Interrupted: its run and what was queued for it stop first, so the message starts a run of its own at once.
			if (action === "send" && interrupt === true && before !== undefined && (before.busy || before.queued !== undefined)) {
				await subagent.abort(callContext);
				delivery = ` Stopped ${before.doing ?? "it"}${before.queued === undefined ? "" : ` and withdrew the ${before.queued} queued for it`}; it starts on this now.`;
				before = undefined;
			}
			// The message, admitted with what the call shows, under the call's request ID: a call cut off after it is not
			// run again (replay: "unsafe").
			const busy = await api.commit(async (tx) => {
				// Read before the admission, which starts a run in this commit when there is none.
				const wasBusy = (await tx.doc(LiveDoc, conversationId)).run !== undefined;
				await subagent.admit(tx, { type: "input", content: text, whenBusy, requestId: `subagent:${api.taskId}` });
				await show(tx, conversationId);
				return wasBusy;
			}, callContext);
			if (action === "send" && delivery === "") {
				if (!busy) delivery = " It was idle and starts on it now.";
				else if (whenBusy === "followUp") delivery = ` Queued as a follow-up: it is ${before?.doing ?? "working"} and reads it once it has answered.`;
				else delivery = ` Queued as steering: it is ${before?.doing ?? "working"} and reads it at its next step, when that is done. Send with interrupt: true to have it read it now.`;
			}
		}
		const switched = runsOn === "" ? "" : ` It runs on ${runsOn} from its next request.`;
		const result = !hasMessage ? `${name} runs on ${runsOn} from its next request.` : action === "send" ? `Sent to ${name}.${delivery}${switched}` : `Started ${name}. Its answer will arrive as a message.`;
		const current = (await api.snapshot(Subagents, api.conversationId, callContext))?.agents[name];
		return reply(result, current?.conversationId);
	},
});

// The tasks come with the extension, so reporters still pending resume after a restart.
export const Subagent: Extension = defineExtension({ name: "subagent", tasks: [Anchor, Reporter], tools: [subagentTool] });

// The report of a subagent's runs: in an extension of its own, which subagents keep (they leave out `subagent`).
export const SubagentReports: Extension = defineExtension({ name: "subagent-reports", tasks: [RunReport], hooks: [reportAfterRun] });

/** A subagent to copy into a fork, as it was at the fork point, with its own subagents. */
export type SubagentCopy = { name: string; from: ConversationId; at: EntryId; title?: string; forked: boolean; children: SubagentCopy[] };

/**
 * The subagents of `leader` started before entry `before`, each at its newest entry below it: what a fork at that point
 * copies (docs/edits-and-forks.md). Entry IDs are global and ordered, so "as it was at the fork point" is exact. Read
 * before the fork's commit, whose `init` may not read tables.
 */
export async function subagentCopies(harness: Harness, leader: ConversationId, before: EntryId, context: Context): Promise<SubagentCopy[]> {
	const agents = (await harness.snapshot(Subagents, leader, context))?.agents ?? {};
	const copies: SubagentCopy[] = [];
	for (const [name, agent] of Object.entries(agents)) {
		if (agent.conversationId >= before) continue;
		const conversation = await harness.conversation(agent.conversationId, context);
		if (conversation === undefined) continue;
		const last = (await conversation.entries({ maxEntryId: (before - 1) as EntryId, order: "descending" }, 1, undefined, context)).items[0];
		if (last === undefined) continue;
		const title = (await harness.snapshot(MetaDoc, agent.conversationId, context))?.title;
		const record = await conversation.commit((tx) => tx.conversation(agent.conversationId), context);
		copies.push({
			name,
			from: agent.conversationId,
			at: last.id,
			...(title === undefined ? {} : { title }),
			forked: record?.parent !== undefined,
			children: await subagentCopies(harness, agent.conversationId, before, context),
		});
	}
	return copies;
}

/**
 * Makes the copies in a fork's commit (writes only): each a fork of its subagent, owned by an anchor of `leader`, told
 * who its leader is now, and reporting there. `depth` is the copies' depth.
 */
export async function makeSubagentCopies(tx: Tx, leader: ConversationId, copies: readonly SubagentCopy[], depth: number): Promise<void> {
	const state = await tx.doc(Subagents, leader);
	for (const copy of copies) {
		const anchor = await tx.createTask(Anchor, null, { ownership: { kind: "conversation" }, background: true, conversationId: leader });
		const child = await tx.forkConversation(copy.from, copy.at, { ownership: { kind: "task", taskId: anchor } });
		await configure(tx, child.id, await subagentAgent(tx, copy.name, leader, depth, copy.forked));
		if (copy.title !== undefined) (await tx.doc(MetaDoc, child.id)).title = copy.title;
		state.agents[copy.name] = { conversationId: child.id, reported: [] };
		await lead(tx, leader, child.id, copy.name);
		await makeSubagentCopies(tx, child.id, copy.children, depth + 1);
	}
}

/** What a fork is told: whose fork it is. Facts only. */
export function forkInstructions(serverId: string, title: string | undefined, source: ConversationId): string {
	const link = chatLink(serverId, source);
	const chat = title === undefined ? `the chat ${link}` : `the chat "${title}" (${link})`;
	return `This chat is a fork of ${chat}: the messages up to where it was forked are that chat's.`;
}
