import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { describeRule, firesBetween, instantOf, nextFire, nextWithin, parseDays, parseDuration, parseMoment, parseRule, type Rule, ScheduleError, wallAt } from "../src/schedule.ts";

const SH = "Asia/Shanghai";
const NY = "America/New_York";
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
/** A wall-clock time in a zone, as an instant. */
const at = (zone: string, y: number, mo: number, d: number, h: number, mi = 0) => instantOf(y, mo, d, h, mi, zone);
const shows = (time: number, zone: string) => {
	const wall = wallAt(time, zone);
	return `${wall.year}-${String(wall.month).padStart(2, "0")}-${String(wall.day).padStart(2, "0")} ${String(wall.hour).padStart(2, "0")}:${String(wall.minute).padStart(2, "0")}`;
};

describe("schedule", () => {
	test("wall clock to instant, a DST gap moving on and a repeated hour taking the first", () => {
		assert.equal(at(SH, 2026, 12, 22, 9), Date.UTC(2026, 11, 22, 1));
		// 2:30 does not happen on 2026-03-08 in New York: it reads as 3:30 EDT.
		assert.equal(shows(at(NY, 2026, 3, 8, 2, 30), NY), "2026-03-08 03:30");
		// 1:30 happens twice on 2026-11-01: the first, EDT.
		assert.equal(at(NY, 2026, 11, 1, 1, 30), Date.UTC(2026, 10, 1, 5, 30));
	});

	test("daily, every day and on some days", () => {
		const rule: Rule = { kind: "daily", time: "09:00" };
		const now = at(SH, 2026, 12, 21, 19, 12); // Mon
		assert.equal(shows(nextFire(rule, now, SH)!, SH), "2026-12-22 09:00");
		assert.equal(shows(nextFire(rule, at(SH, 2026, 12, 22, 9), SH)!, SH), "2026-12-23 09:00", "strictly after");
		const weekdays: Rule = { kind: "daily", time: "09:00", days: ["mon", "tue", "wed", "thu", "fri"] };
		assert.equal(shows(nextFire(weekdays, at(SH, 2026, 12, 25, 10), SH)!, SH), "2026-12-28 09:00", "Friday after nine: Monday");
		assert.equal(describeRule(weekdays), "Weekdays at 09:00");
		assert.equal(describeRule({ kind: "daily", time: "08:30", days: ["sun", "sat"] }), "Weekends at 08:30");
		assert.equal(describeRule({ kind: "daily", time: "08:30", days: ["mon", "wed", "fri"] }), "Mon, Wed, Fri at 08:30");
		assert.equal(describeRule({ kind: "daily", time: "08:30", days: ["mon"] }), "Every Mon at 08:30");
	});

	test("daily across DST keeps the wall-clock time", () => {
		const rule: Rule = { kind: "daily", time: "09:00" };
		const before = nextFire(rule, at(NY, 2026, 3, 7, 10), NY)!;
		assert.equal(shows(before, NY), "2026-03-08 09:00");
		assert.equal(before - at(NY, 2026, 3, 7, 9), 23 * HOUR, "the day the clock goes forward is 23 hours");
		const gap: Rule = { kind: "daily", time: "02:30" };
		assert.equal(shows(nextFire(gap, at(NY, 2026, 3, 7, 3), NY)!, NY), "2026-03-08 03:30");
	});

	test("every is a grid from its start, skipping what passed", () => {
		const from = Date.UTC(2026, 11, 21, 10);
		const rule: Rule = { kind: "every", everyMs: 2 * HOUR, from };
		assert.equal(nextFire(rule, from - 1, SH), from);
		assert.equal(nextFire(rule, from, SH), from + 2 * HOUR);
		assert.equal(nextFire(rule, from + 5 * HOUR, SH), from + 6 * HOUR);
		assert.equal(firesBetween(rule, from, from + 7 * HOUR, SH), 3);
		assert.equal(describeRule(rule), "Every 2h");
		assert.equal(describeRule({ kind: "every", everyMs: 90 * 60_000, from }), "Every 1h 30m");
	});

	test("monthly: a month without the day is skipped; -1 is the last day", () => {
		const rule: Rule = { kind: "monthly", day: 31, time: "09:00" };
		assert.equal(shows(nextFire(rule, at(SH, 2027, 1, 31, 10), SH)!, SH), "2027-03-31 09:00");
		const last: Rule = { kind: "monthly", day: -1, time: "18:00" };
		assert.equal(shows(nextFire(last, at(SH, 2027, 2, 1, 0), SH)!, SH), "2027-02-28 18:00");
		assert.equal(shows(nextFire(last, at(SH, 2028, 2, 1, 0), SH)!, SH), "2028-02-29 18:00");
		assert.equal(describeRule(rule), "Monthly on the 31st at 09:00");
		assert.equal(describeRule(last), "Monthly on the last day at 18:00");
	});

	test("ends: until and times", () => {
		const rule: Rule = { kind: "daily", time: "09:00" };
		const now = at(SH, 2026, 12, 21, 19);
		assert.equal(nextWithin(rule, { times: 3 }, 3, now, SH), undefined);
		assert.equal(nextWithin(rule, { until: at(SH, 2026, 12, 22, 8) }, 0, now, SH), undefined);
		assert.equal(shows(nextWithin(rule, { until: at(SH, 2026, 12, 22, 23) }, 0, now, SH)!, SH), "2026-12-22 09:00");
		assert.equal(nextFire({ kind: "once", at: now }, now, SH), undefined);
	});

	test("what the model writes", () => {
		const now = at(SH, 2026, 12, 21, 19, 12);
		assert.equal(parseDuration("20m"), 20 * 60_000);
		assert.equal(parseDuration("1h30m"), 90 * 60_000);
		assert.equal(parseDuration("2d"), 2 * DAY);
		assert.throws(() => parseDuration("soon"), ScheduleError);
		assert.equal(shows(parseMoment("2026-12-22 09:00", now, SH), SH), "2026-12-22 09:00");
		assert.equal(parseMoment("2026-12-22T09:00Z", now, SH), Date.UTC(2026, 11, 22, 9));
		assert.equal(parseMoment("2026-12-22 09:00+09:00", now, SH), Date.UTC(2026, 11, 22, 0));
		assert.equal(shows(parseMoment("09:00", now, SH), SH), "2026-12-22 09:00", "the next 09:00");
		assert.equal(shows(parseMoment("20:00", now, SH), SH), "2026-12-21 20:00", "later today");
		assert.equal(shows(parseMoment("2026-12-31", now, SH, true), SH), "2026-12-31 23:59");
		assert.throws(() => parseMoment("2026-12-31", now, SH), /no time of day/);
		assert.deepEqual(parseDays(["weekdays"]), ["mon", "tue", "wed", "thu", "fri"]);
		assert.deepEqual(parseDays("sat,sun"), ["sun", "sat"]);
		assert.equal(parseDays(["weekdays", "weekends"]), undefined, "every day is no restriction");
		assert.throws(() => parseDays(["funday"]), ScheduleError);

		assert.deepEqual(parseRule({ after: "20m" }, now, SH), { kind: "once", at: now + 20 * 60_000 });
		assert.deepEqual(parseRule({ daily: "9:00", days: ["weekdays"] }, now, SH), { kind: "daily", time: "09:00", days: ["mon", "tue", "wed", "thu", "fri"] });
		assert.deepEqual(parseRule({ monthly: -1, time: "18:00" }, now, SH), { kind: "monthly", day: -1, time: "18:00" });
		assert.deepEqual(parseRule({ every: "2h" }, now, SH), { kind: "every", everyMs: 2 * HOUR, from: now + 2 * HOUR });
		assert.throws(() => parseRule({ every: "1m" }, now, SH), /at least 5m/);
		assert.throws(() => parseRule({ at: "2026-12-20 09:00" }, now, SH), /has passed/);
		assert.throws(() => parseRule({ after: "1h", every: "2h" }, now, SH), /one of/);
		assert.throws(() => parseRule({}, now, SH), /Name when/);
		assert.throws(() => parseRule({ monthly: 15 }, now, SH), /needs a time/);
		assert.throws(() => parseRule({ monthly: 32, time: "09:00" }, now, SH), /1 to 31/);
	});
});
