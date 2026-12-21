// Timers (docs/timers.md): a chat's message to itself, once or on a schedule. When one fires, a `<tau:timer>` message
// goes into the chat that set it, as a follow-up (after the answer of a run going on), and starts a run. A fire's run
// with nothing to say calls `timer quiet`, and its answer neither pushes nor counts as unread.
//
// Each timer is a row of `tau.timers` (the server's, so any chat and Settings list and manage any timer) and a durable
// task, background and owned by its chat as bash's watcher is, that sleeps until its next fire or a signal: a change
// (update, pause, resume, run now, cancel, a new time zone) bumps the timer's `rev` and signals the key the task sleeps
// on, so nothing is aborted to change it. A fire and the next sleep are one commit, under a request ID of the fire's
// number, so a fire happens once whatever stops the server. A server down across fires fires once when it comes up,
// saying how late, and counts the ones it missed; a fire due while the last one waits or runs is dropped and counted.
import { BACKGROUND_CONTEXT, type Context } from "@earendil-works/chord/context";
import { arr, bool, int, lit, obj, opt, str, union } from "@earendil-works/pi-schema";
import {
	type ConversationId,
	defineDoc,
	defineExtension,
	defineSignal,
	defineTask,
	defineTool,
	type EntryId,
	type Extension,
	type Harness,
	LiveDoc,
	section,
	type SubmissionId,
	type Storage,
	type SubmissionRecord,
	type TaskId,
	type Tx,
} from "@earendil-works/pi-durable";
import { MetaDoc, ServerDoc } from "./host.ts";
import { TIMER_FIRE_KIND } from "./reports.ts";
import { describeRule, type End, firesBetween, namesSchedule, nextWithin, parseMoment, parseRule, type Rule, type ScheduleArgs, ScheduleError } from "./schedule.ts";
import { formatDuration, formatTime } from "./time.ts";

export type TimerState = "active" | "paused" | "ended" | "cancelled";

/** A fire, or one that was dropped because the last one still waited or ran. */
export type Fire = {
	/** The fire's number; a dropped one has none. */
	n?: number;
	/** When it fired (or was dropped), and when it was due. */
	at: number;
	due: number;
	/** The input it put in the chat. */
	submission?: SubmissionId;
	/** Dropped: the last fire still waited or ran. */
	dropped?: true;
	/** Fires missed before it, while the server was down. */
	missed?: number;
	/** Its run had nothing to say (`timer quiet`). */
	quiet?: true;
};

export type TimerRecord = {
	id: number;
	conversationId: ConversationId;
	title: string;
	prompt: string;
	rule: Rule;
	until?: number;
	times?: number;
	createdAt: number;
	/** Who set it: a chat's call, or the user. */
	by: { conversationId: ConversationId; callId: string } | "user";
	taskId?: TaskId;
	/** Bumped by every change. */
	rev: number;
	/**
	 * The task's sleeps, counted: it sleeps on `s<sleep>`, a key of its own each time, since one a deadline ended is
	 * expired for good (durable's spec, 5.6). A change signals it.
	 */
	sleep?: number;
	state: TimerState;
	/** Fire at the next wake, keeping the schedule (Run Now). */
	runNow?: true;
	nextAt?: number;
	fires: number;
	/** Fires missed or dropped, in all. */
	skipped: number;
	/** The newest fires, newest last. */
	recent: Fire[];
	/** When it ended or was cancelled. */
	endedAt?: number;
};

const RECENT_FIRES = 10;
/** How long an ended or cancelled timer stays listed. */
const ENDED_KEPT_MS = 30 * 86_400_000;
/** Quiet fires a chat remembers (`MetaState.quietInputs`). */
const QUIET_INPUTS = 20;
const MAX_TITLE = 60;
const MAX_PROMPT = 8_000;

export const TimersDoc = defineDoc<{ nextId: number; timers: Record<string, TimerRecord> }>({
	kind: "tau.timers",
	version: 1,
	scope: "session",
	initial: () => ({ nextId: 1, timers: {} }),
	checkpointWhen: () => false,
});

const Changed = defineSignal({ name: "tau.timer-changed", version: 1, schema: obj({}) });
const keyOf = (sleep: number) => `s${sleep}`;

export type TimersHost = {
	timeZone(): string;
	/** The Harness clock (`HarnessOptions.now`). */
	now(): number;
	storage(): Storage;
};

// MARK: - Reading

const isLive = (timer: TimerRecord) => timer.state === "active" || timer.state === "paused";

/** A chat's timers that can still fire, as its Dialog counts them. */
function liveCount(timers: Record<string, TimerRecord>, conversationId: ConversationId): number {
	return Object.values(timers).filter((timer) => timer.conversationId === conversationId && isLive(timer)).length;
}

