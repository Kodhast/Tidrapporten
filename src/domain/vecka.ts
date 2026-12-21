// The week and its reports (issue 20, mockup "Vecka", "Rapport" and "Avskrift"): the week's
// actual time, norm and flex, each receiver's report or suggestion, the changes Mats makes to a
// suggestion and the snapshot that is saved when a report is sent. The suggestion itself is
// veckoforslag.ts's, and flex is flex.ts's.
import { firstReceiver, timeByDay, weekFlex, type AbsenceCountings, type DayTime } from './flex.ts';
import type { FreeDays } from './helgdagar.ts';
import { formatHours } from './installningar.ts';
import { normMinutes } from './norm.ts';
import { addDays, clockOf, dateOf, dayMonth, daysOfWeek, isoWeekOf, weekday } from './tid.ts';
import type {
	AbsenceType,
	Assignment,
	Entry,
	Id,
	IsoDate,
	IsoWeek,
	Minutes,
	LegacyReceiver,
	LegacyReport,
	LegacyReportLine,
	LegacyReportSnapshot,
	TimeCode,
	UtcMillis
} from './types.ts';
import { suggestWeek } from './veckoforslag.ts';

export type DayMinutes = LegacyReportLine['minutesPerDay'];

export const noMinutes = (): DayMinutes => [0, 0, 0, 0, 0, 0, 0];

/** A report line of either format: per week or per period (ADR 0024). */
interface Line {
	minutesPerDay: readonly Minutes[];
}

export const lineMinutes = (line: Line): Minutes => line.minutesPerDay.reduce((a, b) => a + b, 0);

export const linesMinutes = (lines: readonly Line[]): Minutes =>
	lines.reduce((sum, line) => sum + lineMinutes(line), 0);

export interface WeekInput {
	week: IsoWeek;
	assignments: readonly Assignment[];
	/** Each assignment's receivers, by assignment id. */
	receivers: Readonly<Record<Id, readonly LegacyReceiver[]>>;
	/** The entries in and around the week; those outside it do not count. */
	entries: readonly Entry[];
	/** The week's reports. */
	reports: readonly LegacyReport[];
	freeDays: FreeDays;
	countings: AbsenceCountings;
	now: UtcMillis;
}

export interface ReceiverWeek {
	receiver: LegacyReceiver;
	/** The stored report, null when none is saved. */
	report: LegacyReport | null;
	/** The reported minutes of a sent or unlocked report, else the suggestion's. */
	minutes: Minutes;
	/** The report as it would be sent now: the stored one when sent or unlocked, else suggested. */
	lines: LegacyReportLine[];
	/** Internal codes and absence types with time that the receiver has no code for. */
	unmapped: Id[];
}

export interface AssignmentWeek {
	assignment: Assignment;
	days: Map<IsoDate, DayTime>;
	actual: Minutes;
	norm: Minutes;
	flex: Minutes;
	/** Any time in the week, komptid included: then every receiver needs a report. */
	hasTime: boolean;
	receivers: ReceiverWeek[];
}

export interface WeekView {
	actual: Minutes;
	norm: Minutes;
	flex: Minutes;
	/** Reports to send: receivers of an assignment with time whose report is not sent. */
	toSend: number;
	perAssignment: AssignmentWeek[];
}

/** Whether a stored report is the one to show rather than a suggestion. */
const isFixed = (report: LegacyReport | null): report is LegacyReport =>
	report?.status === 'sent' || report?.status === 'unlocked';

/** Why an assignment has no report to show: the internal one is not reported per assignment. */
export const noReceiversText = (assignment: Assignment): string =>
	assignment.internal
		? 'Intern tid hos arbetsgivaren rapporteras inte per uppdrag.'
		: 'Uppdraget har inga mottagare. Lägg till dem under Inställningar.';

/**
 * The week per assignment: the assignments that are not archived and run some day of the week, in
 * their order, and their receivers in the chain's order. An archived receiver shows only when it
 * has a report that week.
 */
