// Sick leaves (issue 187, ADR 0025): one document with its steps, whose days are worked out as
// entries here, so that flex, reports and reminders count them with the same formulas as other
// entries. Everything that reads entries must go through `withSickLeaves`.
import { type FreeDays, isDayOff } from './helgdagar.ts';
import { datesOfEntry, entryChange, type LockSource } from './lasning.ts';
import { fullDayNorm, normMinutes, roundToQuarter, termsOn } from './norm.ts';
import { shareByNorm } from './sjuk.ts';
import { addDays, daysBetween, weekday } from './tid.ts';
import type { Assignment, Entry, Id, IsoDate, Minutes, SickLeave, SickLeaveStep } from './types.ts';

/**
 * How far past today the days are worked out where no span is given: a report's period is at most
 * 14 days (ADR 0024), so a period that holds today is always covered.
 */
export const SICK_LEAVE_AHEAD = 14;

const PREFIX = 'sjukskrivning:';

/** Whether the entry is worked out from a sick leave: it has no document and is not changed itself. */
export const isDerived = (entry: Pick<Entry, 'id'>): boolean => entry.id.startsWith(PREFIX);

/** The sick leave a worked-out entry comes from, or null for a stored one. */
export const sickLeaveIdOf = (entry: Pick<Entry, 'id'>): Id | null =>
	isDerived(entry) ? entry.id.split(':')[1]! : null;

/** The entries that are stored. */
export const storedOnly = (entries: readonly Entry[]): Entry[] =>
	entries.filter((e) => !isDerived(e));

/**
 * The sick time a leave gives part of the day on the assignments: none on a day that is sick as a
 * whole, where nothing is left to fill.
 */
export const partSickOn = (
	entries: readonly Entry[],
	assignments: readonly Assignment[],
	date: IsoDate
): Minutes =>
	entries.reduce(
		(sum, e) =>
			isDerived(e) &&
			e.time.kind === 'duration' &&
			e.time.date === date &&
			assignments.some((a) => a.id === e.assignmentId)
				? sum + e.time.minutes
				: sum,
		0
	);

/** What the leave is on: an employer's assignments together, or one assignment without an employer. */
export type SickLeaveScope = Pick<SickLeave, 'employerId' | 'assignmentId'>;

export const inLeaveScope = (scope: SickLeaveScope, assignment: Assignment): boolean =>
	scope.employerId === null
		? assignment.id === scope.assignmentId
		: assignment.employerId === scope.employerId;

/** The scope of a leave that begins from one of the assignments. */
export const scopeOf = (assignment: Assignment): SickLeaveScope =>
	assignment.employerId === null
		? { employerId: null, assignmentId: assignment.id }
		: { employerId: assignment.employerId, assignmentId: null };

export const sameScope = (a: SickLeaveScope, b: SickLeaveScope): boolean =>
	a.employerId === b.employerId && a.assignmentId === b.assignmentId;

export const coversDate = (leave: Pick<SickLeave, 'from' | 'to'>, date: IsoDate): boolean =>
	leave.from <= date && (leave.to === null || date <= leave.to);

/** The step in force on the date: the last one that starts on or before it. */
export const stepOn = (leave: Pick<SickLeave, 'steps'>, date: IsoDate): SickLeaveStep | undefined =>
	leave.steps.findLast((s) => s.from <= date);

/** Whether the leave's schedule has sick time on the date, days off not counted. */
export const hasSickTime = (leave: SickLeave, date: IsoDate): boolean => {
	if (!coversDate(leave, date) || leave.exceptDates.includes(date)) return false;
	const planned = stepOn(leave, date)?.weekdays[weekday(date) - 1];
	return planned !== undefined && planned !== 0;
};

export interface SickLeaveContext {
	assignments: readonly Assignment[];
	freeDays: FreeDays;
}

/** The entry's day and assignment, for looking up what a day already has. */
export const absenceIndex = (entries: readonly Entry[]) => {
	const byDate = new Map<IsoDate, Entry[]>();
	const add = (entry: Entry) => {
		if (entry.subject.kind !== 'absence') return;
		for (const date of datesOfEntry(entry)) byDate.set(date, [...(byDate.get(date) ?? []), entry]);
	};
	entries.forEach(add);
	return { add, on: (date: IsoDate) => byDate.get(date) ?? [] };
};