/** The chat's count in its meta, for its Dialog (the menu's Timers row), and old ended timers dropped. */
async function settle(tx: Tx, doc: { timers: Record<string, TimerRecord> }, conversationId: ConversationId, now: number): Promise<void> {
	for (const [key, timer] of Object.entries(doc.timers)) {
		if (!isLive(timer) && timer.endedAt !== undefined && now - timer.endedAt > ENDED_KEPT_MS) delete doc.timers[key];
	}
	const meta = await tx.doc(MetaDoc, conversationId);
	const count = liveCount(doc.timers, conversationId);
	if (count === 0) delete meta.timers;
	else if (meta.timers !== count) meta.timers = count;
}

function end(timer: TimerRecord, state: "ended" | "cancelled", now: number): void {
	timer.state = state;
	timer.endedAt = now;
	delete timer.nextAt;
	delete timer.runNow;
}

function pushFire(timer: TimerRecord, fire: Fire): void {
	timer.recent.push(fire);
	if (timer.recent.length > RECENT_FIRES) timer.recent.splice(0, timer.recent.length - RECENT_FIRES);
}

const endOf = (timer: TimerRecord): End => ({ ...(timer.until === undefined ? {} : { until: timer.until }), ...(timer.times === undefined ? {} : { times: timer.times }) });

// MARK: - What the model reads

function escapeAttribute(value: string): string {
	return value.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
}

/** A prompt closing the tag early cannot pass for the fire's own end. */
function escapeText(value: string): string {
	return value.replace(/<(\/?)tau:timer/g, "&lt;$1tau:timer");
}

/** What a fire's entry keeps, for the apps' card: the timer then. */
export type TimerFireData = {
	id: number;
	title: string;
	schedule: string;
	n: number;
	due: number;
	at: number;
	late?: number;
	skipped?: number;
	next?: number;
	last?: true;
};

/** A fire as the model reads it: `<tau:timer id="3" title="…" schedule="…" fire="12" next="…">prompt</tau:timer>`. */
export function fireText(data: TimerFireData, prompt: string, zone: string): string {
	const attributes = [
		`id="${data.id}"`,
		`title="${escapeAttribute(data.title)}"`,
		`schedule="${escapeAttribute(data.schedule)}"`,
		`fire="${data.n}"`,
		...(data.late === undefined ? [] : [`late="${formatDuration(data.late)}"`]),
		...(data.skipped === undefined ? [] : [`skipped="${data.skipped}"`]),
		data.next === undefined ? `last="true"` : `next="${formatTime(data.next, zone)}"`,
	];
	return `<tau:timer ${attributes.join(" ")}>\n${escapeText(prompt)}\n</tau:timer>`;
}

/** The prompt inside a fire's text, for the dev model, which answers what the user wrote. */
export function firePrompt(text: string): string | undefined {
	const match = /^<tau:timer [^>]*>\n([\s\S]*)\n<\/tau:timer>$/.exec(text.trim());
	return match?.[1]?.replace(/&lt;(\/?)tau:timer/g, "<$1tau:timer");
}

/** A late fire says so from a minute on. */
const LATE_MS = 60_000;

// MARK: - The task

type TimerInput = { id: number };
type TimerCheckpoint = { phase: "arm" } | { phase: "fire"; due: number; rev: number };

