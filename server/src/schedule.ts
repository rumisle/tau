// A timer's schedule (docs/timers.md): when it fires, as a rule the model writes and the server keeps. The rules are
// few on purpose: once, every so long on a grid, every day or some weekdays at a wall-clock time, a day of each month.
// Wall-clock rules are read in the server's time zone each time the next fire is worked out, so a change of zone moves
// them; `once` and `every` are instants and do not move. Pure functions: the timer task and the tests call them with a
// time and a zone.
import { formatDuration, formatTime } from "./time.ts";

export const WEEKDAYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"] as const;
export type Weekday = (typeof WEEKDAYS)[number];

export type Rule =
	| { kind: "once"; at: number }
	/** On a grid from `from`: `from + n * everyMs`, never from when the last run ended. */
	| { kind: "every"; everyMs: number; from: number }
	/** At `time` ("09:00") every day, or on `days` only. */
	| { kind: "daily"; time: string; days?: Weekday[] }
	/** At `time` on `day` of each month; -1 is the last day; a month without the day is skipped. */
	| { kind: "monthly"; day: number; time: string };

/** Where a timer ends: after a time, or after so many fires. */
export type End = { until?: number; times?: number };

/** The shortest interval of `every`. */
export const MIN_EVERY_MS = 5 * 60_000;

export class ScheduleError extends Error {}

// MARK: - Wall clock

type Wall = { year: number; month: number; day: number; hour: number; minute: number; weekday: number };

const formats = new Map<string, Intl.DateTimeFormat>();