/**
 * One day's sick time as entries: the schedule's time, at most the day's norm, shared by the norms
 * in whole quarters. None on a day off, an excepted day, or a day with an entry of the same absence
 * type in the scope, which replaces it. An assignment with another whole-day absence gets none, so
 * that vacation added afterwards is not counted on top.
 */
export const entriesOn = (
	leave: SickLeave,
	date: IsoDate,
	{ assignments, freeDays }: SickLeaveContext,
	absences: readonly Entry[]
): Entry[] => {
	if (isDayOff(date, freeDays) || leave.exceptDates.includes(date)) return [];
	const step = stepOn(leave, date);
	if (!step) return [];
	const planned = step.weekdays[weekday(date) - 1];
	if (planned === undefined || planned === 0) return [];
	const scope = assignments.filter((a) => inLeaveScope(leave, a));
	const own = absences.filter((e) => scope.some((a) => a.id === e.assignmentId));
	const sameType = (e: Entry) =>
		e.subject.kind === 'absence' && e.subject.absenceTypeId === leave.absenceTypeId;
	if (own.some(sameType)) return [];
	const targets = scope
		.map((assignment) => ({ assignment, norm: normMinutes(assignment, date, freeDays) }))
		.filter(
			({ assignment, norm }) =>
				norm > 0 && !own.some((e) => e.time.kind === 'allDay' && e.assignmentId === assignment.id)
		);
	const total = targets.reduce((sum, t) => sum + t.norm, 0);
	if (total === 0) return [];
	const whole = planned === null || planned >= total;
	const shares = whole
		? targets.map((t) => t.norm)
		: shareByNorm(
				planned,
				targets.map((t) => t.norm)
			);
	return targets.flatMap(({ assignment }, i): Entry[] =>
		shares[i]! > 0
			? [
					{
						id: `${PREFIX}${leave.id}:${date}:${assignment.id}`,
						assignmentId: assignment.id,
						subject: { kind: 'absence', absenceTypeId: leave.absenceTypeId },
						time: whole
							? { kind: 'allDay', date }
							: { kind: 'duration', date, minutes: shares[i]! },
						note: `Sjukskrivning ${step.percent} %`
					}
				]
			: []
	);
};

/**
 * The stored entries and the leaves' days as entries, up to and including `to` and, when given, not
 * before `from`. `entries` must hold every absence on the days, or a replaced day is counted twice.
 */
export const withSickLeaves = (
	entries: readonly Entry[],
	leaves: readonly SickLeave[],
	context: SickLeaveContext,
	to: IsoDate,
	from: IsoDate = ''
): Entry[] => {
	if (leaves.length === 0) return [...entries];
	const index = absenceIndex(entries);
	const derived: Entry[] = [];
	for (const leave of leaves) {
		const last = leave.to !== null && leave.to < to ? leave.to : to;
		for (let date = leave.from < from ? from : leave.from; date <= last; date = addDays(date, 1)) {
			for (const entry of entriesOn(leave, date, context, index.on(date))) {
				derived.push(entry);
				index.add(entry);
			}
		}
	}
	return [...entries, ...derived];
};

/**
 * The leaves' days on the assignment up to and including `to`, for its last day (issue 217):
 * `own` as entries, the days only it carries, and the last day it may share with another
 * assignment in the scope, not archived and with a norm that day. A shared day says nothing about
 * whether this assignment was still running.
 */
export const sickDaysOf = (
	assignment: Assignment,
	leaves: readonly SickLeave[],
	{ assignments, freeDays }: SickLeaveContext,
	to: IsoDate
): { own: Entry[]; sharedTo: IsoDate | null } => {
	const others = assignments.filter((a) => a.id !== assignment.id && !a.archived);
	const own: Entry[] = [];
	let sharedTo: IsoDate | null = null;
	for (const leave of leaves) {
		const sharing = others.filter((a) => inLeaveScope(leave, a));
		const days = withSickLeaves([], [leave], { assignments: [assignment], freeDays }, to);
		for (const entry of days) {
			if (entry.time.kind === 'interval') continue;
			const { date } = entry.time;
			if (!sharing.some((a) => normMinutes(a, date, freeDays) > 0)) own.push(entry);
			else if (sharedTo === null || date > sharedTo) sharedTo = date;
		}
	}
	return { own, sharedTo };
};

/** The norm of an ordinary workday over the scope's assignments that are running on the date. */
export const workdayNorm = (
	scope: SickLeaveScope,
	assignments: readonly Assignment[],
	date: IsoDate
): Minutes =>
	assignments
		.filter(
			(a) =>
				inLeaveScope(scope, a) && a.startDate <= date && (a.endDate === null || date <= a.endDate)
		)
		.reduce((sum, a) => {
			const terms = termsOn(a, date);
			return sum + (terms ? fullDayNorm(terms) : 0);
		}, 0);

