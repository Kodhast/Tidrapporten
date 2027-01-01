// Going home sick (issue 187, ADR 0025): how much of the day's norm is left, and the sick time in
// minutes that fills it, shared over the employer's assignments.
import { absenceAssignments } from './dag.ts';
import { timeByDay } from './flex.ts';
import type { FreeDays } from './helgdagar.ts';
import { normMinutes, QUARTER } from './norm.ts';
import type { Assignment, Entry, Id, IsoDate, Minutes } from './types.ts';

/** The id of the sickness absence type every account starts with (`DEFAULT_ABSENCE_TYPES`). */
export const SICK_TYPE_ID: Id = 'sjukdom';

/**
 * The assignments a day's absence belongs to together: the employer's that are not archived when
 * absence is on the employment (`employment`, ADR 0024), else the chosen one alone. The chosen
 * one is always there, also archived while its timer runs.
 */
export const employedTogether = (
	chosen: Assignment,
	employment: readonly Assignment[] | undefined
): readonly Assignment[] =>
	employment === undefined || chosen.employerId === null
		? [chosen]
		: employment.filter(
				(a) => a.id === chosen.id || (!a.archived && a.employerId === chosen.employerId)
			);

/**
 * What is left of the day's norm over the assignments: their norm less every kind of time already
 * on the day, also absence that counts nothing for flex, so that no hour is filled twice.
 */
export const restOfDay = (
	assignments: readonly Assignment[],
	entries: readonly Entry[],
	date: IsoDate,
	freeDays: FreeDays
): Minutes => {
	const left = assignments.reduce(
		(sum, a) => sum + normMinutes(a, date, freeDays) - timeOn(a, entries, date, freeDays),
		0
	);
	return Math.max(0, left);
};

/**
 * The minutes shared by the norms in whole quarters; what is left over goes to the one with the
 * largest norm, the first of equals (ADR 0025). All to the first when none has a norm.
 */
export const shareByNorm = (minutes: Minutes, norms: readonly Minutes[]): Minutes[] => {
	const total = norms.reduce((sum, n) => sum + n, 0);
	const shares = norms.map((n) =>
		total === 0 ? 0 : Math.floor((minutes * n) / total / QUARTER) * QUARTER
	);
	const largest = norms.indexOf(Math.max(...norms));
	shares[largest]! += minutes - shares.reduce((sum, s) => sum + s, 0);
	return shares;
};

/**
 * The minutes shared as shareByNorm does it, but none gets more than it has left while another has
 * room: what is over goes on to the next. What no one has room for stays with the largest.
 */
export const shareWithin = (minutes: Minutes, rests: readonly Minutes[]): Minutes[] => {
	const shares = shareByNorm(minutes, rests);
	const largest = rests.indexOf(Math.max(...rests));
	let over = Math.max(0, shares[largest]! - rests[largest]!);
	rests.forEach((rest, i) => {
		const moved = Math.min(over, Math.max(0, rest - shares[i]!));
		shares[i]! += moved;
		shares[largest]! -= moved;
		over -= moved;
	});
	return shares;
};

export interface MinutesInput {
	/** What each entry says besides its assignment and time. */
	template: Pick<Entry, 'subject' | 'note'>;
	minutes: Minutes;
	chosen: Assignment;
	/** `employedTogether`: the assignments the time is shared over. */
	assignments: readonly Assignment[];
	/** What the day already has. */
	entries: readonly Entry[];
	date: IsoDate;
	freeDays: FreeDays;
	newId: () => Id;
	/** Shares by what each has left of its norm instead of by the norms, so that none goes over it. */
	byRest?: boolean;
}

/** The time on the assignment's day, of every kind, also absence that counts nothing for flex. */
export const timeOn = (
	assignment: Assignment,
	entries: readonly Entry[],
	date: IsoDate,
	freeDays: FreeDays
): Minutes =>
	[
		...(timeByDay(assignment, entries, freeDays, new Map()).get(date)?.bySubject.values() ?? [])
	].reduce((sum, time) => sum + time.clocked + time.wholeDay, 0);

/**
 * The day's absence in minutes as entries, one per assignment that gets a part. An assignment whose
 * own norm is already filled, as by a whole day of vacation, gets none while another has some left.
 */
export const absenceInMinutes = ({
	template,
	minutes,
	chosen,
	assignments,
	entries,
	date,
	freeDays,
	newId,
	byRest = false
}: MinutesInput): Entry[] => {
	const all = absenceAssignments(assignments, chosen, date, freeDays);
	const open = all.filter((a) => restOfDay([a], entries, date, freeDays) > 0);
	const targets = open.length > 0 ? open : all;
	const rests = targets.map((a) => restOfDay([a], entries, date, freeDays));
	const shares =
		byRest && open.length > 0
			? shareWithin(minutes, rests)
			: shareByNorm(
					minutes,
					targets.map((a) => normMinutes(a, date, freeDays))
				);
	return targets.flatMap((a, i) =>
		shares[i]! > 0
			? [
					{
						...template,
						id: newId(),
						assignmentId: a.id,
						time: { kind: 'duration' as const, date, minutes: shares[i]! }
					}
				]
			: []
	);
};
