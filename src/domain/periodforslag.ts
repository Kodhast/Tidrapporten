// The suggested report to a receiver for a period (ADR 0024, skill tidsregler): the time of every
// assignment in the receiver's scope on the receiver's rows, day by day, and the cells the owner
// changed by hand on top of it.
import type { DayTime, SubjectTime } from './flex.ts';
import type { FreeDays } from './helgdagar.ts';
import { normMinutes, roundToQuarter } from './norm.ts';
import { periodsNorm } from './perioder.ts';
import { periodDates } from './rapportperiod.ts';
import type {
	Assignment,
	Employer,
	Id,
	IsoDate,
	Minutes,
	Receiver,
	ReceiverScope,
	Report,
	ReportLine,
	ReportOverride,
	ReportSnapshot,
	SuggestionMode,
	UtcMillis
} from './types.ts';
import { suggestDay } from './veckoforslag.ts';

/** Whether the receiver gets the assignment's time. */
export const inScope = (
	scope: ReceiverScope,
	assignment: Pick<Assignment, 'id' | 'employerId' | 'customerId'>
): boolean =>
	scope.kind === 'employer'
		? assignment.employerId === scope.id
		: scope.kind === 'customer'
			? assignment.customerId === scope.id
			: assignment.id === scope.id;

/** The assignments whose time the receiver gets, in their order. */
export const scopeAssignments = (
	scope: ReceiverScope,
	assignments: readonly Assignment[]
): Assignment[] =>
	assignments
		.filter((a) => inScope(scope, a))
		.sort((a, b) => a.order - b.order || a.id.localeCompare(b.id));

/** One assignment's minutes in one cell: a row and a day. */
export interface CellPart {
	rowId: Id;
	date: IsoDate;
	assignmentId: Id;
	minutes: Minutes;
}

export interface PeriodSuggestionInput {
	receiver: Receiver;
	from: IsoDate;
	to: IsoDate;
	assignments: readonly Assignment[];
	/** The employers; the receiver's own gives the employment's norm (ADR 0021). */
	employers: readonly Employer[];
	/** Each assignment's time per day (timeByDay), by assignment id. */
	days: ReadonlyMap<Id, ReadonlyMap<IsoDate, DayTime>>;
	freeDays: FreeDays;
	mode?: SuggestionMode;
}

export interface PeriodSuggestion {
	dates: IsoDate[];
	/** The assignments in the receiver's scope, in their order. */
	assignments: Assignment[];
	parts: CellPart[];
	/** Time codes and absence types with time but no row at the receiver; not reported. */
	unmapped: Id[];
	/** Actual time in the scope for the period. */
	actual: Minutes;
	/** The scope's norm for the period. */
	norm: Minutes;
}

const SEPARATOR = '|';

/**
 * The period's suggestion. Each day is taken as a whole over the scope: every assignment's time
 * per time code and absence type is rounded to quarters and, when the mode fills the norm, made
 * to equal the day's target by changing the codes with the most time. The target is the sum of the
 * assignments' norms that day. To the employer it is at least the day's time, up to the
 * employment's norm: internal time has no norm of its own and would otherwise give way or not be
 * reported. Then each code and absence type goes to its row.
 */
