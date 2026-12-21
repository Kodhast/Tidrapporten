// The guide that reports a period (ADR 0024, issue 149): the days to look over before the time
// goes into a report, what the week tab offers to report, and a receiver's report as a table.
import { firstOverlap, isOnDay, listed, spanLabel as clockSpan } from './dag.ts';
import { timeByDay, type AbsenceCountings } from './flex.ts';
import type { FreeDays } from './helgdagar.ts';
import { formatHours } from './installningar.ts';
import { clipToDay, type Span } from './intervall.ts';
import { ABSENCE_GROUP, sourcesOfRow, type RowSource } from './mottagare.ts';
import { normMinutes } from './norm.ts';
import { linesMinutes } from './vecka.ts';
import { openGaps } from './pauser.ts';
import { scopeAssignments, type PeriodReport } from './periodforslag.ts';
import {
	isClosed,
	openPeriods,
	periodDates,
	periodLabel,
	spansOverlap,
	suggestedEnd,
	sundayOf,
	type Span as Period
} from './rapportperiod.ts';
import { addDays, dateOf, dayMonth, daysBetween, isoWeekOf, weekday } from './tid.ts';
import type {
	Assignment,
	Break,
	Entry,
	Id,
	IsoDate,
	IsoWeek,
	Minutes,
	Receiver,
	Report,
	UtcMillis
} from './types.ts';

/** What a day needs looking over for, before its time is reported. */
export type DayIssue = 'empty' | 'gap' | 'overlap' | 'running';

export interface ReconcileDay {
	date: IsoDate;
	/** Actual time in the assignments. */
	actual: Minutes;
	/** The assignments' norm for the day. */
	norm: Minutes;
	/** From the first start to the last end of the day's intervals; null without intervals. */
	span: Span | null;
	/** Time between them that is not worked. */
	pause: Minutes;
	issues: DayIssue[];
	/** The first gap that is not a pause, or the first overlap. */
	gap: Span | null;
	overlap: Span | null;
}

export interface ReconcileInput {
	dates: readonly IsoDate[];
	/** The assignments whose time is reported. */
	assignments: readonly Assignment[];
	/** The entries on and around the days. */
	entries: readonly Entry[];
	/** The pauses of their own on and around the days (ADR 0022). */
	breaks: readonly Break[];
	freeDays: FreeDays;
	countings: AbsenceCountings;
	/** When the running timer started, or null. */
	timerStart: UtcMillis | null;
	today: IsoDate;
}

/**
 * The days as the guide's first step shows them: actual time against the norm, and what needs
 * looking over. A day with a norm and no time is empty; a weekend, a holiday or a day off of the
 * owner's has no norm and is not. A gap that a pause covers is no gap. Days after today have
 * nothing to look over yet, and today is not empty before it is over. The old mark of a day
 * (ADR 0012) is not read: its gaps show as gaps.
 */
export const reconcileDays = (input: ReconcileInput): ReconcileDay[] => {
	const ids = new Set(input.assignments.map((a) => a.id));
	const times = input.assignments.map((a) =>
		timeByDay(a, input.entries, input.freeDays, input.countings)
	);
	const running = input.timerStart === null ? null : dateOf(input.timerStart);
	return input.dates.map((date) => {
		const onDay = input.entries.filter((e) => ids.has(e.assignmentId) && isOnDay(e, date));
		const actual = times.reduce((sum, days) => sum + (days.get(date)?.actual ?? 0), 0);
		const norm = input.assignments.reduce(
			(sum, a) => sum + normMinutes(a, date, input.freeDays),
			0
		);
		// The intervals as they lie on the day: one over midnight counts on each day to its part.
		const starts = onDay.flatMap((e) =>
			e.time.kind === 'interval' ? (clipToDay(e.time, date) ?? []) : []
		);
		const span =
			starts.length === 0
				? null
				: {
						start: Math.min(...starts.map((t) => t.start)),
						end: Math.max(...starts.map((t) => t.end))
					};
		const worked = starts.reduce((sum, t) => sum + (t.end - t.start), 0);
		const gap = openGaps(onDay, { breaks: input.breaks, marked: false }, date)[0] ?? null;
		const pair = firstOverlap(onDay, date);
		// The time the two share.
		const overlap = pair
			? { start: Math.max(pair[0].start, pair[1].start), end: Math.min(pair[0].end, pair[1].end) }
			: null;
		const issues: DayIssue[] = [];
		if (date <= input.today) {
			if (norm > 0 && onDay.length === 0 && date < input.today) issues.push('empty');
			if (overlap) issues.push('overlap');
			if (gap) issues.push('gap');
			if (running === date) issues.push('running');
		}
		return {
			date,
			actual,
			norm,
			span,
			pause: span ? Math.max(0, Math.round((span.end - span.start - worked) / 60_000)) : 0,
			issues,
			gap,
			overlap
		};
	});
};