function timerTask(host: TimersHost) {
	return defineTask<TimerInput, TimerCheckpoint, null>({
		name: "tau.timer",
		version: 1,
		initial: () => ({ phase: "arm" }),
		phases: {
			arm: (task, runtime, context) =>
				runtime.commit(async (tx) => {
					const doc = await tx.doc(TimersDoc);
					return arm(tx, doc, task.input.id, runtime.now(), host.timeZone());
				}, context),
			fire: async (task, runtime, context) => {
				const checkpoint = task.state.checkpoint as Extract<TimerCheckpoint, { phase: "fire" }>;
				const woken = task.state.wake;
				const id = task.input.id;
				// The task is its chat's: the fire goes there.
				const conversation = await runtime.conversation(runtime.conversationId, context);
				await runtime.commit(async (tx) => {
					const now = runtime.now();
					const zone = host.timeZone();
					const doc = await tx.doc(TimersDoc);
					const timer = doc.timers[String(id)];
					if (timer === undefined || !isLive(timer)) return { status: "terminal", outcome: { status: "completed", result: null } } as const;
					// A change, not the time: arm again, or fire now for Run Now.
					if (woken?.reason === "signal" && timer.runNow !== true) return arm(tx, doc, id, now, zone);
					if (timer.state === "paused" && timer.runNow !== true) return arm(tx, doc, id, now, zone);
					if (woken?.reason !== "signal" && checkpoint.due > now) return arm(tx, doc, id, now, zone);
					const runNow = timer.runNow === true;
					delete timer.runNow;
					const due = runNow ? now : checkpoint.due;
					// Fires the server missed after this one was due; the next is the first still ahead.
					const missed = runNow ? 0 : firesBetween(timer.rule, due, now, zone);
					const previous = timer.recent.findLast((fire) => fire.submission !== undefined)?.submission;
					const waiting = previous === undefined ? false : isOpen(await tx.submission(previous));
					if (conversation === undefined) {
						end(timer, "ended", now);
						await settle(tx, doc, timer.conversationId, now);
						return { status: "terminal", outcome: { status: "completed", result: null } } as const;
					}
					if (waiting) {
						timer.skipped += 1 + missed;
						pushFire(timer, { at: now, due, dropped: true, ...(missed > 0 ? { missed } : {}) });
					} else {
						const n = timer.fires + 1;
						const next = nextWithin(timer.rule, endOf(timer), n, now, zone);
						const late = now - due >= LATE_MS ? now - due : undefined;
						// Skipped since the last fire: those missed now, and those dropped or missed in between.
						const sinceLast = missed + skippedSinceLastFire(timer);
						const data: TimerFireData = {
							id,
							title: timer.title,
							schedule: describeRule(timer.rule),
							n,
							due,
							at: now,
							...(late === undefined ? {} : { late }),
							...(sinceLast > 0 ? { skipped: sinceLast } : {}),
							...(next === undefined ? { last: true as const } : { next }),
						};
						const submission = await conversation.admit(tx, {
							type: "input",
							content: fireText(data, timer.prompt, zone),
							whenBusy: "followUp",
							onAbort: "keep",
							entry: { kind: TIMER_FIRE_KIND, data },
							requestId: `timer:${id}:${n}`,
						});
						timer.fires = n;
						timer.skipped += missed;
						pushFire(timer, { n, at: now, due, submission, ...(missed > 0 ? { missed } : {}) });
					}
					return arm(tx, doc, id, now, zone);
				}, context);
			},
		},
		abort: (task, runtime, context) =>
			runtime.commit(async (tx) => {
				const doc = await tx.doc(TimersDoc);
				const timer = doc.timers[String(task.input.id)];
				if (timer !== undefined && isLive(timer)) {
					end(timer, "cancelled", runtime.now());
					await settle(tx, doc, timer.conversationId, runtime.now());
				}
				return { status: "terminal", outcome: { status: "aborted" } } as const;
			}, context),
	});
}

/** Dropped or missed fires since the last fire that went in. */
function skippedSinceLastFire(timer: TimerRecord): number {
	let count = 0;
	for (let index = timer.recent.length - 1; index >= 0; index--) {
		const fire = timer.recent[index]!;
		if (fire.n !== undefined) break;
		count += 1 + (fire.missed ?? 0);
	}
	return count;
}

function isOpen(record: SubmissionRecord | undefined): boolean {
	return record !== undefined && (record.status === "queued" || record.status === "placed");
}

/** The sleep until the timer's next fire, or a change; the end when it has none. In the caller's commit. */
async function arm(tx: Tx, doc: { timers: Record<string, TimerRecord> }, id: number, now: number, zone: string) {
	const timer = doc.timers[String(id)];
	if (timer === undefined || !isLive(timer)) return { status: "terminal", outcome: { status: "completed", result: null } } as const;
	if (timer.runNow === true) return { status: "running", checkpoint: { phase: "fire", due: now, rev: timer.rev } } as const;
	timer.sleep = (timer.sleep ?? 0) + 1;
	const signals = [Changed.key(keyOf(timer.sleep))];
	if (timer.state === "paused") {
		delete timer.nextAt;
		await settle(tx, doc, timer.conversationId, now);
		return { status: "sleeping", signals, checkpoint: { phase: "fire", due: Number.MAX_SAFE_INTEGER, rev: timer.rev } } as const;
	}
	const next = nextWithin(timer.rule, endOf(timer), timer.fires, now, zone);
	if (next === undefined) {
		end(timer, "ended", now);
		await settle(tx, doc, timer.conversationId, now);
		return { status: "terminal", outcome: { status: "completed", result: null } } as const;
	}
	timer.nextAt = next;
	await settle(tx, doc, timer.conversationId, now);
	return { status: "sleeping", until: next, signals, checkpoint: { phase: "fire", due: next, rev: timer.rev } } as const;
}

