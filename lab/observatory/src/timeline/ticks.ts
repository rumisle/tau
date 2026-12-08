// Ported from Perfetto's ui/src/core_plugins/dev.perfetto.Timeline/gridline_helper.ts
// (https://github.com/google/perfetto), Copyright (C) 2018 The Android Open Source Project, under the Apache License,
// Version 2.0 (http://www.apache.org/licenses/LICENSE-2.0). Changed: milliseconds as numbers in place of nanoseconds as
// bigints, from a tenth of a second up to a week; steps on round times of the local clock; a day's first tick dated; at least three major ticks.

const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

// A step and its ticks: | major, : medium, . minor
const PATTERNS: [number, string][] = [
	[100, "|....:...."],
	[200, "|.:."],
	[500, "|...."],
	[1 * SECOND, "|....:...."],
	[2 * SECOND, "|.:."],
	[5 * SECOND, "|...."],
	[10 * SECOND, "|....:...."],
	[30 * SECOND, "|.:.:."],
	[1 * MINUTE, "|....."],
	[2 * MINUTE, "|.:."],
	[5 * MINUTE, "|....."],
	[10 * MINUTE, "|....:...."],
	[30 * MINUTE, "|.:.:."],
	[1 * HOUR, "|....."],
	[2 * HOUR, "|.:."],
	[6 * HOUR, "|....."],
	[12 * HOUR, "|.....:....."],
	[1 * DAY, "|.:."],
	[2 * DAY, "|.:."],
	[7 * DAY, "|......"],
];

export type TickType = "major" | "medium" | "minor";
export type Tick = { type: TickType; time: number };

export const MIN_PX_PER_STEP = 120;

/** At least three: on a phone's narrow axis one or two may fall outside it and leave it without a time */
export function maxMajorTicks(width: number): number {
	return Math.max(3, Math.floor(width / MIN_PX_PER_STEP));
}

/** The pattern whose step is at least `minStep` */
export function patternFor(minStep: number): [number, string] {
	return PATTERNS.find(([size]) => size >= minStep) ?? PATTERNS[PATTERNS.length - 1];
}

/** The ticks in [start, end), at most `majors` of them major, on round times of the local clock */
export function* generateTicks(start: number, end: number, majors: number): Generator<Tick> {
	if (end <= start || majors <= 0) return;
	const [patternSize, pattern] = patternFor(Math.floor((end - start) / majors));
	const types: TickType[] = Array.from(pattern, (char) => (char === "|" ? "major" : char === ":" ? "medium" : "minor"));
	const step = patternSize / types.length;
	const zone = new Date(start).getTimezoneOffset() * MINUTE;
	const first = Math.floor((start - zone) / patternSize) * patternSize + zone;
	let index = 0;
	for (let time = first; time < end; time += step, index++) {
		if (time >= start) yield { type: types[index % types.length], time };
	}
}

/** A major tick's label: as precise as its step needs */
export function tickLabel(time: number, step: number): string {
	const date = new Date(time);
	// A day's first tick, or steps of days: the date
	if (step >= DAY || (step >= HOUR && date.getHours() === 0 && date.getMinutes() === 0)) return date.toLocaleDateString("en-US", { month: "short", day: "numeric" });
	if (step < SECOND) return `${date.toLocaleTimeString("en-GB")}.${String(date.getMilliseconds()).padStart(3, "0")}`;
	if (step < MINUTE) return date.toLocaleTimeString("en-GB");
	return date.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
}