/** What `zone`'s clock shows at `time`. */
export function wallAt(time: number, zone: string): Wall {
	let format = formats.get(zone);
	if (format === undefined) {
		format = new Intl.DateTimeFormat("en-US", { timeZone: zone, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", second: "numeric", weekday: "short" });
		formats.set(zone, format);
	}
	const parts = Object.fromEntries(format.formatToParts(time).map((part) => [part.type, part.value]));
	const weekday = WEEKDAYS.indexOf(parts.weekday!.toLowerCase().slice(0, 3) as Weekday);
	return { year: Number(parts.year), month: Number(parts.month), day: Number(parts.day), hour: Number(parts.hour), minute: Number(parts.minute), weekday };
}

/** `zone`'s offset from UTC at `time`, in milliseconds. */
function offsetAt(time: number, zone: string): number {
	const wall = wallAt(time, zone);
	const seconds = Math.floor(time / 1000) % 60;
	return Date.UTC(wall.year, wall.month - 1, wall.day, wall.hour, wall.minute, seconds) - Math.floor(time / 1000) * 1000;
}

/**
 * The instant `zone`'s clock shows this date and time. A time that happens twice (the hour a clock goes back) is the
 * first; one that never happens (the hour it goes forward) moves on by the gap, as a clock that went forward reads.
 */
export function instantOf(year: number, month: number, day: number, hour: number, minute: number, zone: string): number {
	const wall = Date.UTC(year, month - 1, day, hour, minute);
	const before = offsetAt(wall - 86_400_000, zone);
	const after = offsetAt(wall + 86_400_000, zone);
	const fits = (time: number) => {
		const shown = wallAt(time, zone);
		return Date.UTC(shown.year, shown.month - 1, shown.day, shown.hour, shown.minute) === wall;
	};
	const candidates = [wall - before, wall - after].filter(fits);
	if (candidates.length > 0) return Math.min(...candidates);
	// In a gap: read with the offset before it, which shows the time the gap's length later.
	return wall - before;
}

/** The date `days` after the wall date given (it may run past a month's end). */
function addDays(year: number, month: number, day: number, days: number): { year: number; month: number; day: number } {
	const date = new Date(Date.UTC(year, month - 1, day + days));
	return { year: date.getUTCFullYear(), month: date.getUTCMonth() + 1, day: date.getUTCDate() };
}

function daysIn(year: number, month: number): number {
	return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

function clock(time: string): { hour: number; minute: number } {
	const match = /^(\d{1,2}):(\d{2})$/.exec(time.trim());
	if (match === null) throw new ScheduleError(`${time} is not a time of day: write it as 09:00`);
	const hour = Number(match[1]);
	const minute = Number(match[2]);
	if (hour > 23 || minute > 59) throw new ScheduleError(`${time} is not a time of day: write it as 09:00`);
	return { hour, minute };
}

// MARK: - Fires

/** The first fire of `rule` after `after` (strictly), or undefined when it has none. */
export function nextFire(rule: Rule, after: number, zone: string): number | undefined {
	switch (rule.kind) {
		case "once":
			return rule.at > after ? rule.at : undefined;
		case "every": {
			if (after < rule.from) return rule.from;
			return rule.from + (Math.floor((after - rule.from) / rule.everyMs) + 1) * rule.everyMs;
		}
		case "daily": {
			const { hour, minute } = clock(rule.time);
			const today = wallAt(after, zone);
			// Eight days cover any set of weekdays; one more for a time a gap moved before `after`.
			for (let offset = 0; offset <= 8; offset++) {
				const date = addDays(today.year, today.month, today.day, offset);
				const weekday = new Date(Date.UTC(date.year, date.month - 1, date.day)).getUTCDay();
				if (rule.days !== undefined && !rule.days.includes(WEEKDAYS[weekday]!)) continue;
				const at = instantOf(date.year, date.month, date.day, hour, minute, zone);
				if (at > after) return at;
			}
			return undefined;
		}
		case "monthly": {
			const { hour, minute } = clock(rule.time);
			const now = wallAt(after, zone);
			for (let offset = 0; offset <= 48; offset++) {
				const index = now.month - 1 + offset;
				const year = now.year + Math.floor(index / 12);
				const month = (index % 12) + 1;
				const last = daysIn(year, month);
				const day = rule.day === -1 ? last : rule.day;
				if (day > last) continue;
				const at = instantOf(year, month, day, hour, minute, zone);
				if (at > after) return at;
			}
			return undefined;
		}
	}
}

/** The next fire after `after` that is still within `end`, given how many fires there were. */
export function nextWithin(rule: Rule, end: End, fires: number, after: number, zone: string): number | undefined {
	if (end.times !== undefined && fires >= end.times) return undefined;
	const next = nextFire(rule, after, zone);
	if (next === undefined || (end.until !== undefined && next > end.until)) return undefined;
	return next;
}

/** How many fires of `rule` fall after `from` and at or before `to`: those a server that was down missed. */
export function firesBetween(rule: Rule, from: number, to: number, zone: string, cap = 10_000): number {
	if (rule.kind === "every") {
		if (to < rule.from) return 0;
		const first = Math.max(0, Math.floor((from - rule.from) / rule.everyMs) + 1);
		const lastIndex = Math.floor((to - rule.from) / rule.everyMs);
		return Math.min(cap, Math.max(0, lastIndex - first + 1));
	}
	let count = 0;
	let at = from;
	for (;;) {
		const next = nextFire(rule, at, zone);
		if (next === undefined || next > to || count >= cap) return count;
		count++;
		at = next;
	}
}

// MARK: - What the model writes

/** "20m", "2h", "1h30m", "1d", "90s": milliseconds. */
export function parseDuration(text: string): number {
	const given = text.trim().toLowerCase().replace(/\s+/g, "");
	const units: Record<string, number> = { s: 1000, m: 60_000, h: 3_600_000, d: 86_400_000, w: 7 * 86_400_000 };
	let total = 0;
	let rest = given;
	while (rest !== "") {
		const match = /^(\d+(?:\.\d+)?)([smhdw])/.exec(rest);
		if (match === null) throw new ScheduleError(`${text} is not a duration: write it as 20m, 2h, 1h30m or 1d`);
		total += Number(match[1]) * units[match[2]!]!;
		rest = rest.slice(match[0].length);
	}
	if (total <= 0) throw new ScheduleError(`${text} is not a duration: write it as 20m, 2h, 1h30m or 1d`);
	return Math.round(total);
}

/**
 * A moment the model names: "2026-12-22 09:00" (wall clock in `zone`), with an offset ("…+08:00", "…Z") as written,
 * "09:00" for the next time the clock shows it, or "2026-12-22" for the end of that day (`endOfDay`, for `until`).
 */
export function parseMoment(text: string, now: number, zone: string, endOfDay = false): number {
	const given = text.trim();
	const time = /^(\d{1,2}):(\d{2})$/.exec(given);
	if (time !== null) {
		const { hour, minute } = clock(given);
		const today = wallAt(now, zone);
		for (let offset = 0; offset <= 2; offset++) {
			const date = addDays(today.year, today.month, today.day, offset);
			const at = instantOf(date.year, date.month, date.day, hour, minute, zone);
			if (at > now) return at;
		}
	}
	const match = /^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?)?\s*(Z|[+-]\d{2}:?\d{2})?$/i.exec(given);
	if (match === null) throw new ScheduleError(`${text} is not a time: write it as 2026-12-22 09:00, or 09:00 for the next one`);
	const [, y, mo, d, h, mi, s, offset] = match;
	const year = Number(y);
	const month = Number(mo);
	const day = Number(d);
	if (month < 1 || month > 12 || day < 1 || day > daysIn(year, month)) throw new ScheduleError(`${text} is not a date`);
	if (h === undefined) {
		if (!endOfDay) throw new ScheduleError(`${text} has no time of day: write it as ${given} 09:00`);
		const next = addDays(year, month, day, 1);
		return instantOf(next.year, next.month, next.day, 0, 0, zone) - 1;
	}
	const hour = Number(h);
	const minute = Number(mi);
	if (hour > 23 || minute > 59) throw new ScheduleError(`${text} is not a time`);
	if (offset !== undefined) {
		const sign = offset.toUpperCase() === "Z" ? 0 : offset.startsWith("-") ? -1 : 1;
		const digits = offset.replace(/[^\d]/g, "");
		const offsetMs = sign === 0 ? 0 : sign * (Number(digits.slice(0, 2)) * 60 + Number(digits.slice(2, 4))) * 60_000;
		return Date.UTC(year, month - 1, day, hour, minute, Number(s ?? 0)) - offsetMs;
	}
	return instantOf(year, month, day, hour, minute, zone);
}

/** The days the model names: ["mon", "fri"], "weekdays", "weekends", "mon,wed,fri", "monday". */
export function parseDays(given: unknown): Weekday[] | undefined {
	if (given === undefined || given === null) return undefined;
	const words = (Array.isArray(given) ? given.map(String) : String(given).split(/[,\s]+/)).map((word) => word.trim().toLowerCase()).filter((word) => word !== "");
	const days = new Set<Weekday>();
	for (const word of words) {
		if (word === "weekdays") for (const day of ["mon", "tue", "wed", "thu", "fri"] as const) days.add(day);
		else if (word === "weekends") for (const day of ["sat", "sun"] as const) days.add(day);
		else if (word === "everyday" || word === "daily") for (const day of WEEKDAYS) days.add(day);
		else {
			const day = WEEKDAYS.find((each) => word.startsWith(each));
			if (day === undefined) throw new ScheduleError(`${word} is not a day: write mon, tue, wed, thu, fri, sat, sun, weekdays or weekends`);
			days.add(day);
		}
	}
	if (days.size === 0) throw new ScheduleError("days names no day");
	// Every day is no restriction.
	return days.size === 7 ? undefined : WEEKDAYS.filter((day) => days.has(day));
}

/** The schedule fields of a call, as the tool takes them. */
export type ScheduleArgs = { at?: string; after?: string; every?: string; daily?: string; days?: unknown; monthly?: number; time?: string };

/** Whether a call names a schedule at all. */
export function namesSchedule(args: ScheduleArgs): boolean {
	return args.at !== undefined || args.after !== undefined || args.every !== undefined || args.daily !== undefined || args.monthly !== undefined;
}

/** The rule a call names: exactly one of at, after, every, daily, monthly. */
export function parseRule(args: ScheduleArgs, now: number, zone: string): Rule {
	const named = (["at", "after", "every", "daily", "monthly"] as const).filter((key) => args[key] !== undefined);
	if (named.length === 0) throw new ScheduleError("Name when: at, after, every, daily or monthly");
	if (named.length > 1) throw new ScheduleError(`Name one of at, after, every, daily and monthly, not ${named.join(" and ")}`);
	if (args.days !== undefined && args.daily === undefined) throw new ScheduleError("days goes with daily");
	if (args.time !== undefined && args.monthly === undefined) throw new ScheduleError("time goes with monthly; daily takes its time itself (daily: \"09:00\")");
	if (args.at !== undefined) {
		const at = parseMoment(args.at, now, zone);
		if (at <= now) throw new ScheduleError(`${args.at} has passed: it is ${formatTime(now, zone)} now`);
		return { kind: "once", at };
	}
	if (args.after !== undefined) return { kind: "once", at: now + parseDuration(args.after) };
	if (args.every !== undefined) {
		const everyMs = parseDuration(args.every);
		if (everyMs < MIN_EVERY_MS) throw new ScheduleError(`every is at least 5m; ${args.every} is shorter`);
		return { kind: "every", everyMs, from: now + everyMs };
	}
	if (args.daily !== undefined) {
		clock(args.daily);
		const days = parseDays(args.days);
		return { kind: "daily", time: normalTime(args.daily), ...(days === undefined ? {} : { days }) };
	}
	const day = Number(args.monthly);
	if (!Number.isInteger(day) || day === 0 || day < -1 || day > 31) throw new ScheduleError("monthly is a day of the month, 1 to 31, or -1 for the last");
	if (args.time === undefined) throw new ScheduleError("monthly needs a time: monthly: 15, time: \"09:00\"");
	clock(args.time);
	return { kind: "monthly", day, time: normalTime(args.time) };
}

function normalTime(time: string): string {
	const { hour, minute } = clock(time);
	return `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
}

// MARK: - In words

const DAY_NAMES: Record<Weekday, string> = { sun: "Sun", mon: "Mon", tue: "Tue", wed: "Wed", thu: "Thu", fri: "Fri", sat: "Sat" };

function ordinal(day: number): string {
	if (day === -1) return "last day";
	const tens = day % 100;
	const suffix = tens >= 11 && tens <= 13 ? "th" : day % 10 === 1 ? "st" : day % 10 === 2 ? "nd" : day % 10 === 3 ? "rd" : "th";
	return `${day}${suffix}`;
}

/** An interval as a schedule says it: "2h", "1h 30m", "1d", "45m". */
function interval(ms: number): string {
	const minutes = Math.round(ms / 60_000);
	if (minutes % 1440 === 0) return `${minutes / 1440}d`;
	if (minutes >= 60) return minutes % 60 === 0 ? `${minutes / 60}h` : `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
	return minutes >= 1 ? `${minutes}m` : formatDuration(ms);
}

/** The rule in words, for the model and the apps: "Weekdays at 09:00", "Every 2h", "Once". */
export function describeRule(rule: Rule): string {
	switch (rule.kind) {
		case "once":
			return "Once";
		case "every":
			return `Every ${interval(rule.everyMs)}`;
		case "daily": {
			const days = rule.days;
			if (days === undefined) return `Every day at ${rule.time}`;
			const set = days.join(",");
			if (set === "mon,tue,wed,thu,fri") return `Weekdays at ${rule.time}`;
			if (set === "sun,sat") return `Weekends at ${rule.time}`;
			if (days.length === 1) return `Every ${DAY_NAMES[days[0]!]} at ${rule.time}`;
			return `${days.map((day) => DAY_NAMES[day]).join(", ")} at ${rule.time}`;
		}
		case "monthly":
			return `Monthly on the ${ordinal(rule.day)} at ${rule.time}`;
	}
}