/** A change to a timer, in the caller's commit: the task woken first (a signal precedes any table write), then `apply`. */
async function change(tx: Tx, id: number, apply: (timer: TimerRecord) => void, now: number): Promise<TimerRecord> {
	const doc = await tx.doc(TimersDoc);
	const timer = doc.timers[String(id)];
	if (timer === undefined) throw new TimerError(`No timer ${id}`);
	if (!isLive(timer)) throw new TimerError(`Timer ${id} has ${timer.state === "ended" ? "ended" : "been cancelled"}`);
	// Its current sleep's key; one a fire is past already is closed, and the fire reads this change anyway.
	if (timer.taskId !== undefined && timer.sleep !== undefined) await tx.signal(timer.taskId, Changed, keyOf(timer.sleep), {});
	apply(timer);
	timer.rev += 1;
	await settle(tx, doc, timer.conversationId, now);
	return copy(timer);
}

/** A detached copy of a document's value. */
function copy<T>(value: T): T {
	return JSON.parse(JSON.stringify(value)) as T;
}

export class TimerError extends Error {}

/** The answers quiet fires settled with (`MetaState.quietInputs`): no push, no unread. */
export async function quietAnswers(storage: Storage, inputs: readonly number[] | undefined, context: Context): Promise<Set<number>> {
	const answers = new Set<number>();
	for (const id of inputs ?? []) {
		const record = await storage.submission(id as SubmissionId, context);
		if (record?.type === "input" && record.status === "done") answers.add(Number(record.answer));
	}
	return answers;
}

/** Whether `entry` is the answer of a quiet fire's run. */
export async function answersQuietly(storage: Storage, inputs: readonly number[] | undefined, entry: EntryId, context: Context): Promise<boolean> {
	if (inputs === undefined || inputs.length === 0) return false;
	return (await quietAnswers(storage, inputs, context)).has(Number(entry));
}

// MARK: - The tool

const DESCRIPTION =
	"Timers: a message to this chat, once or on a schedule, that starts a run when it fires, as " +
	'<tau:timer id="…" title="…" schedule="…" fire="…">your prompt</tau:timer>. For reminders, routines and watches the ' +
	"user asks for. Actions: set (title: a few words the user sees; prompt: what to do when it fires, standing on its own: " +
	"what to do, what is known so far, what is worth telling the user, when to stop; and one of at: \"2026-12-22 09:00\" or " +
	"\"09:00\" for the next one, after: \"20m\", every: \"2h\" (5m at least), daily: \"09:00\" with days: [\"mon\", …] or " +
	"[\"weekdays\"], monthly: 15 (-1 the last day) with time: \"09:00\", yearly: \"03-15\" with time, or repeat: daily, " +
	"weekly, monthly or yearly with time, interval (2: every other week; 3 months: each quarter), days (weekly), day " +
	"(monthly, yearly; -1 the last), month (yearly) and from (the date it counts from, 2026-12-28; months count from " +
	"January without it); until: a time or a date, times: a number of fires, to end it), update (id, and what changes: title, prompt, a new schedule, until, times), run (id: fire now, the " +
	"schedule stays), pause, resume, cancel (id), list (this chat's timers; all: true every chat's; id: one timer with its " +
	"whole prompt and recent fires), quiet (only in a run a timer's fire started: this answer does not notify the user; " +
	"call it when there is nothing worth telling them, then answer briefly). Times are in the server's time zone. Any " +
	"chat can list and manage any timer by its ID.";

type TimerArgs = ScheduleArgs & {
	action: "set" | "update" | "run" | "pause" | "resume" | "cancel" | "list" | "quiet";
	id?: number;
	title?: string;
	prompt?: string;
	until?: string;
	times?: number;
	all?: boolean;
};

/** A timer as the model and the apps read it. */
export type TimerOut = {
	id: number;
	conversationId: ConversationId;
	title: string;
	schedule: string;
	rule: Rule;
	state: TimerState;
	nextAt?: number;
	until?: number;
	times?: number;
	fires: number;
	skipped: number;
	createdAt: number;
	lastAt?: number;
	endedAt?: number;
};

export function timerOut(timer: TimerRecord): TimerOut {
	const last = timer.recent.findLast((fire) => fire.n !== undefined);
	return {
		id: timer.id,
		conversationId: timer.conversationId,
		title: timer.title,
		schedule: describeRule(timer.rule),
		rule: timer.rule,
		state: timer.state,
		...(timer.nextAt === undefined ? {} : { nextAt: timer.nextAt }),
		...(timer.until === undefined ? {} : { until: timer.until }),
		...(timer.times === undefined ? {} : { times: timer.times }),
		fires: timer.fires,
		skipped: timer.skipped,
		createdAt: timer.createdAt,
		...(last === undefined ? {} : { lastAt: last.at }),
		...(timer.endedAt === undefined ? {} : { endedAt: timer.endedAt }),
	};
}

