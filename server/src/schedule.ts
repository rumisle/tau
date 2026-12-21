// A timer's schedule (docs/timers.md): when it fires, as a rule the model writes and the server keeps. A repeating
// rule is a subset of iCalendar's RRULE (RFC 5545): a frequency (daily, weekly, monthly, yearly), an interval, the
// days of the week, the day of the month, the month, and the date it counts from (DTSTART), at a wall-clock time. It is
// expanded from that date, as RFC 5545 has it: a monthly rule on the 31st skips months without one, a yearly one on
// Feb 29 skips the years without it. Wall-clock rules are read in the server's time zone each time the next fire is
// worked out, so a change of zone moves them; `once` and `every` are instants and do not move. Pure functions: the
// timer task and the tests call them with a time and a zone.
import { formatDuration, formatTime } from "./time.ts";

export const WEEKDAYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"] as const;
export type Weekday = (typeof WEEKDAYS)[number];

export type Frequency = "daily" | "weekly" | "monthly" | "yearly";

export type Rule =
	| { kind: "once"; at: number }
	/** On a grid of instants from `from`: `from + n * everyMs`, never from when the last run ended. */
	| { kind: "every"; everyMs: number; from: number }
	/**
	 * RRULE's subset: every `interval` days, weeks, months or years from `start` (a wall date, "2026-12-28"), at `time`
	 * ("09:00"); weekly on `days` (default `start`'s), monthly on `monthDay` (1 to 31, -1 the last; default `start`'s),
	 * yearly on `month` and `monthDay` (default `start`'s). Weeks start on Monday, as RRULE's default WKST.
	 */
	| { kind: "recur"; freq: Frequency; interval: number; time: string; start: string; days?: Weekday[]; monthDay?: number; month?: number }
	/** As the first timers kept it: read as `recur` (`normalRule`). */
	| { kind: "daily"; time: string; days?: Weekday[] }
	| { kind: "monthly"; day: number; time: string };

type RecurRule = Extract<Rule, { kind: "recur" }>;

/** A rule as `recur` where it repeats by the calendar: the first timers' daily and monthly rules, from long ago. */
export function normalRule(rule: Rule): Rule {
	if (rule.kind === "daily") return rule.days === undefined ? { kind: "recur", freq: "daily", interval: 1, time: rule.time, start: "1970-01-01" } : { kind: "recur", freq: "weekly", interval: 1, time: rule.time, start: "1970-01-05", days: rule.days };
	if (rule.kind === "monthly") return { kind: "recur", freq: "monthly", interval: 1, time: rule.time, start: "1970-01-01", monthDay: rule.day };
	return rule;
}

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

type Day = { year: number; month: number; day: number };

function dayOf(text: string): Day {
	const [year, month, day] = text.split("-").map(Number);
	return { year: year!, month: month!, day: day! };
}

function dayText(day: Day): string {
	return `${day.year}-${String(day.month).padStart(2, "0")}-${String(day.day).padStart(2, "0")}`;
}

/** Days since 1970-01-01 of a wall date: for counting days and weeks between dates. */
function dayNumber(day: Day): number {
	return Math.floor(Date.UTC(day.year, day.month - 1, day.day) / 86_400_000);
}

function fromDayNumber(number: number): Day {
	const date = new Date(number * 86_400_000);
	return { year: date.getUTCFullYear(), month: date.getUTCMonth() + 1, day: date.getUTCDate() };
}

/** 0 for Sunday, as `WEEKDAYS`. */
function weekdayOf(day: Day): number {
	return new Date(Date.UTC(day.year, day.month - 1, day.day)).getUTCDay();
}

/** The first fire of `rule` after `after` (strictly), or undefined when it has none. */
export function nextFire(rule: Rule, after: number, zone: string): number | undefined {
	const normal = normalRule(rule);
	switch (normal.kind) {
		case "once":
			return normal.at > after ? normal.at : undefined;
		case "every": {
			if (after < normal.from) return normal.from;
			return normal.from + (Math.floor((after - normal.from) / normal.everyMs) + 1) * normal.everyMs;
		}
		case "recur":
			return nextRecur(normal, after, zone);
		default:
			return undefined;
	}
}

