// Today in a sick leave (issue 200): how much work the day asks for, how much of it is left, and
// when the sick time begins. The sick time has no clock times of its own (ADR 0025): it is taken to
// end the day, and where it begins is only worked out for the start page.
import { isOnDay, minutesLabel } from './dag.ts';
import { timeByDay } from './flex.ts';
import type { FreeDays } from './helgdagar.ts';
import type { Span } from './intervall.ts';
import { normMinutes } from './norm.ts';
import { isDerived } from './sjukskrivning.ts';
import { clockOf } from './tid.ts';
import type { Assignment, Entry, IsoDate, Minutes, UtcMillis } from './types.ts';

const MINUTE = 60_000;
/** As the day's minutes are counted, so that the seconds do not move a time to and fro. */
const toMinute = (at: UtcMillis): UtcMillis => Math.round(at / MINUTE) * MINUTE;

export interface SickDay {
	/** The leaves' sick time on the day. */
	sick: Minutes;
	/** Of `sick`, what is part of a day and ends it; the rest is whole days at another employer. */
	part: Minutes;
	/** The day's work: its norm less the sick time and all other absence. */
	toWork: Minutes;
	worked: Minutes;
	/** What is left of `toWork`, never below zero. */
	left: Minutes;
	/**
	 * When the sick time begins: after the work that is left while the timer runs, or after the last
	 * interval once the work is done. Null when neither says when.
	 */
	from: UtcMillis | null;
}

/** When the minutes are worked from a time on, with the intervals already laid in ahead passed over. */
const doneAt = (from: UtcMillis, minutes: Minutes, intervals: readonly Span[]): UtcMillis => {
	let at = from;
	let left = minutes * MINUTE;
	for (const { start, end } of [...intervals].sort((a, b) => a.start - b.start)) {
		if (end <= at || start >= at + left) continue;
		left -= Math.max(0, start - at);
		at = end;
	}
	return at + left;
};

/**
 * The day when leaves give it sick time and it is not sick as a whole; null otherwise. `entries` are
 * with the leaves' days and the running timer. `resumes` is when the timer runs, or runs again after
 * its pause; null without a timer.
 */
export const sickDay = (
	entries: readonly Entry[],
	{ assignments, freeDays }: { assignments: readonly Assignment[]; freeDays: FreeDays },
	date: IsoDate,
	resumes: UtcMillis | null
): SickDay | null => {
	// The assignments the start page counts today's time and norm over.
	const counted = assignments.filter((a) => !a.archived);
	const own = entries.filter((e) => counted.some((a) => a.id === e.assignmentId));
	const timeOf = (kind: Entry['subject']['kind'], of: readonly Entry[]): Minutes =>
		counted.reduce(
			(sum, a) =>
				sum +
				[...(timeByDay(a, of, freeDays, new Map()).get(date)?.bySubject.values() ?? [])].reduce(
					(s, t) => s + (t.kind === kind ? t.clocked + t.wholeDay : 0),
					0
				),
			0
		);
	const derived = own.filter(isDerived);
	const sick = timeOf('absence', derived);
	if (sick === 0) return null;
	const norm = counted.reduce((sum, a) => sum + normMinutes(a, date, freeDays), 0);
	const toWork = Math.max(0, norm - timeOf('absence', own));
	const part = derived.reduce(
		(sum, e) => (e.time.kind === 'duration' && e.time.date === date ? sum + e.time.minutes : sum),
		0
	);
	if (toWork === 0 && part === 0) return null;
	const worked = timeOf('code', own);
	const left = Math.max(0, toWork - worked);
	const intervals = own.flatMap((e) =>
		e.time.kind === 'interval' && isOnDay(e, date)
			? [{ start: toMinute(e.time.start), end: toMinute(e.time.end) }]
			: []
	);
	const last = Math.max(...intervals.map((i) => i.end));
	const from =
		part === 0
			? null
			: resumes !== null
				? Math.max(doneAt(toMinute(resumes), left, intervals), last)
				: left === 0 && worked > 0
					? last
					: null;
	return { sick, part, toWork, worked, left, from };
};

/** The day in words for the wheel: "3 h kvar av 6 h" and "sedan 2 h sjuk". */
export const sickDayLabels = ({ sick, toWork, worked, left }: SickDay): string[] => {
	if (toWork === 0) return ['Ingen arbetstid idag'];
	const work =
		left === 0
			? 'Klar för idag'
			: worked === 0
				? `${minutesLabel(toWork)} att jobba idag`
				: `${minutesLabel(left)} kvar av ${minutesLabel(toWork)}`;
	return [work, `sedan ${minutesLabel(sick)} sjuk`];
};

/**
 * When the sick time begins, for its row: about, while a timer decides it; null on a day without
 * work to come after.
 */
export const sickWhen = ({ from, left }: SickDay, timer: boolean): string | null =>
	from !== null
		? `från ${timer ? 'cirka ' : ''}${clockOf(from)}`
		: left > 0
			? 'efter arbetet'
			: null;
