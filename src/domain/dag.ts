// The day view (issue 29): the day's intervals, whole-day absence and gaps in order, which
// intervals overlap, the day's sum per assignment, and the clock times typed in the interval sheet.
import { isDayOff, type FreeDays } from './helgdagar.ts';
import { clipToDay, gapsOnDay, overlaps, splitByDay, type Span } from './intervall.ts';
import {
	BREAK_NAMES,
	breaksOnDay,
	isMarkedDay,
	NO_PAUSES,
	openGaps,
	type DayPauses
} from './pauser.ts';
import { longDate } from './installningar.ts';
import { isWithinAssignment, normMinutes, QUARTER } from './norm.ts';
import { isPause, sortedSlots } from './standarddag.ts';
import { addDays, atLocalTime, clockOf, clockToMinutes, dateOf, minutesToClock } from './tid.ts';
import type {
	AbsenceType,
	Assignment,
	Break,
	ClockTime,
	Entry,
	Id,
	IsoDate,
	Minutes,
	TimeCode,
	UtcMillis
} from './types.ts';

const MINUTE = 60_000;

export type DayRow =
	| { kind: 'allDay'; entry: Entry }
	/** Absence without clock times (ADR 0025), such as the rest of a day after going home sick. */
	| { kind: 'duration'; entry: Entry; minutes: Minutes }
	| { kind: 'interval'; entry: Entry; start: UtcMillis; end: UtcMillis; overlap: boolean }
	| { kind: 'gap'; start: UtcMillis; end: UtcMillis; minutes: Minutes }
	/** A pause (ADR 0022); `pause` is null for a gap on a day with the old mark. */
	| { kind: 'pause'; start: UtcMillis; end: UtcMillis; minutes: Minutes; pause: Break | null };

export type PauseRow = Extract<DayRow, { kind: 'pause' }>;

/** A pause row's name: its kind ("Lunch", "Ärende", "Paus"), and "Paus" for the old mark. */
export const pauseRowName = (row: PauseRow): string =>
	row.pause ? BREAK_NAMES[row.pause.kind] : 'Paus';

/** Whether the entry is on the local day: absence that day, or an interval touching it. */
export const isOnDay = (entry: Entry, date: IsoDate): boolean =>
	entry.time.kind === 'interval'
		? clipToDay(entry.time, date) !== undefined
		: entry.time.date === date;

/**
 * The day's rows: whole-day absence first, then the intervals and pauses by start with the gaps
 * between them, and last the absence without clock times. An interval and a pause keep their real start and end, also over midnight. A gap
 * is the part between two intervals that no pause covers; on a day with the old mark and no pause
 * of its own, every gap is a pause (ADR 0022).
 */
export const dayRows = (
	entries: readonly Entry[],
	date: IsoDate,
	pauses: DayPauses = NO_PAUSES
): DayRow[] => {
	const onDay = entries.filter((e) => isOnDay(e, date));
	const overlapping = new Set(overlaps(onDay).flat());
	const allDay: DayRow[] = onDay
		.filter((e) => e.time.kind === 'allDay')
		.map((entry) => ({ kind: 'allDay', entry }));
	const durations: DayRow[] = onDay.flatMap((entry) =>
		entry.time.kind === 'duration'
			? [{ kind: 'duration' as const, entry, minutes: entry.time.minutes }]
			: []
	);
	const intervals: DayRow[] = onDay.flatMap((entry) =>
		entry.time.kind === 'interval'
			? [
					{
						kind: 'interval' as const,
						entry,
						start: entry.time.start,
						end: entry.time.end,
						overlap: overlapping.has(entry.id)
					}
				]
			: []
	);
	const minutes = (span: Span) => Math.round((span.end - span.start) / MINUTE);
	const marked = isMarkedDay(pauses, date);
	const gaps: DayRow[] = (marked ? [] : openGaps(onDay, pauses, date)).map((gap) => ({
		kind: 'gap',
		...gap,
		minutes: minutes(gap)
	}));
	const pauseRows: DayRow[] = marked
		? gapsOnDay(onDay, date).map((gap) => ({
				kind: 'pause',
				...gap,
				minutes: minutes(gap),
				pause: null
			}))
		: breaksOnDay(pauses.breaks, date).map((pause) => ({
				kind: 'pause',
				start: pause.start,
				end: pause.end,
				minutes: minutes(pause),
				pause
			}));
	// A gap or a pause comes after an interval with the same start; equal intervals keep their id order.
	const timed = [...intervals, ...pauseRows, ...gaps].sort(
		(a, b) =>
			startOf(a) - startOf(b) ||
			Number(a.kind !== 'interval') - Number(b.kind !== 'interval') ||
			idOf(a).localeCompare(idOf(b))
	);
	return [...allDay, ...timed, ...durations];
};