function chatLink(serverId: string, id: ConversationId, entry?: EntryId): string {
	return `tau://${serverId.slice(0, 8).toLowerCase()}/${id}${entry === undefined ? "" : `/${entry}`}`;
}

/** One line about a timer: `Timer 3 "Morning brief": Weekdays at 09:00, next Tue 2026-12-22 09:00 GMT+8 (in 14h)`. */
function timerLine(timer: TimerRecord, now: number, zone: string, where?: string): string {
	const when =
		timer.state === "paused"
			? "paused"
			: timer.state === "ended"
				? "ended"
				: timer.state === "cancelled"
					? "cancelled"
					: timer.nextAt === undefined
						? "no next fire"
						: `next ${formatTime(timer.nextAt, zone)} (in ${formatDuration(Math.max(0, timer.nextAt - now))})`;
	const ends = [timer.until === undefined ? undefined : `until ${formatTime(timer.until, zone)}`, timer.times === undefined ? undefined : `${timer.times} fires in all`].filter((each) => each !== undefined);
	const fired = timer.fires === 0 ? "" : `; fired ${timer.fires} time${timer.fires === 1 ? "" : "s"}`;
	return `Timer ${timer.id} "${timer.title}": ${describeRule(timer.rule)}${ends.length === 0 ? "" : ` (${ends.join(", ")})`}, ${when}${fired}${where === undefined ? "" : `. ${where}`}`;
}

function oneLine(text: string, max = 100): string {
	const line = text.replace(/\s+/g, " ").trim();
	return line.length <= max ? line : `${line.slice(0, max - 1)}…`;
}

/** What a call's card shows (`details`). */
export type TimerCallDetails = { action: TimerArgs["action"]; timer?: TimerOut; timers?: TimerOut[]; all?: true };

