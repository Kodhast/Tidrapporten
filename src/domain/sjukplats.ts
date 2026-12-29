// What a new, changed or deleted sick leave does to other absence on its days, such as vacation
// (ADR 0027): the absence makes room for the sick time, and fills the day again when there is less of
// it. The day's time in all, and so the flex, stays as it was. Worked time is never touched.
import { datesOfEntry } from './lasning.ts';
import { normMinutes } from './norm.ts';
import { timeOn } from './sjuk.ts';
import {
	absenceIndex,
	coversDate,
	entriesOn,
	inLeaveScope,
	lengthOf,
	storedOnly,
	type EntryChange,
	type SickLeaveContext
} from './sjukskrivning.ts';
import type { AbsenceType, Entry, IsoDate, Minutes, SickLeave } from './types.ts';

/** A day whose other absence a sick leave's change moves. */
export interface LeaveEffect {
	date: IsoDate;
	/** The day's sick time after the change. */
	sick: Minutes;
	/** The absence on the day, on any of the scope's assignments. */
	entries: Entry[];
	/** Those of them that change. */
	changes: EntryChange[];
}

export interface LeaveEffects {
	/** Days that had no sick time from the leave and get some: the owner chooses for each. */
	conflicts: LeaveEffect[];
	/** Days that had sick time from the leave beside the absence, and get more or less of it. */
	adjusted: LeaveEffect[];
}

/** What an absence is after the effect: its minutes, a whole day as its norm; 0 when it goes. */
export const lengthAfter = (
	effect: LeaveEffect,
	entry: Entry,
	context: SickLeaveContext
): Minutes => {
	const change = effect.changes.find(([was]) => was.id === entry.id);
	const is = change ? change[1] : entry;
	return is ? Math.floor(lengthOf([is], context)) : 0;
};

/**
 * The days, by date, where the change of a leave (`before` null: new, `after` null: deleted) moves
 * other absence:
 *
 * - More sick time shortens the absence by as much as the day has no room for. What becomes nothing
 *   goes, as on a day that is sick as a whole.
 * - Less sick time lengthens absence without clock times by as much, on a day that was full.
 *
 * Whole-day absence on a day that already had sick time was put there instead of it and stays.
 * Absence that counts as worked, such as training, is worked time. An interval over midnight belongs
 * to the day it starts, and is not cut but goes.
 */
export const leaveEffects = (
	before: SickLeave | null,
	after: SickLeave | null,
	entries: readonly Entry[],
	absenceTypes: readonly AbsenceType[],
	context: SickLeaveContext
): LeaveEffects => {
	const { assignments, freeDays } = context;
	const leave = after ?? before;
	const effects: LeaveEffects = { conflicts: [], adjusted: [] };
	if (!leave) return effects;
	const stored = storedOnly(entries);
	const worked = new Set(absenceTypes.filter((t) => t.counting === 'worked').map((t) => t.id));
	const scope = assignments.filter((a) => inLeaveScope(leave, a));
	const byDate = new Map<IsoDate, Entry[]>();
	for (const entry of stored) {
		if (entry.subject.kind !== 'absence' || !scope.some((a) => a.id === entry.assignmentId))
			continue;
		const type = entry.subject.absenceTypeId;
		if (type === leave.absenceTypeId || worked.has(type)) continue;
		const date = datesOfEntry(entry)[0]!;
		if (![before, after].some((l) => l && coversDate(l, date))) continue;
		byDate.set(date, [...(byDate.get(date) ?? []), entry]);
	}
	const absences = absenceIndex(stored);
	for (const [date, others] of [...byDate].sort(([a], [b]) => a.localeCompare(b))) {
		const rest = absences.on(date).filter((e) => !others.includes(e));
		const sickOf = (l: SickLeave | null) =>
			l && coversDate(l, date) ? entriesOn(l, date, context, rest) : [];
		const [was, is] = [sickOf(before), sickOf(after)];
		const [sickWas, sick] = [lengthOf(was, context), lengthOf(is, context)];
		if (sick === sickWas) continue;
		if (sickWas > 0 && others.some((e) => e.time.kind === 'allDay')) continue;
		const sum = (of: (assignment: (typeof scope)[number]) => Minutes) =>
			scope.reduce((total, a) => total + of(a), 0);
		const norm = sum((a) => normMinutes(a, date, freeDays));
		const room = norm - sum((a) => timeOn(a, stored, date, freeDays)) - sickWas;
		/** How much more sick time the assignment gets. */
		const moreOn = (id: string) => {
			const on = (list: readonly Entry[]) =>
				lengthOf(
					list.filter((e) => e.assignmentId === id),
					context
				);
			return on(is) - on(was);
		};
		const lengths =
			sick > sickWas
				? shortened(
						others,
						sick >= norm ? Infinity : sick - sickWas - Math.max(0, room),
						moreOn,
						context
					)
				: room <= 0
					? lengthened(others, sickWas - sick, (id) => -moreOn(id), context)
					: null;
		if (!lengths) continue;
		const changes = others.flatMap((entry, i): EntryChange[] => {
			const minutes = Math.floor(lengths[i]!);
			if (lengths[i] === lengthOf([entry], context)) return [];
			if (minutes <= 0 || datesOfEntry(entry).length > 1) return [[entry, null]];
			const own = scope.find((a) => a.id === entry.assignmentId)!;
			const whole = sick === 0 && minutes === normMinutes(own, date, freeDays);
			return [
				[
					entry,
					{
						...entry,
						time: whole ? { kind: 'allDay', date } : { kind: 'duration', date, minutes }
					}
				]
			];
		});
		if (changes.length === 0) continue;
		(sickWas === 0 ? effects.conflicts : effects.adjusted).push({
			date,
			sick,
			entries: others,
			changes
		});
	}
	return effects;
};

/**
 * The absences' lengths when `less` of them goes: first on each assignment what its own sick time
 * takes, then wherever there is absence left.
 */
const shortened = (
	others: readonly Entry[],
	less: Minutes,
	moreOn: (assignmentId: string) => Minutes,
	context: SickLeaveContext
): Minutes[] => {
	const lengths = others.map((e) => lengthOf([e], context));
	const own = new Map(others.map((e) => [e.assignmentId, Math.max(0, moreOn(e.assignmentId))]));
	let left = Math.max(0, less);
	others.forEach((e, i) => {
		const cut = Math.min(lengths[i]!, own.get(e.assignmentId)!, left);
		lengths[i]! -= cut;
		own.set(e.assignmentId, own.get(e.assignmentId)! - cut);
		left -= cut;
	});
	return lengths.map((length) => {
		const cut = Math.min(length, left);
		left -= cut;
		return length - cut;
	});
};

/**
 * The absences' lengths when they fill `more`: the first without clock times on each assignment what
 * its own sick time leaves, and the first of all the rest. Null when none is without clock times.
 */
const lengthened = (
	others: readonly Entry[],
	more: Minutes,
	lessOn: (assignmentId: string) => Minutes,
	context: SickLeaveContext
): Minutes[] | null => {
	const firsts = others.flatMap((e, i) =>
		e.time.kind === 'duration' &&
		others.findIndex((o) => o.assignmentId === e.assignmentId && o.time.kind === 'duration') === i
			? [i]
			: []
	);
	if (firsts.length === 0) return null;
	const lengths = others.map((e) => lengthOf([e], context));
	let left = more;
	for (const i of firsts) {
		const add = Math.min(Math.max(0, lessOn(others[i]!.assignmentId)), left);
		lengths[i]! += add;
		left -= add;
	}
	lengths[firsts[0]!]! += left;
	return lengths;
};