/** The schedule a grade fills in: the same part of every weekday, in quarters; 100 % is whole days. */
export const evenSchedule = (percent: number, dayNorm: Minutes): SickLeaveStep['weekdays'] =>
	Array.from({ length: 5 }, () =>
		percent >= 100 ? null : roundToQuarter((dayNorm * percent) / 100)
	);

/** An ordinary week's sick time against its norm, and the whole percent that is. */
export const weekShare = (
	weekdays: SickLeaveStep['weekdays'],
	dayNorm: Minutes
): { sick: Minutes; norm: Minutes; percent: number } => {
	const sick = weekdays.reduce<Minutes>((sum, m) => sum + Math.min(m ?? dayNorm, dayNorm), 0);
	const norm = dayNorm * 5;
	return { sick, norm, percent: norm > 0 ? Math.round((sick / norm) * 100) : 0 };
};

/** The leave with a step from a day: it replaces the one from the same day and keeps the others. */
export const withStep = (leave: SickLeave, step: SickLeaveStep): SickLeave => ({
	...leave,
	steps: [...leave.steps.filter((s) => s.from !== step.from), step].sort((a, b) =>
		a.from.localeCompare(b.from)
	)
});

/**
 * The leave with one of its steps changed, also the day it starts; the first step's day is the
 * leave's own.
 */
export const changeStep = (leave: SickLeave, index: number, step: SickLeaveStep): SickLeave => ({
	...leave,
	from: index === 0 ? step.from : leave.from,
	steps: leave.steps.map((s, i) => (i === index ? step : s))
});

/** Why a step cannot start on the day (`index` null: a new step), or null when it can. */
export const stepStartError = (
	leave: SickLeave,
	index: number | null,
	from: string
): string | null => {
	if (!from) return 'Ange från vilken dag';
	if (leave.to !== null && from > leave.to) return 'Sjukskrivningen slutar före den dagen';
	if (index === null) {
		if (from <= leave.from) return 'Välj en dag efter att sjukskrivningen började';
		return leave.steps.some((s) => s.from === from) ? 'Ett steg börjar redan den dagen' : null;
	}
	const before = leave.steps[index - 1];
	const after = leave.steps[index + 1];
	if (before && from <= before.from) return 'Välj en dag efter att förra steget började';
	return after && from >= after.from ? 'Välj en dag före nästa steg' : null;
};

/** The leave without the step from a day; the step before runs on. The first step stays. */
export const withoutStep = (leave: SickLeave, from: IsoDate): SickLeave => ({
	...leave,
	steps: leave.steps.filter((s, i) => i === 0 || s.from !== from)
});

/** The leave with another last day; steps that would start after it go. */
export const withEndDate = (leave: SickLeave, to: IsoDate | null): SickLeave => ({
	...leave,
	to,
	steps: leave.steps.filter((s, i) => i === 0 || to === null || s.from <= to)
});

/** Another leave in the same scope that shares a day with this one (ADR 0025: not allowed). */
export const overlappingLeave = (
	leave: SickLeaveScope & Pick<SickLeave, 'from' | 'to'> & Partial<Pick<SickLeave, 'id'>>,
	leaves: readonly SickLeave[]
): SickLeave | undefined =>
	leaves.find(
		(o) =>
			o.id !== leave.id &&
			sameScope(o, leave) &&
			(leave.to === null || o.from <= leave.to) &&
			(o.to === null || leave.from <= o.to)
	);

/** What is wrong with a leave's days, and by which of its fields to say it; null when nothing is. */
export const spanProblem = (
	leave: Omit<SickLeave, 'id' | 'absenceTypeId' | 'lastChangeId'> & Partial<Pick<SickLeave, 'id'>>,
	leaves: readonly SickLeave[]
): { field: 'from' | 'to'; message: string } | null => {
	if (!leave.from) return null;
	if (leave.to !== null && leave.to < leave.from)
		return { field: 'to', message: 'Slutar före första sjukdagen' };
	const other = overlappingLeave(leave, leaves);
	if (!other) return null;
	const inside = coversDate(other, leave.from);
	return {
		field: inside ? 'from' : 'to',
		message: inside
			? 'En annan sjukskrivning täcker dagen'
			: 'En annan sjukskrivning börjar i perioden'
	};
};

