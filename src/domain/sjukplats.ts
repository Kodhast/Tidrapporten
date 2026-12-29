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
 * Each assignment is looked at first, then the scope's day in all: work beyond the norm on one of
 * them takes from the absence on another.
 *
 * Whole-day absence on a day that already had sick time was put there instead of it and stays.
 * Absence that counts as worked, such as training, is worked time. An interval over midnight belongs
 * to the day it starts, and is not cut but goes.
 *
 * After `keepAfter`, absence that filled the day beside the leave's time and would go because the day becomes sick as a
 * whole is made a whole day instead, which goes before the sick time: a vacation months ahead is not
 * lost to a leave without an end.
 */
export const leaveEffects = (
	before: SickLeave | null,
	after: SickLeave | null,
	entries: readonly Entry[],
	absenceTypes: readonly AbsenceType[],
	context: SickLeaveContext,
	keepAfter: IsoDate | null = null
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
	for (const [date, all] of [...byDate].sort(([a], [b]) => a.localeCompare(b))) {
		/** The day's sick time from the leave when these absences are not there. */
		const sickOf = (l: SickLeave | null, without: readonly Entry[]) =>
			l && coversDate(l, date)
				? entriesOn(
						l,
						date,
						context,
						absences.on(date).filter((e) => !without.includes(e))
					)
				: [];
		const hadSick = sickOf(before, all).length > 0;
		const others = hadSick ? all.filter((e) => e.time.kind !== 'allDay') : all;
		if (others.length === 0) continue;
		const [was, is] = [sickOf(before, others), sickOf(after, others)];
		const [sickWas, sick] = [lengthOf(was, context), lengthOf(is, context)];
		if (sick === sickWas) continue;
		const days = scope.map((a) => {
			const on = (list: readonly Entry[]) =>
				lengthOf(
					list.filter((e) => e.assignmentId === a.id),
					context
				);
			const norm = normMinutes(a, date, freeDays);
			return {
				id: a.id,
				norm,
				/** What is left of the norm before the change; negative beyond it. */
				room: norm - timeOn(a, stored, date, freeDays) - on(was),
				more: on(is) - on(was)
			};
		});
		// An assignment with whole-day absence that stays has no sick time to fill it.
		const taken = days.filter((d) =>
			all.some((e) => !others.includes(e) && e.assignmentId === d.id)
		);
		const norm = total(days, (d) => d.norm) - total(taken, (d) => d.norm);
		const whole = sick >= norm;
		const lengths = others.map((e) => lengthOf([e], context));
		if (whole) lengths.fill(0);
		else if (sick > sickWas) shorten(lengths, others, days);
		else lengthen(lengths, others, days);
		const kept = new Set<string>();
		const changes = others.flatMap((entry, i): EntryChange[] => {
			if (lengths[i] === lengthOf([entry], context)) return [];
			const own = days.find((d) => d.id === entry.assignmentId)!;
			const allDay = { ...entry, time: { kind: 'allDay' as const, date } };
			if (
				whole &&
				hadSick &&
				own.room <= 0 &&
				keepAfter !== null &&
				date > keepAfter &&
				!kept.has(own.id)
			) {
				kept.add(own.id);
				return [[entry, allDay]];
			}
			const minutes = Math.floor(lengths[i]!);
			if (minutes <= 0 || datesOfEntry(entry).length > 1) return [[entry, null]];
			if (sick === 0 && minutes === own.norm) return [[entry, allDay]];
			return [[entry, { ...entry, time: { kind: 'duration', date, minutes } }]];
		});
		if (changes.length === 0) continue;
		(hadSick ? effects.adjusted : effects.conflicts).push({
			date,
			sick: kept.size > 0 ? 0 : sick,
			entries: others,
			changes
		});
	}
	return effects;
};

/** An assignment's day in the change. */
interface AssignmentDay {
	id: string;
	norm: Minutes;
	room: Minutes;
	/** How much more sick time it gets; negative for less. */
	more: Minutes;
}

const total = (days: readonly AssignmentDay[], of: (day: AssignmentDay) => Minutes): Minutes =>
	days.reduce((sum, day) => sum + of(day), 0);

/** Cuts the absences by the sick time that has no room: on its own assignment, then on any. */
const shorten = (
	lengths: Minutes[],
	others: readonly Entry[],
	days: readonly AssignmentDay[]
): void => {
	const cut = (less: Minutes, on: (entry: Entry) => boolean) => {
		let left = less;
		others.forEach((entry, i) => {
			if (!on(entry) || left <= 0) return;
			const part = Math.min(lengths[i]!, left);
			lengths[i]! -= part;
			left -= part;
		});
		return less - Math.max(0, left);
	};
	const done = total(days, (d) =>
		cut(Math.max(0, d.more - Math.max(0, d.room)), (e) => e.assignmentId === d.id)
	);
	const less =
		total(days, (d) => d.more) -
		Math.max(
			0,
			total(days, (d) => d.room)
		);
	cut(Math.max(0, less - done), () => true);
};

/**
 * Fills what the sick time leaves: on each assignment whose day was full, then, when the day was
 * full in all, on the others as far as their norms go. Only absence without clock times grows.
 */
const lengthen = (
	lengths: Minutes[],
	others: readonly Entry[],
	days: readonly AssignmentDay[]
): void => {
	const grow = (day: AssignmentDay, more: Minutes) => {
		const i = others.findIndex((e) => e.assignmentId === day.id && e.time.kind === 'duration');
		if (i < 0 || more <= 0) return 0;
		lengths[i]! += more;
		return more;
	};
	const grown = days.map((d) => (d.room <= 0 ? grow(d, -d.more) : 0));
	if (total(days, (d) => d.room) > 0) return;
	let left = -total(days, (d) => d.more) - grown.reduce((sum, m) => sum + m, 0);
	days.forEach((d, i) => {
		left -= grow(d, Math.min(left, d.room - d.more - grown[i]!));
	});
};