export const suggestPeriod = ({
	receiver,
	from,
	to,
	assignments,
	employers,
	days,
	freeDays,
	mode = receiver.suggestionMode
}: PeriodSuggestionInput): PeriodSuggestion => {
	const scope = scopeAssignments(receiver.scope, assignments);
	const employer =
		receiver.scope.kind === 'employer'
			? employers.find((e) => e.id === receiver.scope.id)
			: undefined;
	const dates = periodDates(from, to);
	const parts: CellPart[] = [];
	const unmapped = new Set<Id>();
	let actual = 0;
	let norm = 0;
	for (const date of dates) {
		const day = new Map<Id, SubjectTime>();
		let dayNorm = 0;
		for (const assignment of scope) {
			dayNorm += normMinutes(assignment, date, freeDays);
			const time = days.get(assignment.id)?.get(date);
			if (!time) continue;
			actual += time.actual;
			for (const [subject, minutes] of time.bySubject) {
				day.set(`${assignment.id}${SEPARATOR}${subject}`, minutes);
			}
		}
		norm += dayNorm;
		const time = [...day.values()].reduce((s, t) => s + t.wholeDay + roundToQuarter(t.clocked), 0);
		const employment = employer ? periodsNorm(employer, date, freeDays) : 0;
		const target = Math.max(dayNorm, Math.min(time, employment));
		for (const [key, minutes] of suggestDay(day, mode, target)) {
			if (minutes === 0) continue;
			const [assignmentId, subject] = key.split(SEPARATOR) as [Id, Id];
			const rowId = receiver.mapping[subject];
			if (rowId === undefined || !receiver.rows.some((row) => row.id === rowId)) {
				unmapped.add(subject);
				continue;
			}
			const part = parts.find(
				(p) => p.rowId === rowId && p.date === date && p.assignmentId === assignmentId
			);
			if (part) part.minutes += minutes;
			else parts.push({ rowId, date, assignmentId, minutes });
		}
	}
	return { dates, assignments: scope, parts, unmapped: [...unmapped].sort(), actual, norm };
};

/** The suggestion's minutes in a cell. */
export const suggestedMinutes = (suggestion: PeriodSuggestion, rowId: Id, date: IsoDate): Minutes =>
	suggestion.parts
		.filter((p) => p.rowId === rowId && p.date === date)
		.reduce((sum, p) => sum + p.minutes, 0);

/** A day holds at most 24 hours. */
const DAY_MINUTES = 24 * 60;

/**
 * The overrides with the cell set to `minutes`: the cell's override is replaced, and taken away
 * when the cell is back at the suggestion, so that it follows the suggestion again.
 */
export const setOverride = (
	overrides: readonly ReportOverride[],
	suggestion: PeriodSuggestion,
	rowId: Id,
	date: IsoDate,
	minutes: Minutes
): ReportOverride[] => {
	const rest = overrides.filter((o) => !(o.rowId === rowId && o.date === date));
	const value = Math.min(Math.max(0, Math.round(minutes)), DAY_MINUTES);
	return value === suggestedMinutes(suggestion, rowId, date)
		? rest
		: [...rest, { rowId, date, minutes: value }];
};

export interface PeriodReport {
	/** The rows with time, in the receiver's order; a row the receiver no longer has comes last. */
	lines: ReportLine[];
	/** Reported minutes per assignment in the scope, those without time included. */
	byAssignment: Record<Id, Minutes>;
}

/**
 * Whose minutes a hand-changed cell is. More time goes to the assignment with the most time in
 * the cell, or with the most on the row in the period when the cell is empty, or else to the
 * first assignment in the scope. Less time comes off the assignment with the most in the cell
 * first, then the next.
 */
const changeCell = (
	suggestion: PeriodSuggestion,
	parts: CellPart[],
	override: ReportOverride
): void => {
	const order = new Map(suggestion.assignments.map((a, i) => [a.id, i]));
	const rank = (id: Id) => order.get(id) ?? Number.MAX_SAFE_INTEGER;
	const cell = parts
		.filter((p) => p.rowId === override.rowId && p.date === override.date)
		.sort((a, b) => b.minutes - a.minutes || rank(a.assignmentId) - rank(b.assignmentId));
	let diff = override.minutes - cell.reduce((sum, p) => sum + p.minutes, 0);
	if (diff > 0) {
		let target = cell[0];
		if (!target) {
			const onRow = new Map<Id, Minutes>();
			for (const p of parts) {
				if (p.rowId === override.rowId)
					onRow.set(p.assignmentId, (onRow.get(p.assignmentId) ?? 0) + p.minutes);
			}
			const assignmentId =
				[...onRow].sort((a, b) => b[1] - a[1] || rank(a[0]) - rank(b[0]))[0]?.[0] ??
				suggestion.assignments[0]?.id;
			if (assignmentId === undefined) return;
			target = { rowId: override.rowId, date: override.date, assignmentId, minutes: 0 };
			parts.push(target);
		}
		target.minutes += diff;
		return;
	}
	for (const part of cell) {
		if (diff === 0) break;
		const taken = Math.min(part.minutes, -diff);
		part.minutes -= taken;
		diff += taken;
	}
};