/** The length of absence entries, a whole day as its norm. */
export const lengthOf = (
	entries: readonly Entry[],
	{ assignments, freeDays }: SickLeaveContext
): Minutes =>
	entries.reduce((sum, e) => {
		if (e.time.kind === 'duration') return sum + e.time.minutes;
		if (e.time.kind === 'interval') return sum + (e.time.end - e.time.start) / 60_000;
		const assignment = assignments.find((a) => a.id === e.assignmentId);
		return sum + (assignment ? normMinutes(assignment, e.time.date, freeDays) : 0);
	}, 0);

/** A stored entry before and after a change; null when it goes. */
export type EntryChange = readonly [Entry, Entry | null];

/**
 * Whether a change of a leave (`before` null: new, `after` null: deleted) moves the sick time on a
 * day that a sent week or period locks, so that the app asks for a reason. `changes` are the
 * other absence that is changed with it (`leaveEffects`).
 */
export const leaveChangeIsLocked = (
	before: SickLeave | null,
	after: SickLeave | null,
	entries: readonly Entry[],
	changes: readonly EntryChange[],
	context: SickLeaveContext,
	locks: LockSource,
	to: IsoDate
): boolean => {
	const stored = storedOnly(entries);
	const days = (leave: SickLeave | null, own: readonly Entry[]) =>
		leave ? withSickLeaves(own, [leave], context, to).filter(isDerived) : [];
	const changed = new Map(changes.map(([was, is]) => [was.id, is]));
	const left = stored.flatMap((e) => (changed.has(e.id) ? (changed.get(e.id) ?? []) : e));
	const was = days(before, stored);
	const is = days(after, left);
	const key = (e: Entry) => `${e.id}:${JSON.stringify(e.time)}`;
	const same = new Set(was.map(key).filter((k) => is.some((e) => key(e) === k)));
	return (
		changes.some(([was, is]) => entryChange(was, is, locks).logged) ||
		[...was, ...is].filter((e) => !same.has(key(e))).some((e) => entryChange(null, e, locks).logged)
	);
};

/** Work beyond the schedule on a day in a leave (issue 187): the flex grows, and the app says so. */
export interface OverSchedule {
	worked: Minutes;
	/** What the leave and other absence leave of the day's norm. */
	expected: Minutes;
	extra: Minutes;
}

/**
 * The day's work over what the leaves and other absence leave of the norm, or null when there is none. Two employers
 * can each have a leave on the day; those worked beyond are added up. `entries` are with the leaves'
 * days and the running timer. Sick time registered for the day itself counts instead of the
 * leave's, as everywhere.
 */
export const overSchedule = (
	entries: readonly Entry[],
	leaves: readonly SickLeave[],
	context: SickLeaveContext,
	date: IsoDate
): OverSchedule | null =>
	leaves
		.filter((l) => coversDate(l, date) && !l.exceptDates.includes(date))
		.map((leave) => overScheduleOf(leave, entries, context, date))
		.reduce(
			(sum, over) =>
				sum && over
					? {
							worked: sum.worked + over.worked,
							expected: sum.expected + over.expected,
							extra: sum.extra + over.extra
						}
					: (sum ?? over),
			null
		);

const overScheduleOf = (
	leave: SickLeave,
	entries: readonly Entry[],
	{ assignments, freeDays }: SickLeaveContext,
	date: IsoDate
): OverSchedule | null => {
	const scope = assignments.filter((a) => inLeaveScope(leave, a));
	const norm = scope.reduce((sum, a) => sum + normMinutes(a, date, freeDays), 0);
	const own = entries.filter(
		(e) => datesOfEntry(e)[0] === date && scope.some((a) => a.id === e.assignmentId)
	);
	const sick = lengthOf(
		own.filter(
			(e) => e.subject.kind === 'absence' && e.subject.absenceTypeId === leave.absenceTypeId
		),
		{ assignments, freeDays }
	);
	const absent = lengthOf(
		own.filter((e) => e.subject.kind === 'absence'),
		{ assignments, freeDays }
	);
	const worked = Math.floor(
		lengthOf(
			own.filter((e) => e.subject.kind === 'code'),
			{ assignments, freeDays }
		)
	);
	if (sick === 0) return null;
	const expected = Math.max(0, norm - absent);
	return worked > expected ? { worked, expected, extra: worked - expected } : null;
};

/**
 * Whether another employer on the assignment would move it into or out of a leave, whose past days
 * would then change without a word: the days are worked out from the employer the assignment has.
 */