const startOf = (row: DayRow): UtcMillis => ('start' in row ? row.start : 0);
const idOf = (row: DayRow): string =>
	row.kind === 'gap' ? '' : row.kind === 'pause' ? (row.pause?.id ?? '') : row.entry.id;

/** The first pair of overlapping intervals on the day, as the warning names them. */
export const firstOverlap = (entries: readonly Entry[], date: IsoDate): [Span, Span] | null => {
	const onDay = entries.filter((e) => isOnDay(e, date));
	const pair = overlaps(onDay)[0];
	if (!pair) return null;
	const span = (id: Id) => {
		const time = onDay.find((e) => e.id === id)!.time as Span;
		return { start: time.start, end: time.end };
	};
	return [span(pair[0]), span(pair[1])].sort((a, b) => a.start - b.start) as [Span, Span];
};

export interface DaySum {
	total: Minutes;
	/** Per assignment id, in the order the assignments first appear on the day. */
	perAssignment: [Id, Minutes][];
}

/**
 * The time on the day, per assignment and in total: the intervals, cut at midnight, and absence in
 * minutes. Overlapping time counts twice until it is corrected; whole-day absence is not in it.
 */
export const daySum = (entries: readonly Entry[], date: IsoDate): DaySum => {
	const per = new Map<Id, Minutes>();
	for (const entry of entries) {
		if (entry.time.kind === 'allDay') continue;
		const part =
			entry.time.kind === 'interval'
				? splitByDay(entry.time).find((p) => p.date === date)
				: entry.time.date === date
					? entry.time
					: undefined;
		if (part) per.set(entry.assignmentId, (per.get(entry.assignmentId) ?? 0) + part.minutes);
	}
	const perAssignment = [...per];
	return { total: perAssignment.reduce((sum, [, m]) => sum + m, 0), perAssignment };
};

/** A length in words: "55 min", "1 h 30 min", "8 h". */
export const minutesLabel = (minutes: Minutes): string => {
	const h = Math.floor(minutes / 60);
	const m = minutes % 60;
	if (h === 0) return `${m} min`;
	return m === 0 ? `${h} h` : `${h} h ${m} min`;
};

/** "08:05–09:00" in Swedish time. */
export const spanLabel = (span: Span): string => `${clockOf(span.start)}–${clockOf(span.end)}`;

/** A clock time typed as `16:05`, `16.05`, `1605` or `9:30`; null when it is not one. */
export const parseClock = (text: string): ClockTime | null => {
	const match = /^([01]?\d|2[0-3])[:.]?([0-5]\d)$/.exec(text.trim());
	return match ? `${match[1]!.padStart(2, '0')}:${match[2]}` : null;
};

export const CLOCK_ERROR = 'Skriv en tid som 16:05';

/** The minute wheel's step for actual time: to the minute, since actual time is kept exactly (issue 93). */
export const ACTUAL_TIME_STEP = 1;
/** The minute wheel's step for the standard day's slots: quarters, as the reports (ADR 0013). */
export const STANDARD_DAY_STEP = QUARTER;
/** The minute wheel's step for the reminders' clock times (Mats, issue 93). */
export const REMINDER_STEP = 5;

/**
 * Where the end's wheels start: an hour after the start, so that OK without a turn is no 24-hour interval and no
 * slot that ends at its start; 16:00 while there is no start (issue 93).
 */
export const endWheelStart = (startText: string): ClockTime => {
	const start = parseClock(startText);
	return start ? minutesToClock((clockToMinutes(start) + 60) % (24 * 60)) : '16:00';
};

export type SpanResult = { span: Span } | { error: { field: 'start' | 'end'; message: string } };

/**
 * The interval typed in the sheet for a day: the start on the day, and the end on the day or, when
 * that is not after the start, on the next day (an interval over midnight; `00:00` is midnight).
 * At most 24 hours by construction; the same start and end is a whole day.
 */
export const parseSpan = (date: IsoDate, startText: string, endText: string): SpanResult => {
	const startClock = parseClock(startText);
	if (!startClock) return { error: { field: 'start', message: CLOCK_ERROR } };
	const endClock = parseClock(endText);
	if (!endClock) return { error: { field: 'end', message: CLOCK_ERROR } };
	const start = atLocalTime(date, startClock);
	let end = atLocalTime(date, endClock);
	if (end <= start) end = atLocalTime(addDays(date, 1), endClock);
	return { span: { start, end } };
};

/**
 * The pause typed in the sheet for a pause that has been (issue 115), between the interval before
 * it and the one after: as `parseSpan`, and the interval before keeps at least a minute from its
 * start, the one after at least a minute up to its end, since the pause's edges move them.
 */
