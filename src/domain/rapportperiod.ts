// The period of a report to a receiver (ADR 0024): a run of days, at most two weeks, that by
// default ends on Sunday or, for a receiver that closes the month, on the month's last day.
import { addDays, dayMonth, daysBetween, isoWeekOf, lastDayOfMonth, weekday } from './tid.ts';
import type { Id, IsoDate, Receiver, Report } from './types.ts';

/** The longest period, in days. */
export const MAX_PERIOD_DAYS = 14;

/** The days of a period, both ends included. */
export const periodDates = (from: IsoDate, to: IsoDate): IsoDate[] =>
	Array.from({ length: Math.max(0, daysBetween(from, to) + 1) }, (_, i) => addDays(from, i));

/** The Monday of the date's week. */
export const mondayOf = (date: IsoDate): IsoDate => addDays(date, 1 - weekday(date));

/** The Sunday that ends the ISO week of the day. */
export const sundayOf = (date: IsoDate): IsoDate => addDays(date, 7 - weekday(date));

/**
 * Where a period that starts on `from` ends unless the owner says otherwise: on Sunday, or on the
 * month's last day when that comes first and the receiver breaks the period there.
 */
export const suggestedEnd = (from: IsoDate, breakAtMonthEnd: boolean): IsoDate => {
	const sunday = sundayOf(from);
	const monthEnd = lastDayOfMonth(from);
	return breakAtMonthEnd && monthEnd < sunday ? monthEnd : sunday;
};

export type PeriodProblem = 'endsBeforeStart' | 'tooLong';

/** What is wrong with a period, or null. */
export const periodProblem = (from: IsoDate, to: IsoDate): PeriodProblem | null => {
	if (to < from) return 'endsBeforeStart';
	return daysBetween(from, to) + 1 > MAX_PERIOD_DAYS ? 'tooLong' : null;
};

/** A report that holds its days: sent, or unlocked to be sent again. A draft holds nothing. */
export const isClosed = (report: Pick<Report, 'status'>): boolean => report.status !== 'draft';

export interface Span {
	from: IsoDate;
	to: IsoDate;
}

export const spansOverlap = (a: Span, b: Span): boolean => a.from <= b.to && b.from <= a.to;

/** The receiver's closed reports that share a day with the period, the report itself left out. */
export const overlappingClosed = (
	reports: readonly Report[],
	receiverId: Id,
	period: Span
): Report[] =>
	reports.filter(
		(r) =>
			r.receiverId === receiverId &&
			r.from !== period.from &&
			isClosed(r) &&
			spansOverlap(r, period)
	);

/**
 * The first days a closed report could have and still share a day with the period, the period's
 * own first day left out: a report is named by its first day and is at most two weeks long, so
 * these are the only reports that need reading to rule out an overlap.
 */
export const overlapCandidates = (period: Span): IsoDate[] =>
	periodDates(addDays(period.from, 1 - MAX_PERIOD_DAYS), period.to).filter(
		(date) => date !== period.from
	);

/**
 * The first day of the receiver's next period: the day after its last closed report, or
 * `fallback` when it has none.
 */
export const nextPeriodFrom = (
	reports: readonly Report[],
	receiverId: Id,
	fallback: IsoDate
): IsoDate => {
	const last = reports
		.filter((r) => r.receiverId === receiverId && isClosed(r))
		.reduce<IsoDate | null>(
			(latest, r) => (latest === null || r.to > latest ? r.to : latest),
			null
		);
	return last === null ? fallback : addDays(last, 1);
};

/**
 * The receiver's periods that are not closed, in a row: from the day after its last closed report
 * up to the period `today` lies in. A period ends where its draft says, when the owner has set
 * another end, and else as suggested. Before its first closed report the periods begin
 * where the receiver was made to begin (`firstFrom`), so that a week that is not reported stays
 * asked for; an older receiver without it begins with this week's Monday.
 */
export const openPeriods = (
	receiver: Pick<Receiver, 'id' | 'breakAtMonthEnd'> & Partial<Pick<Receiver, 'firstFrom'>>,
	reports: readonly Report[],
	today: IsoDate
): Span[] => {
	const spans: Span[] = [];
	let from = nextPeriodFrom(
		reports,
		receiver.id,
		receiver.firstFrom ?? addDays(today, 1 - weekday(today))
	);
	while (from <= today) {
		const start = from;
		const draft = reports.find(
			(r) => r.receiverId === receiver.id && r.from === start && r.status === 'draft'
		);
		const to =
			draft && periodProblem(start, draft.to) === null
				? draft.to
				: suggestedEnd(start, receiver.breakAtMonthEnd);
		spans.push({ from, to });
		from = addDays(to, 1);
	}
	return spans;
};

/** `14–20 dec`, `30 nov–6 dec`, `30 nov`; the year is added when it is not the year of `today`. */
export const spanLabel = (from: IsoDate, to: IsoDate, today: IsoDate): string => {
	const [fromDay, fromMonth] = dayMonth(from);
	const [toDay, toMonth] = dayMonth(to);
	const year = to.slice(0, 4) === today.slice(0, 4) ? '' : ` ${to.slice(0, 4)}`;
	if (from === to) return `${toDay} ${toMonth}${year}`;
	return fromMonth === toMonth && from.slice(0, 4) === to.slice(0, 4)
		? `${fromDay}–${toDay} ${toMonth}${year}`
		: `${fromDay} ${fromMonth}–${toDay} ${toMonth}${year}`;
};

/**
 * A period's name: `Vecka 51 · 14–20 dec` when it is a whole ISO week, else its days:
 * `28–31 dec`, `23–30 nov`.
 */
export const periodLabel = (from: IsoDate, to: IsoDate, today: IsoDate): string => {
	const span = spanLabel(from, to, today);
	const wholeWeek = weekday(from) === 1 && to === addDays(from, 6);
	return wholeWeek ? `Vecka ${Number(isoWeekOf(from).slice(6))} · ${span}` : span;
};
