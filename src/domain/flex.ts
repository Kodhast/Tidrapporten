// Actual time and flex per assignment: per week (ADR 0012) and per period sent to the employer
// (ADR 0024, skill tidsregler).
import type { FreeDays } from './helgdagar.ts';
import { splitByDay } from './intervall.ts';
import { isWithinAssignment, normMinutes } from './norm.ts';
import { isClosed, periodDates, spansOverlap } from './rapportperiod.ts';
import { dateOf, daysOfWeek, isoWeekOf, weeksBetween } from './tid.ts';
import type {
	AbsenceCounting,
	AbsenceType,
	Assignment,
	Entry,
	Id,
	IsoDate,
	IsoWeek,
	Minutes,
	LegacyReceiver,
	LegacyReport,
	Receiver,
	Report,
	UtcMillis
} from './types.ts';

/** How each absence type counts, by id. An unknown id counts as `fillsNorm`. */
export type AbsenceCountings = ReadonlyMap<Id, AbsenceCounting>;

export const absenceCountings = (types: readonly AbsenceType[]): AbsenceCountings =>
	new Map(types.map((t) => [t.id, t.counting]));

/** One internal code's or absence type's time on a day, as a report shows it. */
export interface SubjectTime {
	kind: 'code' | 'absence';
	/** Time from intervals and absence without clock times. */
	clocked: Minutes;
	/** Whole-day absence, counted as the day's norm; never rounded. */
	wholeDay: Minutes;
}

export interface DayTime {
	/** Actual time for flex: worked time plus absence as its counting says. */
	actual: Minutes;
	/** Time per internal code or absence type id as a report shows it. */
	bySubject: Map<Id, SubjectTime>;
}

export const subjectId = (entry: Entry): Id =>
	entry.subject.kind === 'code' ? entry.subject.codeId : entry.subject.absenceTypeId;

/**
 * The assignment's time per local day, from its entries. Intervals over midnight count on each
 * day. Days outside the assignment are left out.
 */
export const timeByDay = (
	assignment: Assignment,
	entries: readonly Entry[],
	freeDays: FreeDays,
	countings: AbsenceCountings
): Map<IsoDate, DayTime> => {
	const days = new Map<IsoDate, DayTime>();
	const add = (
		date: IsoDate,
		entry: Entry,
		part: 'clocked' | 'wholeDay',
		reported: Minutes,
		actual: Minutes
	) => {
		if (!isWithinAssignment(assignment, date)) return;
		const day = days.get(date) ?? { actual: 0, bySubject: new Map() };
		const id = subjectId(entry);
		const time = day.bySubject.get(id) ?? { kind: entry.subject.kind, clocked: 0, wholeDay: 0 };
		time[part] += reported;
		day.actual += actual;
		day.bySubject.set(id, time);
		days.set(date, day);
	};
	for (const entry of entries) {
		if (entry.assignmentId !== assignment.id) continue;
		const counting =
			entry.subject.kind === 'code'
				? 'worked'
				: (countings.get(entry.subject.absenceTypeId) ?? 'fillsNorm');
		const counts = (minutes: Minutes) => (counting === 'flexWithdrawal' ? 0 : minutes);
		if (entry.time.kind === 'allDay') {
			const norm = normMinutes(assignment, entry.time.date, freeDays);
			add(entry.time.date, entry, 'wholeDay', norm, counts(norm));
		} else if (entry.time.kind === 'duration') {
			const { date, minutes } = entry.time;
			add(date, entry, 'clocked', minutes, counts(minutes));
		} else {
			for (const part of splitByDay(entry.time)) {
				add(part.date, entry, 'clocked', part.minutes, counts(part.minutes));
			}
		}
	}
	return days;
};

/**
 * The first receiver in the chain (`position` 1, or the lowest), whose report counts for flex.
 * Archived receivers count too, so that archiving one does not recount earlier weeks.
 */
export const firstReceiver = (receivers: readonly LegacyReceiver[]): LegacyReceiver | undefined =>
	receivers.reduce<LegacyReceiver | undefined>(
		(a, r) => (!a || r.position < a.position ? r : a),
		undefined
	);

export const isSent = (report: LegacyReport | undefined): report is LegacyReport =>
	report?.status === 'sent' || report?.status === 'unlocked';

export const reportedMinutes = (report: LegacyReport): Minutes =>
	report.lines.reduce((sum, line) => sum + line.minutesPerDay.reduce((a, b) => a + b, 0), 0);

/** The actual time on the days. */
export const actualOn = (days: ReadonlyMap<IsoDate, DayTime>, dates: readonly IsoDate[]): Minutes =>
	dates.reduce((sum, date) => sum + (days.get(date)?.actual ?? 0), 0);

export interface WeekFlexInput {
	assignment: Assignment;
	week: IsoWeek;
	days: ReadonlyMap<IsoDate, DayTime>;
	freeDays: FreeDays;
	/** The first receiver's report for the week, if it has been saved. */
	firstReport: LegacyReport | undefined;
	/** Days in a period sent to the employer (ADR 0024): the period counts them, an open week not. */
	closedDays?: ReadonlySet<IsoDate>;
	now: UtcMillis;
}

