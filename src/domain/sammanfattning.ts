// The week's summary for the time reporting (issue 141): every receiver's transcript of a week on
// one page, a row at a time to the clipboard, and the week to open when a week has ended.
import { formatHours } from './installningar.ts';
import { addDays, daysOfWeek, startOfDay, weekday } from './tid.ts';
import type { IsoDate, IsoWeek, Minutes, LegacyReportLine, UtcMillis } from './types.ts';
import type { AssignmentWeek, WeekView } from './vecka.ts';

/**
 * The days a transcript shows, Monday = 0: Monday to Friday, and Saturday and Sunday too when any
 * line has time on them.
 */
export const transcriptDays = (lines: readonly LegacyReportLine[]): number[] =>
	lines.some((l) => l.minutesPerDay[5]! + l.minutesPerDay[6]! > 0)
		? [0, 1, 2, 3, 4, 5, 6]
		: [0, 1, 2, 3, 4];

/**
 * A line's hours on `days` with a tab between them, to paste into a row of the receiver's own
 * system: `6\t8\t8\t6,5\t8`. A day without time is `0`, so that every day keeps its column.
 */
export const rowClipboardText = (line: LegacyReportLine, days: readonly number[]): string =>
	days.map((d) => formatHours(line.minutesPerDay[d]!)).join('\t');

/** The assignments with something to report: time in the week, or a stored report. */
export const summaryAssignments = (view: WeekView): AssignmentWeek[] =>
	view.perAssignment.filter((a) => a.hasTime || a.receivers.some((r) => r.report !== null));

/**
 * The week's reported time: per assignment with time, what goes to its first receiver, which the
 * flex counts against (ADR 0012).
 */
export const reportedMinutes = (view: WeekView): Minutes =>
	view.perAssignment
		.filter((a) => a.hasTime)
		.reduce((sum, a) => sum + (a.receivers[0]?.minutes ?? 0), 0);

/**
 * The moment the flex balance after `week` is counted at: the end of the week, or now while the
 * week is still running.
 */
export const balanceMoment = (week: IsoWeek, now: UtcMillis): UtcMillis => {
	const end = startOfDay(addDays(daysOfWeek(week)[0]!, 7)) - 1;
	return Math.min(now, end);
};

/**
 * Whether the Veckan tab looks at the week before first: on Monday and Tuesday, when the week that
 * has just ended is the one to report.
 */
export const checksPreviousWeek = (today: IsoDate): boolean => weekday(today) <= 2;
