// Locking (ADR 0012, ADR 0024): which changes touch a sent week or a sent period and what must
// then be logged. The Firestore rules enforce the same for reports; this lets the app ask for a
// reason first.
import { inScope } from './periodforslag.ts';
import { isClosed, type Span } from './rapportperiod.ts';
import { dateOf, isoWeekOf } from './tid.ts';
import type {
	Assignment,
	ChangeAction,
	Entry,
	Id,
	IsoDate,
	IsoWeek,
	LegacyReport,
	Receiver,
	Report,
	ReportStatus
} from './types.ts';

export type WeekStatus = 'open' | 'sent' | 'unlocked';

/**
 * A week is sent for an assignment when any of its reports that week is `sent` or `unlocked`;
 * `sent` wins over `unlocked`, since a sent report is the one that cannot change.
 */
export const weekStatus = (
	reports: readonly LegacyReport[],
	assignmentId: Id,
	week: IsoWeek
): WeekStatus => {
	const statuses = reports
		.filter((r) => r.assignmentId === assignmentId && r.week === week)
		.map((r) => r.status);
	if (statuses.includes('sent')) return 'sent';
	if (statuses.includes('unlocked')) return 'unlocked';
	return 'open';
};

/** The local days an entry falls on; an interval over midnight falls on two. */
export const datesOfEntry = (entry: Entry): IsoDate[] => {
	if (entry.time.kind === 'allDay') return [entry.time.date];
	// The end is exclusive: an interval that ends at midnight belongs to the day before.
	return [...new Set([dateOf(entry.time.start), dateOf(entry.time.end - 1)])];
};

/** The ISO weeks an entry falls in; an interval over Sunday midnight falls in two. */
export const weeksOfEntry = (entry: Entry): IsoWeek[] => [
	...new Set(datesOfEntry(entry).map(isoWeekOf))
];

/** What decides which days are locked by a period (ADR 0024). */
export interface PeriodLocks {
	assignments: readonly Assignment[];
	receivers: readonly Receiver[];
	reports: readonly Report[];
}

/**
 * The closed reports that lock the day for the assignment: those whose period holds the day, to a
 * receiver whose scope covers the assignment. A report to an archived receiver still locks.
 */
export const lockingReports = (locks: PeriodLocks, assignmentId: Id, date: IsoDate): Report[] => {
	const assignment = locks.assignments.find((a) => a.id === assignmentId);
	if (!assignment) return [];
	const covering = new Set(
		locks.receivers.filter((r) => inScope(r.scope, assignment)).map((r) => r.id)
	);
	return locks.reports.filter(
		(r) => covering.has(r.receiverId) && isClosed(r) && r.from <= date && date <= r.to
	);
};

/** As `weekStatus`, for a day: `sent` wins over `unlocked`. */
export const dayStatus = (locks: PeriodLocks, assignmentId: Id, date: IsoDate): WeekStatus => {
	const statuses = lockingReports(locks, assignmentId, date).map((r) => r.status);
	if (statuses.includes('sent')) return 'sent';
	return statuses.includes('unlocked') ? 'unlocked' : 'open';
};

/** The reports per week with what decides the locks per period (ADR 0024). */
export interface ReportLocks {
	weeks: readonly LegacyReport[];
	periods: PeriodLocks;
}

/**
 * What can lock an entry: the reports per week alone, as in an account without receivers on the
 * top level, or those with the periods' locks.
 */
export type LockSource = readonly LegacyReport[] | ReportLocks;

const weeksOf = (locks: LockSource): readonly LegacyReport[] =>
	'weeks' in locks ? locks.weeks : locks;
const periodsOf = (locks: LockSource): PeriodLocks | undefined =>
	'weeks' in locks ? locks.periods : undefined;

/** The same locks with other reports per week, as when more weeks have been read. */
export const withWeeks = (locks: LockSource, weeks: readonly LegacyReport[]): LockSource =>
	'weeks' in locks ? { ...locks, weeks } : weeks;

/** Whether neither the day's week nor a period locks the day for the assignment. */
export const isOpenDay = (locks: LockSource, assignmentId: Id, date: IsoDate): boolean => {
	const periods = periodsOf(locks);
	return (
		weekStatus(weeksOf(locks), assignmentId, isoWeekOf(date)) === 'open' &&
		(!periods || dayStatus(periods, assignmentId, date) === 'open')
	);
};

