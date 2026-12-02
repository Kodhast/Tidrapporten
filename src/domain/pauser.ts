// A day's pauses (ADR 0022): pauses of their own with start, end and kind, and the old mark per day
// (ADR 0012), which still makes all of a day's gaps pauses when the day has no pause of its own.
import { clipToDay, gapsOnDay, subtract, type Span } from './intervall.ts';
import type { Break, BreakKind, Entry, IsoDate, UtcMillis } from './types.ts';

const MINUTE = 60_000;

/** What a day's pauses are read from: the pauses of their own around it and the day's old mark. */
export interface DayPauses {
	breaks: readonly Break[];
	/** The day has the old mark (`pauses/{datum}`). */
	marked: boolean;
}

export const NO_PAUSES: DayPauses = { breaks: [], marked: false };

/** The pauses that touch the local day, by start. */
export const breaksOnDay = (breaks: readonly Break[], date: IsoDate): Break[] =>
	breaks.filter((b) => clipToDay(b, date) !== undefined).sort((a, b) => a.start - b.start);

/**
 * Whether the day's pauses are its old mark: it has the mark and no pause of its own. A pause of
 * its own on the day makes the mark count for nothing (ADR 0022).
 */
export const isMarkedDay = (pauses: DayPauses, date: IsoDate): boolean =>
	pauses.marked && breaksOnDay(pauses.breaks, date).length === 0;

/**
 * The day's pauses as spans on the day: on a marked day its gaps, else its pauses of their own
 * cut at midnight. Used where time that is a pause is not to be suggested or warned of.
 */
export const pauseSpans = (entries: readonly Entry[], pauses: DayPauses, date: IsoDate): Span[] =>
	isMarkedDay(pauses, date)
		? gapsOnDay(entries, date)
		: breaksOnDay(pauses.breaks, date).flatMap((b) => clipToDay(b, date) ?? []);

/** The day's gaps less the time its pauses cover: what is left warns. */
export const openGaps = (entries: readonly Entry[], pauses: DayPauses, date: IsoDate): Span[] => {
	const covered = pauseSpans(entries, pauses, date);
	return gapsOnDay(entries, date).flatMap((gap) => subtract(gap, covered));
};

/** The id of the pause the timer writes when its pause begins at `start`, as for its intervals. */
export const timerBreakId = (start: UtcMillis): string => `timer-${start}`;

/**
 * The pause of its own the timer is in: the one that ends where the timer starts again (a pause
 * with an end, issue 95). Null for an open pause, which has no post until it ends.
 */
export const timerBreak = (timerStart: UtcMillis, breaks: readonly Break[]): Break | null =>
	breaks.find((b) => b.end === timerStart) ?? null;

export const BREAK_NAMES: Record<BreakKind, string> = {
	lunch: 'Lunch',
	errand: 'Ärende',
	other: 'Paus'
};

/** The first pause other than `exceptId` that overlaps the span, for the sheet's check. */
export const overlappingBreak = (
	breaks: readonly Break[],
	span: Span,
	exceptId: string | null
): Break | null =>
	breaks.find((b) => b.id !== exceptId && b.start < span.end && span.start < b.end) ?? null;

/** The longest a pause can be, as an interval (ADR 0022). */
export const MAX_BREAK = 24 * 60 * MINUTE;

/**
 * The day's old mark for a pause written on it (ADR 0022), or null without one: on a day whose
 * pauses it still is, its gaps other than `except` (the one being changed), which become pauses
 * of their own as the mark goes.
 */
export const markedDay = (
	entries: readonly Entry[],
	pauses: DayPauses,
	date: IsoDate,
	except: Span | null
): { date: IsoDate; gaps: Span[] } | null => {
	if (!pauses.marked) return null;
	if (!isMarkedDay(pauses, date)) return { date, gaps: [] };
	const same = (gap: Span) =>
		except !== null && gap.start === except.start && gap.end === except.end;
	return { date, gaps: gapsOnDay(entries, date).filter((gap) => !same(gap)) };
};