const WEEKDAYS = ['Mån', 'Tis', 'Ons', 'Tors', 'Fre', 'Lör', 'Sön'];
const WEEKDAY_NAMES = ['Måndag', 'Tisdag', 'Onsdag', 'Torsdag', 'Fredag', 'Lördag', 'Söndag'];

/** `Mån 14 dec`. */
export const shortDay = (date: IsoDate): string =>
	`${WEEKDAYS[weekday(date) - 1]} ${dayMonth(date).join(' ')}`;

const hours = (minutes: Minutes) => `${formatHours(minutes)} h`;

/** A day's line in the guide: `8,25 h av 8 h · 07:45–16:45, paus 45 min`. */
export const reconcileText = (day: ReconcileDay): string => {
	if (day.issues.includes('empty')) return `Ingen tid, normen är ${hours(day.norm)}`;
	const parts = [`${hours(day.actual)} av ${hours(day.norm)}`];
	if (day.issues.includes('running')) parts.push('timern går');
	else if (day.overlap) parts.push(`överlapp ${clockSpan(day.overlap)}`);
	else if (day.gap) parts.push(`lucka ${clockSpan(day.gap)}`);
	else if (day.span)
		parts.push(clockSpan(day.span) + (day.pause > 0 ? `, paus ${day.pause} min` : ''));
	return parts.join(' · ');
};

/** The days the guide lists: those with a norm or with time. */
export const listedDays = (days: readonly ReconcileDay[]): ReconcileDay[] =>
	days.filter((d) => d.norm > 0 || d.actual > 0 || d.span !== null || d.issues.length > 0);

/** `Lördag och söndag har ingen tid.` for the days that are not listed, or null. */
export const restText = (days: readonly ReconcileDay[]): string | null => {
	const shown = new Set(listedDays(days).map((d) => d.date));
	const rest = days.filter((d) => !shown.has(d.date));
	if (rest.length === 0) return null;
	// A long period names each day once: "Lördag och söndag", not twice.
	const names = [...new Set(rest.map((d) => weekday(d.date)))]
		.sort((a, b) => a - b)
		.map((n) => WEEKDAY_NAMES[n - 1]!);
	const text = listed(names.map((n, i) => (i === 0 ? n : n.toLowerCase())));
	return `${text} har ingen tid.`;
};

/** A period of a receiver as the week tab lists it. */
export interface ReceiverPeriod extends Period {
	receiver: Receiver;
	/** The stored report; null for a period nothing is saved for. */
	report: Report | null;
	/** `ended` waits for a report; `empty` has ended without time in the receiver's scope. */
	state: 'sent' | 'unlocked' | 'ended' | 'empty' | 'ongoing';
}

/** Whether a receiver's period has time in its scope: only then is a report asked for. */
export type Worked = (receiver: Receiver, period: Period) => boolean;

/** `Worked` from the assignments and the entries on and around the open periods. */
export const workedIn =
	(assignments: readonly Assignment[], entries: readonly Entry[]): Worked =>
	(receiver, period) => {
		const ids = new Set(scopeAssignments(receiver.scope, assignments).map((a) => a.id));
		const dates = periodDates(period.from, period.to);
		return entries.some((e) => ids.has(e.assignmentId) && dates.some((d) => isOnDay(e, d)));
	};