export const weekView = (input: WeekInput): WeekView => {
	const { week, freeDays, countings, now } = input;
	const dates = daysOfWeek(week);
	const monday = dates[0]!;
	const sunday = dates[6]!;
	const perAssignment = input.assignments
		.filter(
			(a) => !a.archived && a.startDate <= sunday && (a.endDate === null || a.endDate >= monday)
		)
		.sort((a, b) => a.order - b.order)
		.map((assignment): AssignmentWeek => {
			const days = timeByDay(assignment, input.entries, freeDays, countings);
			const own = input.reports.filter((r) => r.assignmentId === assignment.id && r.week === week);
			const all = input.receivers[assignment.id] ?? [];
			const first = firstReceiver(all);
			const receivers = all
				.filter((r) => !r.archived || own.some((report) => report.receiverId === r.id))
				.sort((a, b) => a.position - b.position)
				.map((receiver): ReceiverWeek => {
					const report = own.find((r) => r.receiverId === receiver.id) ?? null;
					const suggestion = suggestWeek({ assignment, receiver, week, days, freeDays });
					const lines = isFixed(report) ? report.lines : suggestion.lines;
					return {
						receiver,
						report,
						minutes: linesMinutes(lines),
						lines,
						unmapped: suggestion.unmapped
					};
				});
			return {
				assignment,
				days,
				actual: dates.reduce((sum, d) => sum + (days.get(d)?.actual ?? 0), 0),
				norm: dates.reduce((sum, d) => sum + normMinutes(assignment, d, freeDays), 0),
				flex: weekFlex({
					assignment,
					week,
					days,
					freeDays,
					firstReport: own.find((r) => r.receiverId === first?.id),
					now
				}),
				hasTime: dates.some((d) => (days.get(d)?.bySubject.size ?? 0) > 0),
				receivers
			};
		});
	return {
		actual: perAssignment.reduce((sum, a) => sum + a.actual, 0),
		norm: perAssignment.reduce((sum, a) => sum + a.norm, 0),
		flex: perAssignment.reduce((sum, a) => sum + a.flex, 0),
		toSend: perAssignment
			.filter((a) => a.hasTime)
			.reduce((sum, a) => sum + a.receivers.filter((r) => r.report?.status !== 'sent').length, 0),
		perAssignment
	};
};

/**
 * Every code of the receiver in its order, with the minutes of `lines`; a code without time has
 * zeros, so that it can be raised. A line for a code the receiver no longer has comes last.
 */
export const editableLines = (
	receiver: LegacyReceiver,
	lines: readonly LegacyReportLine[]
): LegacyReportLine[] => {
	const known = new Set(receiver.codes.map((c) => c.id));
	return [
		...receiver.codes.map(
			(code) =>
				lines.find((l) => l.receiverCodeId === code.id) ?? {
					receiverCodeId: code.id,
					minutesPerDay: noMinutes()
				}
		),
		...lines.filter((l) => !known.has(l.receiverCodeId))
	].map((l) => ({ ...l, minutesPerDay: [...l.minutesPerDay] as DayMinutes }));
};

/** The lines worth storing: those with time. */
export const storedLines = (lines: readonly LegacyReportLine[]): LegacyReportLine[] =>
	lines.filter((l) => lineMinutes(l) > 0);

/** The index of the day with the most minutes, the first of equals. */
const fullestDay = (days: DayMinutes): number =>
	days.reduce((best, m, i) => (m > days[best]! ? i : best), 0);

/** A day holds at most 24 hours. */
const DAY_MINUTES = 24 * 60;

/**
 * A line changed to `minutes` for the week (the mockup's stepper per code and week). More time
 * goes to the code's fullest day, or the first workday when it has none, and to the next days
 * when a day is full; less time comes off the fullest day first, then the next. `workdays` are
 * the weekday indexes (0 = Monday) with a norm.
 */
export const changeWeek = (
	line: LegacyReportLine,
	minutes: Minutes,
	workdays: readonly number[]
): LegacyReportLine => {
	const days = [...line.minutesPerDay] as DayMinutes;
	const target = Math.min(Math.max(0, minutes), 7 * DAY_MINUTES);
	let diff = target - lineMinutes(line);
	if (diff > 0) {
		const all = [0, 1, 2, 3, 4, 5, 6];
		const order =
			lineMinutes(line) > 0 ? [fullestDay(days), ...workdays, ...all] : [...workdays, ...all];
		for (const day of order) {
			const added = Math.min(diff, DAY_MINUTES - days[day]!);
			days[day]! += added;
			diff -= added;
			if (diff === 0) break;
		}
	}
	while (diff < 0) {
		const day = fullestDay(days);
		const taken = Math.min(days[day]!, -diff);
		days[day]! -= taken;
		diff += taken;
	}
	return { ...line, minutesPerDay: days };
};

/** The weekday indexes (0 = Monday) where the assignment has a norm. */
export const workdaysOf = (assignment: Assignment, week: IsoWeek, freeDays: FreeDays): number[] =>
	daysOfWeek(week)
		.map((date, i) => (normMinutes(assignment, date, freeDays) > 0 ? i : -1))
		.filter((i) => i >= 0);