/**
 * The report as it would be sent: the suggestion with the hand-changed cells on top. An override
 * for a day outside the period does not count (the period's end may have moved since).
 */
export const periodReport = (
	suggestion: PeriodSuggestion,
	receiver: Receiver,
	overrides: readonly ReportOverride[]
): PeriodReport => {
	const parts = suggestion.parts.map((p) => ({ ...p }));
	for (const override of overrides) {
		if (suggestion.dates.includes(override.date)) changeCell(suggestion, parts, override);
	}
	const index = new Map(suggestion.dates.map((date, i) => [date, i]));
	const rows = new Map<Id, Minutes[]>();
	const byAssignment: Record<Id, Minutes> = Object.fromEntries(
		suggestion.assignments.map((a) => [a.id, 0])
	);
	for (const part of parts) {
		if (part.minutes === 0) continue;
		const row = rows.get(part.rowId) ?? suggestion.dates.map(() => 0);
		row[index.get(part.date)!]! += part.minutes;
		rows.set(part.rowId, row);
		byAssignment[part.assignmentId] = (byAssignment[part.assignmentId] ?? 0) + part.minutes;
	}
	const known = receiver.rows.map((row) => row.id);
	const ids = [
		...known.filter((id) => rows.has(id)),
		...[...rows.keys()].filter((id) => !known.includes(id)).sort()
	];
	return {
		lines: ids.map((rowId) => ({ rowId, minutesPerDay: rows.get(rowId)! })),
		byAssignment
	};
};

/** The id of a receiver's report for the period that starts on `from`. */
export const periodReportId = (receiverId: Id, from: IsoDate): Id => `${receiverId}_${from}`;

/** The draft of a period: the hand-changed cells only, since the rest follows the suggestion. */
export const draftReport = (
	receiver: Receiver,
	from: IsoDate,
	to: IsoDate,
	mode: SuggestionMode,
	overrides: readonly ReportOverride[]
): Report => ({
	id: periodReportId(receiver.id, from),
	receiverId: receiver.id,
	from,
	to,
	status: 'draft',
	mode,
	lines: [],
	overrides: overrides.filter((o) => o.date >= from && o.date <= to),
	byAssignment: null,
	snapshot: null,
	lastChangeId: null
});

/**
 * The report as it is sent: what is reported per row and per assignment, and a snapshot of the
 * names and the scope's actual time as they are now. `sentAt` is set by the server when it is
 * stored. A row taken off the receiver since the period was first sent keeps the name of
 * `earlier`, the unlocked report's snapshot.
 */
export const sentReport = (
	draft: Report,
	receiver: Receiver,
	suggestion: PeriodSuggestion,
	now: UtcMillis,
	earlier: ReportSnapshot | null = null
): Report => {
	const overrides = draft.overrides.filter((o) => suggestion.dates.includes(o.date));
	const { lines, byAssignment } = periodReport(suggestion, receiver, overrides);
	const snapshot: ReportSnapshot = {
		sentAt: now,
		receiverName: receiver.name,
		rowNames: Object.fromEntries(
			lines.map((l) => [
				l.rowId,
				receiver.rows.find((row) => row.id === l.rowId)?.name ??
					earlier?.rowNames[l.rowId] ??
					l.rowId
			])
		),
		assignmentNames: Object.fromEntries(suggestion.assignments.map((a) => [a.id, a.name])),
		actualMinutes: suggestion.actual
	};
	return { ...draft, status: 'sent', lines, overrides, byAssignment, snapshot };
};