/**
 * The first day of the oldest period that is not closed, over the receivers that are not
 * archived: the entries from that day on say which periods have time. Null without receivers.
 */
export const openSince = (
	receivers: readonly Receiver[],
	reports: readonly Report[],
	today: IsoDate
): IsoDate | null =>
	receivers
		.filter((r) => !r.archived)
		.map((r) => openPeriods(r, reports, today)[0]?.from ?? today)
		.reduce<IsoDate | null>((first, from) => (first === null || from < first ? from : first), null);

/**
 * Each receiver's periods that share a day with the span: its sent and unlocked reports, and its
 * periods that are not reported, in the receivers' order and then by day. Archived receivers are
 * left out, but for their sent reports.
 */
export const receiverPeriods = (
	receivers: readonly Receiver[],
	reports: readonly Report[],
	span: Period,
	today: IsoDate,
	worked: Worked
): ReceiverPeriod[] =>
	[...receivers]
		.sort((a, b) => a.order - b.order || a.id.localeCompare(b.id))
		.flatMap((receiver) => {
			const own = reports.filter((r) => r.receiverId === receiver.id);
			const closed = own
				.filter((r) => isClosed(r) && spansOverlap(r, span))
				.map((report): ReceiverPeriod => ({
					receiver,
					from: report.from,
					to: report.to,
					report,
					state: report.status === 'unlocked' ? 'unlocked' : 'sent'
				}));
			const open = receiver.archived
				? []
				: openPeriods(receiver, reports, today)
						.filter((p) => spansOverlap(p, span))
						.map((p): ReceiverPeriod => ({
							receiver,
							...p,
							report: own.find((r) => r.from === p.from && !isClosed(r)) ?? null,
							state: p.to >= today ? 'ongoing' : worked(receiver, p) ? 'ended' : 'empty'
						}));
			return [...closed, ...open].sort((a, b) => a.from.localeCompare(b.from));
		});

/**
 * A receiver's periods that wait for a report: its unlocked reports that have ended, which must
 * be sent again, and its open periods that have ended with time in its scope, oldest first.
 */
const waitingPeriods = (
	receiver: Receiver,
	reports: readonly Report[],
	today: IsoDate,
	worked: Worked
): Period[] =>
	[
		...reports
			.filter((r) => r.receiverId === receiver.id && r.status === 'unlocked' && r.to < today)
			.map((r) => ({ from: r.from, to: r.to })),
		...openPeriods(receiver, reports, today).filter((p) => p.to < today && worked(receiver, p))
	].sort((a, b) => a.from.localeCompare(b.from));

/**
 * The period the week tab asks the owner to report: the oldest one that waits (ended and not
 * reported with time in the receiver's scope, or unlocked), to the employer first, as the start
 * page counts them. Null when nothing waits.
 */
export const pendingPeriod = (
	receivers: readonly Receiver[],
	reports: readonly Report[],
	today: IsoDate,
	worked: Worked
): (Period & { receiver: Receiver }) | null => {
	const rank = (r: Receiver) => (r.scope.kind === 'employer' ? 0 : 1);
	const waiting = receivers
		.filter((r) => !r.archived)
		.flatMap((receiver) => {
			const first = waitingPeriods(receiver, reports, today, worked)[0];
			return first ? [{ receiver, ...first }] : [];
		})
		.sort(
			(a, b) =>
				rank(a.receiver) - rank(b.receiver) ||
				a.from.localeCompare(b.from) ||
				a.receiver.order - b.receiver.order
		);
	return waiting[0] ?? null;
};

/**
 * The period the guide goes on to when one is sent: another receiver's oldest open period, when
 * it lies within the days just reported and has time. The guide has the entries of those days
 * only, so a receiver whose oldest open period begins before them is left to the week tab.
 */