export const parsePauseSpan = (
	date: IsoDate,
	startText: string,
	endText: string,
	before: Span,
	after: Span
): SpanResult => {
	const parsed = parseSpan(date, startText, endText);
	if ('error' in parsed) return parsed;
	const earliest = before.start + MINUTE;
	if (parsed.span.start < earliest) {
		const at = clockOf(Math.ceil(earliest / MINUTE) * MINUTE);
		return { error: { field: 'start', message: `Pausen kan börja tidigast ${at}` } };
	}
	const latest = after.end - MINUTE;
	if (parsed.span.end > latest) {
		const at = clockOf(Math.floor(latest / MINUTE) * MINUTE);
		return { error: { field: 'end', message: `Pausen kan sluta senast ${at}` } };
	}
	return parsed;
};

/**
 * The times a new interval opens with (issue 117): it starts where the day's latest interval
 * ended (the next whole minute), else at the first pass of the assignment's standard day, else 08:00; it ends now when the
 * day is today and now is after the start, else an hour after the start. Now is cut to the minute.
 */
export const newIntervalSpan = ({
	date,
	now,
	entries,
	assignment
}: {
	date: IsoDate;
	now: UtcMillis;
	entries: readonly Entry[];
	/** The assignment the new interval is on, for its standard day. */
	assignment?: Assignment | null;
}): Span => {
	const ends = entries.flatMap((e) =>
		e.time.kind === 'interval' && dateOf(e.time.end) === date && e.time.end <= now
			? [e.time.end]
			: []
	);
	const firstPass = sortedSlots(assignment?.standardDay ?? []).find((s) => !isPause(s));
	// A stopped timer ends within a minute; the sheet's fields have whole minutes, so the next
	// minute is where nothing overlaps.
	const start =
		ends.length > 0
			? Math.ceil(Math.max(...ends) / MINUTE) * MINUTE
			: atLocalTime(date, firstPass?.start ?? '08:00');
	const minute = Math.floor(now / MINUTE) * MINUTE;
	return { start, end: dateOf(now) === date && minute > start ? minute : start + 60 * MINUTE };
};

/** The interval with a new end; an all-day entry as it is. */
export const withEnd = (entry: Entry, end: UtcMillis): Entry =>
	entry.time.kind === 'interval' ? { ...entry, time: { ...entry.time, end } } : entry;

/** The intervals a gap lies between: the one that ends where it begins and the one that begins where it ends. */
export const gapNeighbours = (
	rows: readonly DayRow[],
	gap: Span
): { before: Entry; after: Entry } | null => {
	const intervals = rows.filter((r) => r.kind === 'interval');
	const before = intervals.find((r) => r.end === gap.start);
	const after = intervals.find((r) => r.start === gap.end);
	return before && after ? { before: before.entry, after: after.entry } : null;
};

/** The first other interval that overlaps the span, for the sheet's warning. */
export const overlapping = (
	entries: readonly Entry[],
	span: Span,
	exceptId: Id | null
): Span | null => {
	for (const entry of entries) {
		if (entry.id === exceptId || entry.time.kind !== 'interval') continue;
		if (entry.time.start < span.end && span.start < entry.time.end) {
			return { start: entry.time.start, end: entry.time.end };
		}
	}
	return null;
};

/**
 * How a new or changed interval can make room in the one other interval it overlaps (issue 117):
 * inside it, the other is split in two (it keeps its id for the first part, the second part gets
 * `newId`); over one of its edges, the other is cut short. Null when it overlaps none, several, or
 * covers the other whole, and when the other is `fixedId` (the running timer's, which is no
 * stored interval).
 */
export const overlapFix = (
	entries: readonly Entry[],
	span: Span,
	exceptId: Id | null,
	newId: Id,
	fixedId: Id | null = null
): { kind: 'split' | 'shorten'; other: Entry; changes: [Entry | null, Entry][] } | null => {
	const others = entries.filter(
		(e) =>
			e.id !== exceptId &&
			e.time.kind === 'interval' &&
			e.time.start < span.end &&
			span.start < e.time.end
	);
	if (others.length !== 1 || others[0]!.id === fixedId) return null;
	const other = others[0]!;
	const time = other.time as Span;
	const at = (start: UtcMillis, end: UtcMillis) => ({ kind: 'interval' as const, start, end });
	if (time.start < span.start && span.end < time.end) {
		return {
			kind: 'split',
			other,
			changes: [
				[other, { ...other, time: at(time.start, span.start) }],
				[null, { ...other, id: newId, time: at(span.end, time.end) }]
			]
		};
	}
	if (time.start < span.start) {
		return {
			kind: 'shorten',
			other,
			changes: [[other, { ...other, time: at(time.start, span.start) }]]
		};
	}
	if (span.end < time.end) {
		return {
			kind: 'shorten',
			other,
			changes: [[other, { ...other, time: at(span.end, time.end) }]]
		};
	}
	return null;
};

/** `2026-11-24` → `Tisdag 24 november`: the day without the year. */
export const dayName = (date: IsoDate): string => longDate(date).replace(/ \d{4}$/, '');