function timerTool(host: TimersHost, task: ReturnType<typeof timerTask>) {
	return defineTool({
		name: "timer",
		description: DESCRIPTION,
		parameters: obj(
			{
				action: union([lit("set"), lit("update"), lit("run"), lit("pause"), lit("resume"), lit("cancel"), lit("list"), lit("quiet")]),
				id: opt(int({ description: "The timer, for update, run, pause, resume, cancel, and list of one" })),
				title: opt(str({ description: "A few words the user sees" })),
				prompt: opt(str({ description: "What to do when it fires, standing on its own" })),
				at: opt(str({ description: "Once: \"2026-12-22 09:00\", or \"09:00\" for the next one" })),
				after: opt(str({ description: "Once, this long from now: \"20m\", \"2h\"" })),
				every: opt(str({ description: "On a grid: \"2h\", 5m at least" })),
				daily: opt(str({ description: "Every day at this time: \"09:00\"" })),
				days: opt(arr(str(), { description: "With daily: [\"mon\", \"wed\"], [\"weekdays\"] or [\"weekends\"]" })),
				monthly: opt(int({ description: "This day of each month, 1 to 31; -1 the last" })),
				yearly: opt(str({ description: "This date of each year: \"03-15\"" })),
				repeat: opt(union([lit("daily"), lit("weekly"), lit("monthly"), lit("yearly")], { description: "The general form: with time, interval, days, day, month, from" })),
				time: opt(str({ description: "With monthly, yearly, repeat: \"09:00\"" })),
				interval: opt(int({ minimum: 1, description: "Every so many days, weeks, months or years: 2 for every other week" })),
				day: opt(int({ description: "repeat monthly or yearly: the day of the month, 1 to 31; -1 the last" })),
				month: opt(int({ minimum: 1, maximum: 12, description: "repeat yearly: the month, 1 to 12" })),
				from: opt(str({ description: "The date it counts from: \"2026-12-28\", \"2027-02\"" })),
				until: opt(str({ description: "No fires after this time or date" })),
				times: opt(int({ minimum: 1, description: "Ends after this many fires" })),
				all: opt(bool({ description: "list: every chat's timers" })),
			},
			{ open: true },
		),
		// A set cut off by a crash is not run again: the timer may be set already.
		replay: "unsafe",
		execute: async (args, api, callContext: Context) => {
			const reply = (text: string, details?: TimerCallDetails, isError = false) => ({ output: [{ type: "text" as const, text }], ...(details === undefined ? {} : { details }), ...(isError ? { isError: true } : {}) });
			const fail = (text: string) => reply(text, undefined, true);
			const given = args as TimerArgs;
			const self = api.conversationId;
			const zone = host.timeZone();
			try {
				switch (given.action) {
					case "set": {
						const title = given.title?.trim() ?? "";
						const prompt = given.prompt?.trim() ?? "";
						if (title === "") return fail("set needs a title: a few words the user sees.");
						if (prompt === "") return fail("set needs a prompt: what to do when it fires.");
						if (title.length > MAX_TITLE) return fail(`A title is at most ${MAX_TITLE} characters.`);
						if (prompt.length > MAX_PROMPT) return fail(`A prompt is at most ${MAX_PROMPT} characters.`);
						const now = api.now();
						const rule = parseRule(given, now, zone);
						const ends = parseEnd(given, now, zone);
						if (nextWithin(rule, ends, 0, now, zone) === undefined) return fail("That schedule never fires before its end.");
						const timer = await api.commit(async (tx) => {
							const doc = await tx.doc(TimersDoc);
							const id = doc.nextId;
							const taskId = await tx.createTask(task, { id }, { ownership: { kind: "conversation" }, background: true });
							const nextAt = nextWithin(rule, ends, 0, now, zone);
							const record: TimerRecord = { id, conversationId: self, title, prompt, rule, ...ends, createdAt: now, by: { conversationId: self, callId: api.callId }, taskId, rev: 0, state: "active", ...(nextAt === undefined ? {} : { nextAt }), fires: 0, skipped: 0, recent: [] };
							doc.nextId = id + 1;
							doc.timers[String(id)] = record;
							await settle(tx, doc, self, now);
							return copy(record);
						}, callContext);
						return reply(`Set. ${timerLine(timer, now, zone)}.`, { action: "set", timer: timerOut(timer) });
					}
					case "update": {
						const id = need(given.id, "update needs the timer's id");
						const now = api.now();
						const rule = namesSchedule(given) ? parseRule(given, now, zone) : undefined;
						const ends = given.until !== undefined || given.times !== undefined ? parseEnd(given, now, zone) : undefined;
						const title = given.title?.trim();
						const prompt = given.prompt?.trim();
						if (title !== undefined && (title === "" || title.length > MAX_TITLE)) return fail(`A title is 1 to ${MAX_TITLE} characters.`);
						if (prompt !== undefined && (prompt === "" || prompt.length > MAX_PROMPT)) return fail(`A prompt is 1 to ${MAX_PROMPT} characters.`);
						if (rule === undefined && ends === undefined && title === undefined && prompt === undefined) return fail("update needs what changes: title, prompt, a schedule, until or times.");
						const timer = await api.commit(
							(tx) =>
								change(tx, id, (each) => {
									if (title !== undefined) each.title = title;
									if (prompt !== undefined) each.prompt = prompt;
									if (rule !== undefined) each.rule = rule;
									if (ends?.until !== undefined) each.until = ends.until;
									if (ends?.times !== undefined) each.times = ends.times;
									each.nextAt = nextWithin(each.rule, endOf(each), each.fires, now, zone);
								}, now),
							callContext,
						);
						const ended = timer.nextAt === undefined && timer.state === "active" ? " It has no fire left, so it ends." : "";
						return reply(`Updated. ${timerLine(timer, now, zone)}.${ended}`, { action: "update", timer: timerOut(timer) });
					}
					case "run":
					case "pause":
					case "resume":
					case "cancel": {
						const id = need(given.id, `${given.action} needs the timer's id`);
						const now = api.now();
						const timer = await api.commit((tx) => act(tx, id, given.action as Action, now, zone), callContext);
						const said = { run: "Fires now", pause: "Paused", resume: "Resumed", cancel: "Cancelled" }[given.action as Action];
						return reply(`${said}. ${timerLine(timer, now, zone)}.`, { action: given.action, timer: timerOut(timer) });
					}
					case "list": {
						const now = api.now();
						const doc = (await api.snapshot(TimersDoc, callContext)) ?? { nextId: 1, timers: {} };
						const serverId = (await api.snapshot(ServerDoc, callContext))?.id ?? "";
						if (given.id !== undefined) {
							const timer = doc.timers[String(given.id)];
							if (timer === undefined) return fail(`No timer ${given.id}.`);
							const where = timer.conversationId === self ? "In this chat." : `In ${chatLink(serverId, timer.conversationId)} (${(await api.snapshot(MetaDoc, timer.conversationId, callContext))?.title ?? "a chat"}).`;
							const fires = timer.recent.map((fire) => {
								const when = formatTime(fire.at, zone);
								if (fire.dropped) return `- ${when}: dropped, the last fire still waited`;
								return `- ${when}: fire ${fire.n}${fire.quiet ? ", quiet" : ""}${fire.missed ? `, after ${fire.missed} missed` : ""}`;
							});
							return reply([`${timerLine(timer, now, zone, where)}.`, `Prompt:\n${timer.prompt}`, fires.length === 0 ? "No fires yet." : `Recent fires:\n${fires.join("\n")}`].join("\n\n"), { action: "list", timer: timerOut(timer) });
						}
						const all = given.all === true;
						const timers = sorted(Object.values(doc.timers).filter((timer) => (all || timer.conversationId === self) && isLive(timer)));
						if (timers.length === 0) return reply(all ? "No timers." : "No timers in this chat. list with all: true shows every chat's.", { action: "list", timers: [], ...(all ? { all: true as const } : {}) });
						const lines = await Promise.all(
							timers.map(async (timer) => {
								const where = !all ? undefined : timer.conversationId === self ? "In this chat" : `In ${chatLink(serverId, timer.conversationId)} (${(await api.snapshot(MetaDoc, timer.conversationId, callContext))?.title ?? "a chat"})`;
								return `- ${timerLine(timer, now, zone, where)}. Prompt: ${oneLine(timer.prompt)}`;
							}),
						);
						return reply(lines.join("\n"), { action: "list", timers: timers.map(timerOut), ...(all ? { all: true as const } : {}) });
					}
					case "quiet": {
						const run = (await api.snapshot(LiveDoc, self, callContext))?.run;
						const told = await api.commit(async (tx) => {
							if (run === undefined || run.inputs.length === 0) return "no-run" as const;
							const doc = await tx.doc(TimersDoc);
							const fires = Object.values(doc.timers).flatMap((timer) => timer.recent.filter((fire) => fire.submission !== undefined && run.inputs.includes(fire.submission)));
							// Every input of the run a fire: the user's own message wants an answer that tells them.
							if (fires.length !== run.inputs.length) return fires.length === 0 ? ("not-fire" as const) : ("joined" as const);
							for (const fire of fires) fire.quiet = true;
							// By the run's inputs, which its answer settles: a run's model calls are tasks of their own.
							const meta = await tx.doc(MetaDoc, self);
							const inputs = (meta.quietInputs ?? []).filter((each) => !run.inputs.includes(each as SubmissionId));
							inputs.push(...run.inputs.map(Number));
							meta.quietInputs = inputs.slice(-QUIET_INPUTS);
							return "quiet" as const;
						}, callContext);
						if (told === "quiet") return reply("Quiet: this answer will not notify the user. Answer briefly.", { action: "quiet" });
						if (told === "joined") return fail("Not quiet: the user's message is in this run too, and the answer is theirs. Answer as usual.");
						return fail("quiet is only for a run a timer's fire started.");
					}
				}
			} catch (error) {
				if (error instanceof ScheduleError || error instanceof TimerError) return fail(error.message);
				throw error;
			}
		},
	});
}