export interface EntryLogNeed {
	/** The change touches a sent or unlocked week or period, so the app writes a log entry with it. */
	logged: boolean;
	action: ChangeAction;
	/** The first sent or unlocked week the change touches, for the log entry. */
	week: IsoWeek | null;
	/**
	 * The earliest closed period the change touches, for the log entry, when it touches no such
	 * week: a log entry names a week or a period, not both.
	 */
	period: Span | null;
}

/**
 * Whether creating, changing or deleting an entry must be logged: it must when the entry before
 * or after falls in a week that is sent for its assignment, or on a day that a sent period locks
 * for it (the periods of `locks`, or `periods`; ADR 0024). The reason may be empty.
 */
export const entryChange = (
	before: Entry | null,
	after: Entry | null,
	locks: LockSource,
	periods: PeriodLocks | undefined = periodsOf(locks)
): EntryLogNeed => {
	const reports = weeksOf(locks);
	const action: ChangeAction = before === null ? 'create' : after === null ? 'delete' : 'update';
	const entries = [before, after].filter((e): e is Entry => e !== null);
	const sentWeeks = entries
		.flatMap((e) =>
			weeksOfEntry(e).filter((week) => weekStatus(reports, e.assignmentId, week) !== 'open')
		)
		.sort();
	const closed = periods
		? entries
				.flatMap((e) =>
					datesOfEntry(e).flatMap((date) => lockingReports(periods, e.assignmentId, date))
				)
				.sort((a, b) => a.from.localeCompare(b.from) || a.id.localeCompare(b.id))
		: [];
	const week = sentWeeks[0] ?? null;
	const first = closed[0];
	return {
		logged: week !== null || first !== undefined,
		action,
		week,
		period: week === null && first ? { from: first.from, to: first.to } : null
	};
};

export type ReportChange =
	| { allowed: false }
	| {
			allowed: true;
			action: ChangeAction;
			/** A locked change: written with a new log entry and a reason that is not empty. */
			locked: boolean;
	  };

/**
 * What a report change is, as the rules see it, for a report per week and one per period alike. A draft changes freely and can be sent; a sent
 * report can only be unlocked; an unlocked report can be changed or sent again. A sent report
 * cannot be unlocked and changed in the same write.
 */
export const reportChange = <T extends { status: ReportStatus }>(
	before: T | null,
	after: T | null
): ReportChange => {
	const from = before?.status ?? null;
	const to = after?.status ?? null;
	if (to === null)
		return from === 'draft'
			? { allowed: true, action: 'delete', locked: false }
			: { allowed: false };
	if (from === null) {
		if (to === 'unlocked') return { allowed: false };
		return { allowed: true, action: to === 'sent' ? 'send' : 'create', locked: false };
	}
	if (from === 'draft') {
		if (to === 'unlocked') return { allowed: false };
		return { allowed: true, action: to === 'sent' ? 'send' : 'update', locked: false };
	}
	if (from === 'sent') {
		return to === 'unlocked' && sameContent(before!, after!)
			? { allowed: true, action: 'unlock', locked: true }
			: { allowed: false };
	}
	if (to === 'draft') return { allowed: false };
	return { allowed: true, action: to === 'sent' ? 'send' : 'update', locked: true };
};

/** A JSON form with sorted keys, so that key order does not count. */
export const canonical = (value: unknown): string =>
	JSON.stringify(value, (_, v: unknown) =>
		v && typeof v === 'object' && !Array.isArray(v)
			? Object.fromEntries(Object.entries(v).sort(([a], [b]) => a.localeCompare(b)))
			: v
	);

/**
 * Everything but id, status, lastChangeId and the snapshot is the same. An unlock keeps the
 * stored snapshot, whose time the server set when the report was sent, so the caller's copy of it
 * does not count.
 */
const sameContent = (a: object, b: object): boolean => {
	const content = (r: object) =>
		canonical({ ...r, id: null, status: null, lastChangeId: null, snapshot: null });
	return content(a) === content(b);
};