/** An entry's name in a row: "Uppdrag A · Möten", "Uppdrag A · Semester". */
export const entryName = (
	entry: Entry,
	assignments: readonly Assignment[],
	codes: Readonly<Record<Id, readonly TimeCode[]>>,
	absenceTypes: readonly AbsenceType[]
): string => {
	const subject =
		entry.subject.kind === 'code'
			? (codes[entry.assignmentId] ?? []).find(
					(c) => c.id === (entry.subject as { codeId: Id }).codeId
				)?.name
			: absenceTypes.find((t) => t.id === (entry.subject as { absenceTypeId: Id }).absenceTypeId)
					?.name;
	const assignment = assignments.find((a) => a.id === entry.assignmentId)?.name;
	return [assignment, subject].filter(Boolean).join(' · ');
};

/** The most workdays absence can be added for in one go (issue 118). */
export const ABSENCE_DAYS_MAX = 30;
/** How far ahead the days are looked for, in calendar days; the sheet reads the entries this far. */
export const ABSENCE_DAYS_HORIZON = 92;

export interface AbsenceDays {
	/** The workdays the absence is added on, in order. */
	dates: IsoDate[];
	/** Workdays passed over because they already have time or absence. */
	taken: IsoDate[];
	/** Workdays passed over because they are before the assignment starts (each of them). */
	outside: IsoDate[];
	/** The last day of the assignments, when they all end before all the days were found. */
	ended: IsoDate | null;
}

/**
 * The workdays whole-day absence is added on, from `start` and `count` of them (issue 118):
 * weekends, holidays, free eves and the owner's days off are passed over (`isDayOff`), and so are
 * days outside the assignments and days that already have an entry, so that nothing is written
 * over. Those do not count. Stops at the assignments' end and after the horizon. Several
 * assignments are those of one employer (ADR 0024): a day counts when it is within any of them.
 */
export const absenceDays = (
	start: IsoDate,
	count: number,
	assignments: readonly Assignment[],
	freeDays: FreeDays,
	entries: readonly Entry[],
	/** A day the absence has room on although it has time, as beside a sick leave's (ADR 0027). */
	hasRoom: (date: IsoDate) => boolean = () => false
): AbsenceDays => {
	const end = assignments.reduce<IsoDate | null>(
		(last, a) => (last === null || a.endDate === null ? null : a.endDate > last ? a.endDate : last),
		assignments[0]?.endDate ?? null
	);
	const result: AbsenceDays = { dates: [], taken: [], outside: [], ended: null };
	const wanted = Math.min(Math.max(count, 1), ABSENCE_DAYS_MAX);
	for (let i = 0; i < ABSENCE_DAYS_HORIZON && result.dates.length < wanted; i++) {
		const date = addDays(start, i);
		if (isDayOff(date, freeDays)) continue;
		if (end !== null && date > end) {
			result.ended = end;
			break;
		}
		if (!assignments.some((a) => isWithinAssignment(a, date))) result.outside.push(date);
		else if (entries.some((e) => isOnDay(e, date)) && !hasRoom(date)) result.taken.push(date);
		else result.dates.push(date);
	}
	return result;
};

/**
 * The assignments whole-day absence goes on that day (ADR 0024): each of the employer's
 * assignments with a norm the day, so that the absence is shared as their scopes say. The
 * internal one, at 0 %, gets none. The chosen assignment alone when it has no employer or when
 * none has a norm.
 */
export const absenceAssignments = (
	assignments: readonly Assignment[],
	chosen: Assignment,
	date: IsoDate,
	freeDays: FreeDays
): Assignment[] => {
	if (chosen.employerId === null) return [chosen];
	const shared = assignments.filter(
		(a) => !a.archived && a.employerId === chosen.employerId && normMinutes(a, date, freeDays) > 0
	);
	return shared.length > 0 ? shared : [chosen];
};

const monthName = new Intl.DateTimeFormat('sv-SE', { month: 'long', timeZone: 'UTC' });

/** `a, b och c`. */
export const listed = (items: readonly string[]): string =>
	items.length < 2 ? (items[0] ?? '') : `${items.slice(0, -1).join(', ')} och ${items.at(-1)}`;

/** Days in words, month by month: `21, 22 och 23 december`, `30 och 31 december, 2 januari`. */
export const datesLabel = (dates: readonly IsoDate[]): string => {
	const months: { month: string; days: string[] }[] = [];
	for (const date of dates) {
		const month = monthName.format(new Date(`${date}T12:00:00Z`));
		const day = String(Number(date.slice(8, 10)));
		const last = months.at(-1);
		if (last?.month === month) last.days.push(day);
		else months.push({ month, days: [day] });
	}
	return months.map((m) => `${listed(m.days)} ${m.month}`).join(', ');
};
