// The standard day (issue 24, ADR 0004 and 0012): an assignment's usual intervals, offered in the
// day view as a suggestion for a workday that has no time yet.
import { type FreeDays, isDayOff } from './helgdagar.ts';
import { weekStatus } from './lasning.ts';
import { isWithinAssignment } from './norm.ts';
import { atLocalTime, clockToMinutes, isoWeekOf } from './tid.ts';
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

/** The passes that count on the date, by assignment in their order (see standardDaySuggestion). */
const passesOnDate = (input: SuggestionInput) => {
	const { date } = input;
	if (date > input.today || input.paused || input.entries.length > 0) return [];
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
export const standardDaySuggestion = (input: SuggestionInput): SuggestedInterval[] =>
	passesOnDate(input).flatMap(({ assignment, passes, pauses }) =>
		passes.flatMap((pass) =>
			cutOut(pass, pauses).map((part) => ({
				assignmentId: assignment.id,
				codeId: pass.codeId,
				start: atLocalTime(input.date, part.start),
				end: atLocalTime(input.date, part.end)
			}))
		)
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
