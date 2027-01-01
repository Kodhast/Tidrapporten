// The basis for a week (issue 25, interview #3 point 7): actual against reported time per
// receiver, the intervals day by day and the week's change log, for the screen and for printing.
import { dayRows, daySum, minutesLabel, spanLabel, type DayRow } from './dag.ts';
import { isClosed, spansOverlap } from './rapportperiod.ts';
import { daysOfWeek } from './tid.ts';
import type {
	ChangeAction,
	ChangeLogEntry,
	Entry,
	IsoDate,
	IsoWeek,
	Receiver,
	Report,
	Minutes,
	UtcMillis
} from './types.ts';
import { linesMinutes, sentLabel, type WeekView } from './vecka.ts';

export interface ReceiverBasis {
	key: string;
	assignmentName: string;
	receiverName: string;
	actual: Minutes;
	/** The minutes of a sent or unlocked report; null while it is not sent. */
	reported: Minutes | null;
	sentAt: UtcMillis | null;
	/** Unlocked after it was sent: its lines may still change before it is sent again. */
	unlocked: boolean;
	/** Reported minus actual; null while the report is not sent. */
	difference: Minutes | null;
}

/**
 * The receivers' sent and unlocked reports per period (ADR 0024) that share a day with the week,
 * in the receivers' order and then by day: the actual time is the one the report was sent with.
 * `label` names a period.
 */
export const periodBasis = (
	receivers: readonly Receiver[],
	reports: readonly Report[],
	week: IsoWeek,
	label: (from: IsoDate, to: IsoDate) => string
): ReceiverBasis[] => {
	const dates = daysOfWeek(week);
	const span = { from: dates[0]!, to: dates[6]! };
	return [...receivers]
		.sort((a, b) => a.order - b.order || a.id.localeCompare(b.id))
		.flatMap((receiver) =>
			reports
				.filter((r) => r.receiverId === receiver.id && isClosed(r) && spansOverlap(r, span))
				.sort((a, b) => a.from.localeCompare(b.from))
				.map((r): ReceiverBasis => {
					const reported = linesMinutes(r.lines);
					const actual = r.snapshot?.actualMinutes ?? 0;
					return {
						key: r.id,
						assignmentName: receiver.name,
						receiverName: label(r.from, r.to),
						actual,
						reported,
						sentAt: r.snapshot?.sentAt ?? null,
						unlocked: r.status === 'unlocked',
						difference: reported - actual
					};
				})
		);
};

/**
 * Every receiver of an assignment with time in the week, or with a stored report, in the week's
 * order. A suggestion is not reported time, so only a sent or unlocked report has a difference.
 */
export const receiverBasis = (view: WeekView): ReceiverBasis[] =>
	view.perAssignment.flatMap((a) =>
		a.receivers
			.filter((r) => a.hasTime || r.report !== null)
			.map((r): ReceiverBasis => {
				const fixed = r.report?.status === 'sent' || r.report?.status === 'unlocked';
				const reported = fixed ? linesMinutes(r.report!.lines) : null;
				return {
					key: `${a.assignment.id}_${r.receiver.id}`,
					assignmentName: a.assignment.name,
					receiverName: r.receiver.name,
					actual: a.actual,
					reported,
					sentAt: fixed ? (r.report!.snapshot?.sentAt ?? null) : null,
					unlocked: r.report?.status === 'unlocked',
					difference: reported === null ? null : reported - a.actual
				};
			})
	);

/**
 * The basis of an account with receivers per period (ADR 0024): its period reports, and the
 * weekly reports sent before the move, which stay as they were sent.
 */
export const movedBasis = (periods: readonly ReceiverBasis[], view: WeekView): ReceiverBasis[] => [
	...periods,
	...receiverBasis(view).filter((r) => r.reported !== null)
];

export interface DayBasis {
	date: IsoDate;
	/** The day's intervals and whole-day absence, without the gaps. */
	rows: Exclude<DayRow, { kind: 'gap' | 'pause' }>[];
	/** The day's intervals, cut at midnight, and absence in minutes. */
	total: Minutes;
}

/** The days of the week that have any entry, Monday first. */
export const dayBasis = (entries: readonly Entry[], week: IsoWeek): DayBasis[] =>
	daysOfWeek(week).flatMap((date) => {
		const rows = dayRows(entries, date).filter(
			(r): r is DayBasis['rows'][number] => r.kind !== 'gap' && r.kind !== 'pause'
		);
		return rows.length === 0 ? [] : [{ date, rows, total: daySum(entries, date).total }];
	});

export type ChangeSubject = 'entry' | 'report' | 'assignment' | 'other';

/** What a log entry's path is about: `entries/…`, `reports/…`, `assignments/…`. */
export const changeSubject = (path: string): ChangeSubject => {
	const first = path.split('/')[0];
	if (first === 'entries') return 'entry';
	if (first === 'reports') return 'report';
	if (first === 'assignments') return 'assignment';
	return 'other';
};

const NOUNS: Record<ChangeSubject, string> = {
	entry: 'Tid',
	report: 'Rapport',
	assignment: 'Uppdrag',
	other: 'Inställning'
};

const VERBS: Record<ChangeAction, string> = {
	create: 'tillagd',
	update: 'ändrad',
	delete: 'raderad',
	send: 'skickad',
	unlock: 'upplåst',
	restore: 'återställd'
};

/** `Tid ändrad`, `Rapport skickad`. */
export const changeLabel = (log: Pick<ChangeLogEntry, 'path' | 'action'>): string => {
	const subject = changeSubject(log.path);
	const verb = VERBS[log.action];
	// "Uppdrag" is a neuter noun: "Uppdrag ändrat".
	return `${NOUNS[subject]} ${subject === 'assignment' ? verb.replace(/d$/, 't') : verb}`;
};

/** An entry's time in the log's detail: `mån 16 nov 12:45–17:00`, `mån 16 nov 5 h`. */
const entryTime = (entry: Entry): string =>
	entry.time.kind === 'interval'
		? `${sentLabel(entry.time.start)} ${spanLabel(entry.time)}`
		: `${sentLabel(Date.parse(`${entry.time.date}T12:00:00Z`))} ${
				entry.time.kind === 'allDay' ? 'hela dagen' : minutesLabel(entry.time.minutes)
			}`;

/**
 * An entry change as before → after: `mån 16 nov 12:45–17:00 → 12:45–17:15`. The day is said
 * once when it is the same. Null when neither side could be read.
 */
export const entryChangeDetail = (before: Entry | null, after: Entry | null): string | null => {
	if (before && after) {
		const from = entryTime(before);
		const to = entryTime(after);
		const day = from.split(' ').slice(0, 3).join(' ');
		return to.startsWith(`${day} `) ? `${from} → ${to.slice(day.length + 1)}` : `${from} → ${to}`;
	}
	const one = after ?? before;
	return one ? entryTime(one) : null;
};

/**
 * The week's log entries, oldest first: those of the week, and those of a period (ADR 0024) that
 * shares a day with it.
 */
export const weekChanges = (log: readonly ChangeLogEntry[], week: IsoWeek): ChangeLogEntry[] => {
	const dates = daysOfWeek(week);
	const span = { from: dates[0]!, to: dates[6]! };
	return log
		.filter(
			({ week: own, from, to }) =>
				own === week || (from !== undefined && to !== undefined && spansOverlap({ from, to }, span))
		)
		.sort((a, b) => a.at - b.at || a.id.localeCompare(b.id));
};