function need<T>(value: T | undefined, message: string): T {
	if (value === undefined) throw new TimerError(message);
	return value;
}

function parseEnd(args: TimerArgs, now: number, zone: string): End {
	const until = args.until === undefined ? undefined : parseMoment(args.until, now, zone, true);
	if (until !== undefined && until <= now) throw new ScheduleError(`until ${args.until} has passed`);
	if (args.times !== undefined && (!Number.isInteger(args.times) || args.times < 1)) throw new ScheduleError("times is a whole number, 1 or more");
	return { ...(until === undefined ? {} : { until }), ...(args.times === undefined ? {} : { times: args.times }) };
}

/** Active first by their next fire, then paused, then ended newest first. */
function sorted(timers: TimerRecord[]): TimerRecord[] {
	const rank = (timer: TimerRecord) => (timer.state === "active" ? 0 : timer.state === "paused" ? 1 : 2);
	return [...timers].sort((a, b) => rank(a) - rank(b) || (rank(a) === 0 ? (a.nextAt ?? Infinity) - (b.nextAt ?? Infinity) : rank(a) === 1 ? a.id - b.id : (b.endedAt ?? 0) - (a.endedAt ?? 0)));
}

type Action = "run" | "pause" | "resume" | "cancel";

/** Run Now, Pause, Resume, Cancel: the model's and the user's alike. */
async function act(tx: Tx, id: number, action: Action, now: number, zone: string): Promise<TimerRecord> {
	if (action === "run") {
		const doc = await tx.doc(TimersDoc);
		const timer = doc.timers[String(id)];
		const previous = timer?.recent.findLast((fire) => fire.submission !== undefined)?.submission;
		if (previous !== undefined && isOpen(await tx.submission(previous))) throw new TimerError(`Timer ${id}'s last fire is still waiting for its answer`);
	}
	return change(
		tx,
		id,
		(timer) => {
			if (action === "run") timer.runNow = true;
			else if (action === "pause") {
				if (timer.state === "paused") throw new TimerError(`Timer ${id} is paused already`);
				timer.state = "paused";
				delete timer.nextAt;
			} else if (action === "resume") {
				if (timer.state !== "paused") throw new TimerError(`Timer ${id} is not paused`);
				timer.state = "active";
				timer.nextAt = nextWithin(timer.rule, endOf(timer), timer.fires, now, zone);
			} else end(timer, "cancelled", now);
		},
		now,
	);
}