/** `Utveckling`, `Utveckling och Möten`, `Utveckling, Möten och Intern tid`. */
export const listNames = (names: readonly string[]): string =>
	names.length <= 1
		? (names[0] ?? '')
		: `${names.slice(0, -1).join(', ')} och ${names[names.length - 1]}`;

/** The names of the internal codes and absence types mapped to a receiver code, in that order. */
export const mappedFrom = (
	receiver: LegacyReceiver,
	receiverCodeId: Id,
	codes: readonly TimeCode[],
	absenceTypes: readonly AbsenceType[]
): string[] => {
	const names = [
		...[...codes].sort((a, b) => a.order - b.order),
		...[...absenceTypes].sort((a, b) => a.order - b.order)
	]
		.filter((s) => receiver.mapping[s.id] === receiverCodeId)
		.map((s) => s.name);
	return names;
};

/** The name of an internal code or absence type, or the id when it is gone. */
export const subjectName = (
	id: Id,
	codes: readonly TimeCode[],
	absenceTypes: readonly AbsenceType[]
): string =>
	codes.find((c) => c.id === id)?.name ?? absenceTypes.find((t) => t.id === id)?.name ?? id;

/**
 * The report as it is sent: its lines with time, and a snapshot of the names and the week's actual
 * time as they are now. `sentAt` is set by the server when it is stored. A code taken off the
 * receiver since the week was first sent keeps the name of `earlier`, the unlocked week's snapshot.
 */
export const sentReport = (
	report: Omit<LegacyReport, 'status' | 'snapshot'>,
	assignment: Assignment,
	receiver: LegacyReceiver,
	actualMinutes: Minutes,
	now: UtcMillis,
	earlier: LegacyReportSnapshot | null = null
): LegacyReport => {
	const lines = storedLines(report.lines);
	const snapshot: LegacyReportSnapshot = {
		sentAt: now,
		assignmentName: assignment.name,
		receiverName: receiver.name,
		codeNames: Object.fromEntries(
			lines.map((l) => [
				l.receiverCodeId,
				receiver.codes.find((c) => c.id === l.receiverCodeId)?.name ??
					earlier?.codeNames[l.receiverCodeId] ??
					l.receiverCodeId
			])
		),
		actualMinutes
	};
	return { ...report, lines, status: 'sent', snapshot };
};

/**
 * A receiver code's name: the snapshot's when the report is sent, else the receiver's, and for an
 * unlocked week the snapshot's when the code has been taken off the receiver.
 */
export const codeName = (
	receiver: LegacyReceiver,
	report: LegacyReport | null,
	receiverCodeId: Id
): string => {
	const snapshot = report?.snapshot?.codeNames[receiverCodeId];
	const current = receiver.codes.find((c) => c.id === receiverCodeId)?.name;
	return (
		(report?.status === 'sent' ? (snapshot ?? current) : (current ?? snapshot)) ?? receiverCodeId
	);
};

/** Hours with a decimal comma and the unit: 2070 → `34,5 h`. */
export const hoursLabel = (minutes: Minutes): string => `${formatHours(minutes)} h`;

const WEEKDAYS = ['mån', 'tis', 'ons', 'tor', 'fre', 'lör', 'sön'];

/**
 * `Vecka 47 · 16–22 nov`, `Vecka 49 · 30 nov–6 dec`; the year is added when it is not the year of
 * `today`: `Vecka 1 2027 · 4–10 jan`.
 */
export const weekLabel = (week: IsoWeek, today: IsoDate): string => {
	const dates = daysOfWeek(week);
	const [fromDay, fromMonth] = dayMonth(dates[0]!);
	const [toDay, toMonth] = dayMonth(dates[6]!);
	const year = week.slice(0, 4);
	const number = `Vecka ${Number(week.slice(6))}${year === today.slice(0, 4) ? '' : ` ${year}`}`;
	const span =
		fromMonth === toMonth
			? `${fromDay}–${toDay} ${toMonth}`
			: `${fromDay} ${fromMonth}–${toDay} ${toMonth}`;
	return `${number} · ${span}`;
};

/** The week `steps` weeks from `week`. */
export const otherWeek = (week: IsoWeek, steps: number): IsoWeek => {
	return isoWeekOf(addDays(daysOfWeek(week)[0]!, steps * 7));
};

/** `fre 20 nov 16:05`: when a report was sent, in Swedish time. */
export const sentLabel = (at: UtcMillis, withTime = false): string => {
	const date = dateOf(at);
	const weekdayName = WEEKDAYS[weekday(date) - 1]!;
	const [day, month] = dayMonth(date);
	return `${weekdayName} ${day} ${month}${withTime ? ` ${clockOf(at)}` : ''}`;
};