export const nextPeriod = (
	receivers: readonly Receiver[],
	reports: readonly Report[],
	today: IsoDate,
	worked: Worked,
	done: Period & { receiverId: Id }
): (Period & { receiver: Receiver }) | null => {
	const rank = (r: Receiver) => (r.scope.kind === 'employer' ? 0 : 1);
	for (const receiver of receivers
		.filter((r) => !r.archived && r.id !== done.receiverId)
		.sort((a, b) => rank(a) - rank(b) || a.order - b.order)) {
		for (const period of openPeriods(receiver, reports, today)) {
			if (period.from < done.from || period.to > done.to || period.to >= today) break;
			if (worked(receiver, period)) return { receiver, ...period };
		}
	}
	return null;
};

/** `Vecka 51 är slut och inte rapporterad`, `Perioden 28–31 dec är slut och inte rapporterad`. */
export const pendingTitle = (period: Period, today: IsoDate): string => {
	const label = periodLabel(period.from, period.to, today);
	return label.startsWith('Vecka')
		? `${label.split(' · ')[0]} är slut och inte rapporterad`
		: `Perioden ${label} är slut och inte rapporterad`;
};

/** `Rapportera vecka 51`, `Rapportera 28–31 dec`. */
export const reportTitle = (period: Period, today: IsoDate): string => {
	const label = periodLabel(period.from, period.to, today);
	return label.startsWith('Vecka')
		? `Rapportera ${label.split(' · ')[0]!.toLowerCase()}`
		: `Rapportera ${label}`;
};

/** An end the owner can give a period that starts on `from`. */
export interface EndChoice {
	to: IsoDate;
	/** `4 dagar · månaden ut`. */
	detail: string;
}

const daysText = (from: IsoDate, to: IsoDate) => {
	const n = daysBetween(from, to) + 1;
	return `${n} ${n === 1 ? 'dag' : 'dagar'}`;
};

/**
 * The ends the sheet offers: the month's last day when it comes before Sunday, and Sunday. The
 * suggested one, by the receiver's setting, is marked.
 */
export const endChoices = (from: IsoDate, breakAtMonthEnd: boolean): EndChoice[] => {
	const sunday = sundayOf(from);
	const monthEnd = suggestedEnd(from, true);
	const suggested = suggestedEnd(from, breakAtMonthEnd);
	const mark = (to: IsoDate) => (to === suggested ? ' (förslaget)' : '');
	const choices: EndChoice[] = [];
	if (monthEnd < sunday)
		choices.push({
			to: monthEnd,
			detail: `${daysText(from, monthEnd)} · månaden ut${mark(monthEnd)}`
		});
	choices.push({
		to: sunday,
		detail: `${daysText(from, sunday)} · ${
			monthEnd < sunday ? 'hela veckan, över månadsskiftet' : 'veckan ut'
		}${mark(sunday)}`
	});
	return choices;
};

/** A row of the report's table. */
export interface TableRow {
	rowId: Id;
	name: string;
	/** Minutes per day of the period. */
	minutes: Minutes[];
}

export interface TableGroup {
	/** `Uppdrag A · Kund A`, `Internt`, `Frånvaro`; '' for rows that belong to no one group. */
	title: string;
	rows: TableRow[];
}

/**
 * The report's rows in groups, as the employer's table shows them: a row goes under the
 * assignment all its time codes belong to (the internal one too, under its name), or under
 * Frånvaro for absence types. A row with sources of several kinds, or with none left, comes first
 * without a heading. The groups follow the receiver's order of rows. `grouped` false gives one
 * group. `assignmentTitle` names an assignment's group from its id.
 */