/**
 * Flex for one week. Sent (first receiver's report `sent` or `unlocked`): actual minus reported.
 * Open: actual minus the norm so far, where days before today count their whole norm and today
 * counts its norm only up to the actual time. Days after today count in neither, so that absence
 * ahead (vacation, a sick leave) is no plus until its day. The days of `closedDays` are left out of both.
 */
export const weekFlex = ({
	assignment,
	week,
	days,
	freeDays,
	firstReport,
	closedDays,
	now
}: WeekFlexInput): Minutes => {
	const all = daysOfWeek(week);
	const dates = all.filter((date) => !closedDays?.has(date));
	if (isSent(firstReport)) {
		// A day that a period holds is the period's; the old report keeps the week's other days.
		const reported = firstReport.lines.reduce(
			(sum, line) =>
				sum + line.minutesPerDay.reduce((s, m, i) => s + (closedDays?.has(all[i]!) ? 0 : m), 0),
			0
		);
		return actualOn(days, dates) - reported;
	}
	const today = dateOf(now);
	const actual = actualOn(
		days,
		dates.filter((date) => date <= today)
	);
	const normSoFar = dates.reduce((sum, date) => {
		if (date > today) return sum;
		const norm = normMinutes(assignment, date, freeDays);
		return sum + (date < today ? norm : Math.min(norm, days.get(date)?.actual ?? 0));
	}, 0);
	return actual - normSoFar;
};

export interface FlexInput {
	assignment: Assignment;
	entries: readonly Entry[];
	freeDays: FreeDays;
	countings: AbsenceCountings;
	/** The first receiver's reports, by week. */
	firstReports: ReadonlyMap<IsoWeek, LegacyReport>;
	/** The closed reports to the employer's receiver (`flexReports`, ADR 0024). */
	periodReports?: readonly Report[];
	now: UtcMillis;
}

/**
 * The reports whose periods count for the assignment's flex: the closed ones to the receiver of
 * its employer (ADR 0024). Reports to other receivers do not move the flex, and an assignment
 * without an employer has none. An archived receiver's reports still count. Should two receivers
 * of the employer have reports that share a day, one counts: the receiver that is not archived
 * and comes first, so that no day's time is counted twice.
 */
export const flexReports = (
	assignment: Pick<Assignment, 'employerId'>,
	receivers: readonly Receiver[],
	reports: readonly Report[]
): Report[] => {
	const counted: Report[] = [];
	const own = receivers
		.filter((r) => r.scope.kind === 'employer' && r.scope.id === assignment.employerId)
		.sort(
			(a, b) =>
				Number(a.archived) - Number(b.archived) || a.order - b.order || a.id.localeCompare(b.id)
		);
	for (const receiver of own) {
		for (const report of reports) {
			if (report.receiverId !== receiver.id || !isClosed(report)) continue;
			if (!counted.some((other) => spansOverlap(other, report))) counted.push(report);
		}
	}
	return counted;
};

export interface AssignmentFlex {
	balance: Minutes;
	byWeek: Map<IsoWeek, Minutes>;
}

/**
 * The opening balance plus each week's flex from the assignment's start up to now. A period sent
 * to the employer counts as its actual time minus the assignment's part of the report
 * (`byAssignment`), on the week its last day lies in; its days are then no part of an open week.
 * A week with a sent report from before ADR 0024 counts as before; should a period hold some of
 * its days, those are the period's and the old report keeps the others.
 */
export const assignmentFlex = (input: FlexInput): AssignmentFlex => {
	const { assignment, now } = input;
	const days = timeByDay(assignment, input.entries, input.freeDays, input.countings);
	const today = dateOf(now);
	const last =
		assignment.endDate !== null && assignment.endDate < today ? assignment.endDate : today;
	const byWeek = new Map<IsoWeek, Minutes>();
	const periods = input.periodReports ?? [];
	const closedDays = new Set(periods.flatMap((r) => periodDates(r.from, r.to)));
	let balance = assignment.openingFlex;
	for (const week of weeksBetween(assignment.startDate, last)) {
		const flex = weekFlex({
			assignment,
			week,
			days,
			freeDays: input.freeDays,
			firstReport: input.firstReports.get(week),
			closedDays,
			now
		});
		byWeek.set(week, flex);
		balance += flex;
	}
	for (const report of periods) {
		const actual = actualOn(days, periodDates(report.from, report.to));
		const flex = actual - (report.byAssignment?.[assignment.id] ?? 0);
		const week = isoWeekOf(report.to);
		if (flex === 0 && !byWeek.has(week)) continue;
		byWeek.set(week, (byWeek.get(week) ?? 0) + flex);
		balance += flex;
	}
	return { balance, byWeek };
};

/** The total over all assignments. */
export const totalFlex = (flexes: readonly AssignmentFlex[]): Minutes =>
	flexes.reduce((sum, f) => sum + f.balance, 0);

/**
 * Sent reports for the same week whose sum differs from the first receiver's. The app warns
 * about them; flex still follows the first receiver.
 */
export const reportsWithOtherSum = (
	firstReport: LegacyReport | undefined,
	reports: readonly LegacyReport[]
): LegacyReport[] => {
	if (!isSent(firstReport)) return [];
	const expected = reportedMinutes(firstReport);
	return reports.filter(
		(r) =>
			r.id !== firstReport.id &&
			r.week === firstReport.week &&
			isSent(r) &&
			reportedMinutes(r) !== expected
	);
};
