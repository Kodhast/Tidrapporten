// The standard day (issue 24, ADR 0004 and 0012): an assignment's usual intervals, offered in the
// day view as a suggestion for a workday that has no time yet.
import { type FreeDays, isDayOff } from './helgdagar.ts';
import { gapsOnDay, intervalSpans, splitByDay, type Span } from './intervall.ts';
import { weekStatus } from './lasning.ts';
import { isWithinAssignment } from './norm.ts';
import { addDays, atLocalTime, clockToMinutes, isoWeekOf } from './tid.ts';
import type {
	Assignment,
	Entry,
	Id,
	IsoDate,
	Report,
	StandardDaySlot,
	Minutes,
	TimeCode,
	UtcMillis
} from './types.ts';

const MINUTE = 60_000;

export interface SuggestedInterval {
	assignmentId: Id;
	codeId: Id;
	start: UtcMillis;
	end: UtcMillis;
}

export interface SuggestionInput {
	date: IsoDate;
	today: IsoDate;
	assignments: readonly Assignment[];
	/** Each assignment's codes, archived ones too, by assignment id. */
	codes: Readonly<Record<Id, readonly TimeCode[]>>;
	/** The entries on the day, absence included. */
	entries: readonly Entry[];
	/** The day's gaps are marked as a pause. */
	paused: boolean;
	freeDays: FreeDays;
	reports: readonly Report[];
}

/**
 * The passes that count on the date, by assignment in their order (see standardDaySuggestion). For
 * the rest of a begun day (issue 117) the day's entries and mark do not stop them.
 */
const passesOnDate = (input: SuggestionInput, rest = false) => {
	const { date } = input;
	if (date > input.today) return [];
	if (!rest && (input.paused || input.entries.length > 0)) return [];
	if (isDayOff(date, input.freeDays)) return [];
	const week = isoWeekOf(date);
	return input.assignments
		.filter((a) => !a.archived && isWithinAssignment(a, date))
		.filter((a) => weekStatus(input.reports, a.id, week) === 'open')
		.sort((a, b) => a.order - b.order)
		.map((a) => {
			const active = new Set((input.codes[a.id] ?? []).filter((c) => !c.archived).map((c) => c.id));
			return {
				assignment: a,
				passes: sortedSlots(a.standardDay).filter((s) => !isPause(s) && active.has(s.codeId)),
				pauses: a.standardDay.filter(isPause)
			};
		});
};

/**
 * The standard days of the assignments that are active on the date, in their order, as
 * intervals. Empty unless the date is a workday up to today with no entries and no pause mark.
 * An assignment whose week is sent or unlocked is left out, and so is a slot on an archived code.
 * An assignment's pauses are cut out of its passes (issue 104).
 */
export const standardDaySuggestion = (input: SuggestionInput, rest = false): SuggestedInterval[] =>
	passesOnDate(input, rest).flatMap(({ assignment, passes, pauses }) =>
		passes.flatMap((pass) =>
			cutOut(pass, pauses).map((part) => ({
				assignmentId: assignment.id,
				codeId: pass.codeId,
				start: atLocalTime(input.date, part.start),
				end: atLocalTime(input.date, part.end)
			}))
		)
	);

/** The shortest part of the standard day that the rest suggests (issue 117). */
export const SHORTEST_REST: Minutes = 15;

/**
 * What is left of the standard day on a begun day (issue 117): its passes, with their pauses cut
 * out as for an empty day, without the time the day's intervals already cover and, on a day marked
 * as paused, its gaps, which are pauses. Parts shorter than 15 minutes are left out. Empty for an
 * empty day (standardDaySuggestion offers the whole day), a day with whole-day absence, a day
 * whose time is already the standard day's or more, a day the running timer has reached (it may
 * be yesterday's, forgotten overnight), and the cases
 * standardDaySuggestion leaves out (free day, later than today, sent week, archived code).
 */