export const leaveHoldsEmployer = (
	assignment: Assignment,
	employerId: Id | null,
	leaves: readonly SickLeave[]
): boolean =>
	employerId !== assignment.employerId &&
	leaves.some(
		(l) =>
			(inLeaveScope(l, assignment) || inLeaveScope(l, { ...assignment, employerId })) &&
			(l.to === null || assignment.startDate <= l.to) &&
			(assignment.endDate === null || l.from <= assignment.endDate)
	);

/** Which calendar day of the leave the date is; the first is day 1. */
export const leaveDay = (leave: Pick<SickLeave, 'from'>, date: IsoDate): number =>
	daysBetween(leave.from, date) + 1;

/** From this day a doctor's certificate is needed (sjuklönelagen 8 §); counted anew for each leave. */
export const CERTIFICATE_DAY = 8;
/** The employer's sick pay covers this many calendar days (sjuklönelagen 7 §). */
export const SICK_PAY_DAYS = 14;
/**
 * A new sick period that begins within this many days of the last one's end goes on with its days
 * (sjuklönelagen 7 §): ended on the 19th, a new one on the 24th continues it, one on the 25th not.
 */
export const RELAPSE_DAYS = 5;

export const certificateDate = (leave: Pick<SickLeave, 'from'>): IsoDate =>
	addDays(leave.from, CERTIFICATE_DAY - 1);

/**
 * The last day of the employer's sick pay: the 14th sick day, counted from the first sick period in
 * a row without more than five days between them. The other leaves in the scope count with all
 * their calendar days, and single sick days with theirs. When earlier periods have used every day,
 * the date is before the leave.
 */
export const lastSickPayDate = (
	leave: SickLeave,
	leaves: readonly SickLeave[],
	entries: readonly Entry[],
	assignments: readonly Assignment[]
): IsoDate => {
	const scope = new Set(assignments.filter((a) => inLeaveScope(leave, a)).map((a) => a.id));
	const spans = [
		...leaves
			.filter((l) => l.id !== leave.id && sameScope(l, leave) && l.from < leave.from)
			.map((l) => ({
				from: l.from,
				to: l.to !== null && l.to < leave.from ? l.to : addDays(leave.from, -1)
			})),
		...storedOnly(entries)
			.filter(
				(e) =>
					scope.has(e.assignmentId) &&
					e.subject.kind === 'absence' &&
					e.subject.absenceTypeId === leave.absenceTypeId
			)
			.flatMap(datesOfEntry)
			.filter((date) => date < leave.from)
			.map((date) => ({ from: date, to: date }))
	].sort((a, b) => b.to.localeCompare(a.to));
	const sick = new Set<IsoDate>();
	let first = leave.from;
	for (const span of spans) {
		if (daysBetween(span.to, first) > RELAPSE_DAYS) break;
		for (let date = span.from; date <= span.to; date = addDays(date, 1)) sick.add(date);
		if (span.from < first) first = span.from;
	}
	const earlier = [...sick].sort();
	return earlier[SICK_PAY_DAYS - 1] ?? addDays(leave.from, SICK_PAY_DAYS - 1 - earlier.length);
};

/** The leave's grade as text on the date: the step in force, or the first before the leave starts. */
export const gradeOn = (leave: SickLeave, date: IsoDate): number =>
	(stepOn(leave, date) ?? leave.steps[0])?.percent ?? 100;

const DAY_NAMES = ['mån', 'tis', 'ons', 'tors', 'fre'];

/**
 * A step's schedule in words, the days with the same time together: "Alla dagar hela",
 * "Mån, tis hel · ons 4 h". Days without sick time are left out.
 */
export const scheduleLabel = (
	weekdays: SickLeaveStep['weekdays'],
	length: (minutes: Minutes) => string
): string => {
	const parts = new Map<Minutes | null, string[]>();
	weekdays.forEach((m, i) => {
		if (m !== 0) parts.set(m, [...(parts.get(m) ?? []), DAY_NAMES[i]!]);
	});
	if (parts.size === 0) return 'Ingen sjuktid';
	const [only] = parts;
	const text =
		parts.size === 1 && only![1].length === 5
			? `alla dagar ${only![0] === null ? 'hela' : length(only![0])}`
			: [...parts]
					.map(([m, days]) => `${days.join(', ')} ${m === null ? 'hel' : length(m)}`)
					.join(' · ');
	return text.charAt(0).toUpperCase() + text.slice(1);
};