export const tableGroups = (
	receiver: Receiver,
	report: PeriodReport,
	sources: readonly RowSource[],
	assignmentTitle: (assignmentId: Id) => string,
	rowNames: Readonly<Record<Id, string>> = {},
	grouped = receiver.scope.kind === 'employer'
): (TableGroup & { key: string })[] => {
	const groups: (TableGroup & { key: string })[] = [];
	for (const line of report.lines) {
		const from = sourcesOfRow(receiver, line.rowId, sources);
		// An absence type's key cannot be an assignment's id: ids have no colon.
		const kinds = new Set(from.map((s) => (s.absence ? 'absence:' : (s.assignmentId ?? ''))));
		const key = grouped && kinds.size === 1 ? [...kinds][0]! : '';
		const title = key === '' ? '' : key === 'absence:' ? ABSENCE_GROUP : assignmentTitle(key);
		const row: TableRow = {
			rowId: line.rowId,
			name:
				receiver.rows.find((r) => r.id === line.rowId)?.name ?? rowNames[line.rowId] ?? line.rowId,
			minutes: line.minutesPerDay
		};
		const group = groups.find((g) => g.key === key);
		if (group) group.rows.push(row);
		else groups.push({ key, title, rows: [row] });
	}
	// Rows without a group first, then the groups as they came.
	return [...groups.filter((g) => g.key === ''), ...groups.filter((g) => g.key !== '')];
};

/** The days of one ISO week of a period, by their place in it. */
export interface TableWeek {
	week: IsoWeek;
	/** Indexes into the period's days: Monday to Friday, and a weekend day only with time. */
	days: number[];
	/** Every index of the week, for its sums. */
	all: number[];
}

/**
 * The period's days week by week, as the table's columns: a period within one week is one table,
 * a longer one a table per week. Weekend days without time are not shown.
 */
export const tableWeeks = (dates: readonly IsoDate[], lines: readonly Minutes[][]): TableWeek[] => {
	const weeks: TableWeek[] = [];
	dates.forEach((date, i) => {
		const week = isoWeekOf(date);
		let last = weeks.at(-1);
		if (last?.week !== week) {
			last = { week, days: [], all: [] };
			weeks.push(last);
		}
		last.all.push(i);
		if (weekday(date) <= 5 || lines.some((minutes) => (minutes[i] ?? 0) > 0)) last.days.push(i);
	});
	return weeks;
};

const COLUMN_DAYS = ['Må', 'Ti', 'On', 'To', 'Fr', 'Lö', 'Sö'];

/** A column's heading: `Må`, with the day of the month when the period is not a whole week. */
export const columnLabel = (date: IsoDate, withDay: boolean): string =>
	withDay
		? `${COLUMN_DAYS[weekday(date) - 1]} ${Number(date.slice(8))}`
		: COLUMN_DAYS[weekday(date) - 1]!;

/** Whether the period is one whole ISO week, Monday to Sunday. */
export const isWholeWeek = (from: IsoDate, to: IsoDate): boolean =>
	weekday(from) === 1 && to === addDays(from, 6);

/** A row's hours for the clipboard, tab between the days shown; a day without time is `0`. */
export const rowClipboard = (minutes: readonly Minutes[], days: readonly number[]): string =>
	days.map((i) => formatHours(minutes[i] ?? 0)).join('\t');

/**
 * A period's line on the week tab: `Vecka 51 · 14–20 dec · 40 h · skickad sön 20 dec`,
 * `28–31 dec · inte rapporterad`, `Vecka 52 · 21–27 dec · pågår`.
 */
export const periodLine = (
	period: ReceiverPeriod,
	today: IsoDate,
	sentLabel: (at: UtcMillis) => string
): string => {
	const label = periodLabel(period.from, period.to, today);
	const { report, state } = period;
	if (report && (state === 'sent' || state === 'unlocked')) {
		const sent =
			state === 'unlocked'
				? 'upplåst'
				: report.snapshot
					? `skickad ${sentLabel(report.snapshot.sentAt)}`
					: 'skickad';
		return `${label} · ${hours(linesMinutes(report.lines))} · ${sent}`;
	}
	const text = { ended: 'inte rapporterad', empty: 'ingen tid', ongoing: 'pågår' };
	return `${label} · ${text[state as keyof typeof text]}`;
};

/** How many periods wait for a report, over every receiver. */
export const endedCount = (
	receivers: readonly Receiver[],
	reports: readonly Report[],
	today: IsoDate,
	worked: Worked
): number =>
	receivers
		.filter((r) => !r.archived)
		.reduce((sum, r) => sum + waitingPeriods(r, reports, today, worked).length, 0);