/** RRULE's expansion from `start`, the first instant after `after`. */
function nextRecur(rule: RecurRule, after: number, zone: string): number | undefined {
	const { hour, minute } = clock(rule.time);
	const start = dayOf(rule.start);
	const startNumber = dayNumber(start);
	const at = (day: Day) => instantOf(day.year, day.month, day.day, hour, minute, zone);
	const today = wallAt(after, zone);
	// A day before today's, in case a DST gap moved today's fire before `after`'s wall time.
	const from = Math.max(startNumber, dayNumber(today) - 1);
	const interval = Math.max(1, rule.interval);
	switch (rule.freq) {
		case "daily": {
			// The first day of the cycle at or after `from`, then on.
			let number = startNumber + Math.ceil((from - startNumber) / interval) * interval;
			for (let step = 0; step < 4; step++, number += interval) {
				const instant = at(fromDayNumber(number));
				if (instant > after) return instant;
			}
			return undefined;
		}
		case "weekly": {
			const days = (rule.days ?? [WEEKDAYS[weekdayOf(start)]!]).map((day) => WEEKDAYS.indexOf(day));
			// Monday of `start`'s week: week 0.
			const weekZero = startNumber - ((weekdayOf(start) + 6) % 7);
			let week = Math.floor((from - weekZero) / 7);
			week -= week % interval;
			for (let step = 0; step < 4; step++, week += interval) {
				const monday = weekZero + week * 7;
				const fires = days
					.map((weekday) => monday + ((weekday + 6) % 7))
					.filter((number) => number >= startNumber)
					.sort((a, b) => a - b)
					.map((number) => at(fromDayNumber(number)))
					.filter((instant) => instant > after);
				if (fires.length > 0) return fires[0];
			}
			return undefined;
		}
		case "monthly": {
			const monthDay = rule.monthDay ?? start.day;
			const startIndex = start.year * 12 + start.month - 1;
			const fromDay = fromDayNumber(from);
			let index = startIndex + Math.max(0, Math.floor((fromDay.year * 12 + fromDay.month - 1 - startIndex) / interval)) * interval;
			// A day that some months lack: as many cycles as months it can miss in a row, and more.
			for (let step = 0; step < 48; step++, index += interval) {
				const year = Math.floor(index / 12);
				const month = (index % 12) + 1;
				const last = daysIn(year, month);
				const day = monthDay === -1 ? last : monthDay;
				if (day > last) continue;
				const date = { year, month, day };
				if (dayNumber(date) < startNumber) continue;
				const instant = at(date);
				if (instant > after) return instant;
			}
			return undefined;
		}
		case "yearly": {
			const month = rule.month ?? start.month;
			const monthDay = rule.monthDay ?? start.day;
			let year = start.year + Math.max(0, Math.floor((fromDayNumber(from).year - start.year) / interval)) * interval;
			// Feb 29: one year in four, or fewer with an interval.
			for (let step = 0; step < 40; step++, year += interval) {
				const last = daysIn(year, month);
				const day = monthDay === -1 ? last : monthDay;
				if (day > last) continue;
				const date = { year, month, day };
				if (dayNumber(date) < startNumber) continue;
				const instant = at(date);
				if (instant > after) return instant;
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
export type ScheduleArgs = {
	at?: string;
	after?: string;
	every?: string;
	daily?: string;
	monthly?: number;
	yearly?: string;
	repeat?: string;
	days?: unknown;
	time?: string;
	interval?: number;
	day?: number;
	month?: number;
	from?: string;
};

const WHEN = ["at", "after", "every", "daily", "monthly", "yearly", "repeat"] as const;
const FREQUENCIES: readonly Frequency[] = ["daily", "weekly", "monthly", "yearly"];
const MONTH_NAMES = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** Whether a call names a schedule at all. */
export function namesSchedule(args: ScheduleArgs): boolean {
	return WHEN.some((key) => args[key] !== undefined);
}

/** A day of the month as the model gives it: 1 to 31, or -1 for the last. */
function monthDayOf(value: unknown, name: string): number {
	const day = Number(value);
	if (!Number.isInteger(day) || day === 0 || day < -1 || day > 31) throw new ScheduleError(`${name} is a day of the month, 1 to 31, or -1 for the last`);
	return day;
}

/** `from`: the date a rule counts from, "2026-12-28", "2027-02" (its 1st), and a time when one is written. */
function parseFrom(text: string): { start: Day; time?: string } {
	const match = /^(\d{4})-(\d{2})(?:-(\d{2}))?(?:[ T](\d{1,2}:\d{2}))?$/.exec(text.trim());
	if (match === null) throw new ScheduleError(`from ${text} is not a date: write it as 2026-12-28, 2027-02, or 2026-12-28 09:00`);
	const year = Number(match[1]);
	const month = Number(match[2]);
	const day = match[3] === undefined ? 1 : Number(match[3]);
	if (month < 1 || month > 12 || day < 1 || day > daysIn(year, month)) throw new ScheduleError(`from ${text} is not a date`);
	return { start: { year, month, day }, ...(match[4] === undefined ? {} : { time: normalTime(match[4]) }) };
}

/**
 * The rule a call names: exactly one of at, after, every, daily, monthly, yearly and repeat. daily, monthly and yearly
 * are repeat's shortest forms: daily with days is weekly.
 */
export function parseRule(args: ScheduleArgs, now: number, zone: string): Rule {
	const named = WHEN.filter((key) => args[key] !== undefined);
	if (named.length === 0) throw new ScheduleError("Name when: at, after, every, daily, monthly, yearly or repeat");
	if (named.length > 1) throw new ScheduleError(`Name one of at, after, every, daily, monthly, yearly and repeat, not ${named.join(" and ")}`);
	const kind = named[0]!;
	const once = kind === "at" || kind === "after";
	for (const key of ["days", "time", "interval", "day", "month"] as const) {
		if (args[key] !== undefined && (once || kind === "every")) throw new ScheduleError(`${key} goes with daily, monthly, yearly or repeat, not ${kind}`);
	}
	if (args.from !== undefined && once) throw new ScheduleError(`from goes with a repeating schedule, not ${kind}`);
	if (args.at !== undefined) {
		const at = parseMoment(args.at, now, zone);
		if (at <= now) throw new ScheduleError(`${args.at} has passed: it is ${formatTime(now, zone)} now`);
		return { kind: "once", at };
	}
	if (args.after !== undefined) return { kind: "once", at: now + parseDuration(args.after) };
	if (args.every !== undefined) {
		const everyMs = parseDuration(args.every);
		if (everyMs < MIN_EVERY_MS) throw new ScheduleError(`every is at least 5m; ${args.every} is shorter`);
		// From a moment written, or one interval from now.
		return { kind: "every", everyMs, from: args.from === undefined ? now + everyMs : parseMoment(args.from, now, zone) };
	}

	// A repeating rule: its frequency, and what the shortest forms say.
	let freq: Frequency;
	let time = args.time;
	let monthDay = args.day === undefined ? undefined : monthDayOf(args.day, "day");
	let month = args.month;
	if (kind === "daily") {
		if (args.time !== undefined) throw new ScheduleError('daily takes its time itself: daily: "09:00"');
		time = args.daily;
		freq = args.days === undefined ? "daily" : "weekly";
	} else if (kind === "monthly") {
		freq = "monthly";
		monthDay = monthDayOf(args.monthly, "monthly");
	} else if (kind === "yearly") {
		freq = "yearly";
		const match = /^(\d{1,2})-(\d{1,2})$/.exec(args.yearly!.trim());
		if (match === null) throw new ScheduleError(`yearly ${args.yearly} is not a date of the year: write it as 03-15`);
		month = Number(match[1]);
		monthDay = monthDayOf(Number(match[2]), "yearly's day");
	} else {
		const given = args.repeat!.trim().toLowerCase();
		if (!FREQUENCIES.includes(given as Frequency)) throw new ScheduleError(`repeat is daily, weekly, monthly or yearly, not ${args.repeat}`);
		freq = given as Frequency;
	}
	if (args.days !== undefined && freq !== "weekly") throw new ScheduleError("days goes with a weekly schedule: daily with days, or repeat: \"weekly\"");
	if (monthDay !== undefined && (freq === "daily" || freq === "weekly")) throw new ScheduleError("day goes with a monthly or yearly schedule");
	if (month !== undefined && freq !== "yearly") throw new ScheduleError("month goes with a yearly schedule");
	if (month !== undefined && (!Number.isInteger(month) || month < 1 || month > 12)) throw new ScheduleError("month is 1 to 12");
	if (month !== undefined && monthDay !== undefined && monthDay > daysIn(2028, month)) throw new ScheduleError(`${MONTH_NAMES[month - 1]} has no ${monthDay}th`);
	const interval = args.interval ?? 1;
	if (!Number.isInteger(interval) || interval < 1 || interval > 1000) throw new ScheduleError("interval is a whole number, 1 or more: 2 for every other week");

	// The date it counts from: `from`, else today for days and weeks (tomorrow when today's time has passed and it
	// skips days), January of this year for months and years, so that every 3 months is the calendar's quarters.
	const from = args.from === undefined ? undefined : parseFrom(args.from);
	time ??= from?.time;
	if (time === undefined) throw new ScheduleError(`${kind} needs a time: time: "09:00"`);
	time = normalTime(time);
	const today = wallAt(now, zone);
	let start: Day;
	if (from !== undefined) start = from.start;
	else if (freq === "daily" || freq === "weekly") {
		const { hour, minute } = clock(time);
		const passed = instantOf(today.year, today.month, today.day, hour, minute, zone) <= now;
		start = freq === "daily" && interval > 1 && passed ? addDays(today.year, today.month, today.day, 1) : { year: today.year, month: today.month, day: today.day };
	} else start = { year: today.year, month: freq === "monthly" && interval === 1 ? today.month : 1, day: 1 };
	if (from === undefined && (freq === "monthly" || freq === "yearly") && monthDay === undefined) throw new ScheduleError(`a ${freq} schedule needs a day: day: 15, or -1 for the last`);
	if (freq === "yearly" && month === undefined && from === undefined) throw new ScheduleError("a yearly schedule needs a month: month: 3, or yearly: \"03-15\"");
	const days = freq === "weekly" ? parseDays(args.days) : undefined;
	return {
		kind: "recur",
		freq,
		interval,
		time,
		start: dayText(start),
		...(days === undefined ? {} : { days }),
		...(monthDay === undefined ? {} : { monthDay }),
		...(month === undefined ? {} : { month }),
	};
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

/** Days of the week in words: "Weekdays", "Weekends", "Mon", "Mon, Wed, Fri". */
function daysText(days: readonly Weekday[]): string {
	const set = WEEKDAYS.filter((day) => days.includes(day)).join(",");
	if (set === "mon,tue,wed,thu,fri") return "Weekdays";
	if (set === "sun,sat") return "Weekends";
	return WEEKDAYS.filter((day) => days.includes(day)).map((day) => DAY_NAMES[day]).join(", ");
}

/**
 * The rule in words, for the model and the apps: "Weekdays at 09:00", "Every 2 weeks on Mon at 09:00",
 * "Every 3 months on the 1st at 09:00 (Jan, Apr, Jul, Oct)", "Every year on Mar 15 at 09:00", "Every 2h", "Once".
 */
export function describeRule(rule: Rule): string {
	const normal = normalRule(rule);
	if (normal.kind === "once") return "Once";
	if (normal.kind === "every") return `Every ${interval(normal.everyMs)}`;
	if (normal.kind !== "recur") return "";
	const start = dayOf(normal.start);
	const n = normal.interval;
	const at = `at ${normal.time}`;
	switch (normal.freq) {
		case "daily":
			return n === 1 ? `Every day ${at}` : `Every ${n} days ${at}`;
		case "weekly": {
			const days = normal.days ?? [WEEKDAYS[weekdayOf(start)]!];
			const text = daysText(days);
			if (n === 1) return days.length === 1 ? `Every ${text} ${at}` : `${text} ${at}`;
			return `Every ${n} weeks on ${text} ${at}`;
		}
		case "monthly": {
			const on = `on the ${ordinal(normal.monthDay ?? start.day)}`;
			if (n === 1) return `Monthly ${on} ${at}`;
			// Which months, when they come round each year; else the first.
			const months = 12 % n === 0 ? ` (${Array.from({ length: 12 / n }, (_, index) => MONTH_NAMES[(start.month - 1 + index * n) % 12]).sort((a, b) => MONTH_NAMES.indexOf(a!) - MONTH_NAMES.indexOf(b!)).join(", ")})` : `, from ${MONTH_NAMES[start.month - 1]} ${start.year}`;
			return `Every ${n} months ${on} ${at}${months}`;
		}
		case "yearly": {
			const month = normal.month ?? start.month;
			const day = normal.monthDay ?? start.day;
			const on = day === -1 ? `on the last day of ${MONTH_NAMES[month - 1]}` : `on ${MONTH_NAMES[month - 1]} ${day}`;
			return n === 1 ? `Every year ${on} ${at}` : `Every ${n} years ${on} ${at}, from ${start.year}`;
		}
	}
}