// MARK: - The section

/** The chat's timers in its prompt, so the model knows what it set: by ID, title and schedule, nothing that moves. */
function timersSection() {
	return section("timers", async (input, context) => {
		const doc = await input.read.snapshot(TimersDoc, context);
		const timers = sorted(Object.values(doc?.timers ?? {}).filter((timer) => timer.conversationId === input.conversationId && isLive(timer))).sort((a, b) => a.id - b.id);
		if (timers.length === 0) return undefined;
		const lines = timers.map((timer) => `- ${timer.id} "${timer.title}": ${describeRule(timer.rule)}${timer.state === "paused" ? ", paused" : ""}`);
		return `This chat's timers (the timer tool lists them with their next fires):\n${lines.join("\n")}`;
	});
}

// MARK: - The extension and the service

export const TIMERS_EXTENSION = "timers";

/** Stands for the timers extension by its name in an agent change: subagents go without it. */
export const TimersSelection: Extension = defineExtension({ name: TIMERS_EXTENSION });

/**
 * The timers of a server: the extension every top-level chat selects, and what the protocol's `timers.*` and
 * `timer.*` methods do (docs/timers.md, Settings > Timers).
 */
export class Timers {
	readonly extension: Extension;
	readonly #host: TimersHost;
	readonly #harness: () => Harness;

	constructor(host: TimersHost, harness: () => Harness) {
		this.#host = host;
		this.#harness = harness;
		const task = timerTask(host);
		this.extension = defineExtension({ name: TIMERS_EXTENSION, tasks: [task], tools: [timerTool(host, task)], sections: [timersSection()] });
	}

	/** Every timer, or one chat's: live ones, then those ended in the last 30 days. */
	async list(conversationId: ConversationId | undefined, context: Context = BACKGROUND_CONTEXT): Promise<TimerOut[]> {
		const doc = await this.#harness().snapshot(TimersDoc, context);
		return sorted(Object.values(doc?.timers ?? {}).filter((timer) => conversationId === undefined || timer.conversationId === conversationId)).map(timerOut);
	}

	/** One timer with its prompt and its recent fires, newest first, each with where it is and how it went. */
	async get(id: number, context: Context = BACKGROUND_CONTEXT) {
		const harness = this.#harness();
		const timer = (await harness.snapshot(TimersDoc, context))?.timers[String(id)];
		if (timer === undefined) return undefined;
		const fires = await Promise.all(
			[...timer.recent].reverse().map(async (fire) => {
				const record = fire.submission === undefined ? undefined : await this.#host.storage().submission(fire.submission, context);
				const status = record === undefined ? undefined : record.status === "queued" ? "waiting" : record.status === "placed" ? "running" : record.status === "done" ? "answered" : "unanswered";
				const entry = record !== undefined && "entry" in record ? (record.entry as EntryId | undefined) : undefined;
				return { ...(fire.n === undefined ? {} : { n: fire.n }), at: fire.at, due: fire.due, ...(fire.dropped ? { dropped: true as const } : {}), ...(fire.missed === undefined ? {} : { missed: fire.missed }), ...(fire.quiet ? { quiet: true as const } : {}), ...(status === undefined ? {} : { status }), ...(entry === undefined ? {} : { entryId: entry }) };
			}),
		);
		return { ...timerOut(timer), prompt: timer.prompt, recent: fires };
	}

	/** Run Now, Pause, Resume or Cancel, as the user. */
	async act(id: number, action: Action, context: Context = BACKGROUND_CONTEXT): Promise<TimerOut> {
		const harness = this.#harness();
		const now = this.#host.now();
		return timerOut(await harness.commit((tx) => act(tx, id, action, now, this.#host.timeZone()), context));
	}

	/** The server's time zone changed: every live timer works out its next fire again. */
	async zoneChanged(context: Context = BACKGROUND_CONTEXT): Promise<void> {
		const harness = this.#harness();
		const doc = await harness.snapshot(TimersDoc, context);
		for (const timer of Object.values(doc?.timers ?? {})) {
			if (timer.state !== "active") continue;
			await harness.commit((tx) => change(tx, timer.id, () => {}, this.#host.now()).catch(() => undefined), context);
		}
	}
}