export const standardDayRest = (
	input: SuggestionInput & {
		/** The running timer's start; null when none runs. Its time is not on the day yet. */
		timerStart: UtcMillis | null;
	}
): SuggestedInterval[] => {
	const { date, entries } = input;
	if (entries.length === 0 || entries.some((e) => e.time.kind === 'allDay')) return [];
	if (input.timerStart !== null && input.timerStart < atLocalTime(addDays(date, 1), 0)) return [];
	const whole = standardDaySuggestion(input, true);
	const length = (spans: readonly Span[]) =>
		spans.reduce((sum, s) => sum + (s.end - s.start) / MINUTE, 0);
	const worked = intervalSpans(entries).flatMap((s) =>
		splitByDay(s).filter((p) => p.date === date)
	);
	if (length(worked) >= length(whole)) return [];
	const taken = [...worked, ...(input.paused ? gapsOnDay(entries, date) : [])];
	return whole.flatMap((part) =>
		subtract(part, taken)
			.filter((s) => s.end - s.start >= SHORTEST_REST * MINUTE)
			.map((s) => ({ ...part, start: s.start, end: s.end }))
	);
};

/** The parts of the span the others do not cover. */
const subtract = (span: Span, others: readonly Span[]): Span[] =>
	others.reduce<Span[]>(
		(parts, other) =>
			parts.flatMap((part) =>
				other.end <= part.start || part.end <= other.start
					? [part]
					: [
							{ start: part.start, end: other.start },
							{ start: other.end, end: part.end }
						].filter((p) => p.end > p.start)
			),
		[span]
	);

/**
 * The pauses of the suggested standard day, by start: each pause of an included assignment that
 * lies in one of its suggested passes, also at the pass's edge (issue 104).
 */
export const standardDayPauses = (input: SuggestionInput): { start: UtcMillis; end: UtcMillis }[] =>
	passesOnDate(input)
		.flatMap(({ passes, pauses }) =>
			pauses.filter((p) => passes.some((pass) => pass.start <= p.start && p.end <= pass.end))
		)
		.map((p) => ({ start: atLocalTime(input.date, p.start), end: atLocalTime(input.date, p.end) }))
		.sort((a, b) => a.start - b.start);

export const isPause = (slot: StandardDaySlot): boolean => slot.kind === 'pause';

interface Part {
	start: Minutes;
	end: Minutes;
}

/** The parts of a pass that are left when the pauses are cut out of it. */
const cutOut = (pass: StandardDaySlot, pauses: readonly StandardDaySlot[]): Part[] =>
	pauses.reduce<Part[]>(
		(parts, pause) => {
			const from = clockToMinutes(pause.start);
			const to = clockToMinutes(pause.end);
			return parts.flatMap((part) =>
				to <= part.start || part.end <= from
					? [part]
					: [
							{ start: part.start, end: from },
							{ start: to, end: part.end }
						].filter((p) => p.end > p.start)
			);
		},
		[{ start: clockToMinutes(pass.start), end: clockToMinutes(pass.end) }]
	);

/** By start; a pass before a pause that starts with it. */
export const sortedSlots = (slots: readonly StandardDaySlot[]): StandardDaySlot[] =>
	[...slots].sort(
		(a, b) => a.start.localeCompare(b.start) || Number(isPause(a)) - Number(isPause(b))
	);

export type SlotProblem = 'order' | 'overlap' | 'outside';

/**
 * What is wrong with a slot among the others: it must end after it starts, within the day, and
 * must not overlap another slot of its kind. A pause must lie within a pass. Null when it is fine.
 */
export const slotProblem = (
	slot: StandardDaySlot,
	others: readonly StandardDaySlot[]
): SlotProblem | null => {
	const start = clockToMinutes(slot.start);
	const end = clockToMinutes(slot.end);
	if (end <= start) return 'order';
	const pause = isPause(slot);
	const overlaps = others.some(
		(o) => isPause(o) === pause && clockToMinutes(o.start) < end && start < clockToMinutes(o.end)
	);
	if (overlaps) return 'overlap';
	const inPass = others.some(
		(o) => !isPause(o) && clockToMinutes(o.start) <= start && end <= clockToMinutes(o.end)
	);
	return pause && !inPass ? 'outside' : null;
};

/** Each slot's problem among the others, in the order of `slots`. */
export const slotProblems = (slots: readonly StandardDaySlot[]): (SlotProblem | null)[] =>
	slots.map((slot, i) =>
		slotProblem(
			slot,
			slots.filter((_, j) => j !== i)
		)
	);
