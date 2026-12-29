// The list of sick leaves in Inställningar (issue 195): which are ongoing, ahead or ended, and the
// words for their days.
import { datesLabel } from './dag.ts';
import { plural } from './installningar.ts';
import { coversDate, gradeOn, leaveDay, sameScope, scopeOf, workdayNorm } from './sjukskrivning.ts';
import type { SickLeaveScope } from './sjukskrivning.ts';
import type { Assignment, Employer, IsoDate, SickLeave } from './types.ts';

/**
 * The scopes a sick leave can be on that day, in the owner's order: those of the assignments that
 * run then, also one that has ended since. One without a norm that day, such as an employer with only
 * its internal assignment left, has no days to be sick from. The first assignment speaks for it.
 */
export const scopesOn = (
	assignments: readonly Assignment[],
	date: IsoDate
): { scope: SickLeaveScope; first: Assignment }[] =>
	assignments
		.filter((a) => !a.archived && a.startDate <= date && (a.endDate === null || date <= a.endDate))
		.sort((a, b) => a.order - b.order)
		.reduce<{ scope: SickLeaveScope; first: Assignment }[]>((known, first) => {
			const scope = scopeOf(first);
			return known.some((k) => sameScope(k.scope, scope)) ||
				workdayNorm(scope, assignments, date) === 0
				? known
				: [...known, { scope, first }];
		}, []);

/** The employer's name, or the assignment's when it has no employer. */
export const scopeNameOf = (
	scope: SickLeaveScope,
	assignments: readonly Assignment[],
	employers: readonly Employer[]
): string =>
	(scope.employerId === null
		? assignments.find((a) => a.id === scope.assignmentId)
		: employers.find((e) => e.id === scope.employerId)
	)?.name ?? '';

/** Whether an employer's name is needed to tell the leaves apart. */
export const hasSeveralScopes = (
	leaves: readonly SickLeaveScope[],
	assignments: readonly Assignment[],
	today: IsoDate
): boolean => {
	const all = [...leaves, ...scopesOn(assignments, today).map((s) => s.scope)];
	return all.some((scope) => !sameScope(scope, all[0]!));
};

/** "11–24 januari", "25 januari – 5 februari". */
export const spanText = (from: IsoDate, to: IsoDate): string => {
	if (from === to) return datesLabel([from]);
	return from.slice(0, 7) === to.slice(0, 7)
		? `${Number(from.slice(8))}–${datesLabel([to])}`
		: `${datesLabel([from])} – ${datesLabel([to])}`;
};

/** The leave's days with the years that are not this one: "16–20 november 2026", "Från 11 januari". */
export const leaveSpan = ({ from, to }: SickLeave, today: IsoDate): string => {
	const year = (date: IsoDate) => date.slice(0, 4);
	const suffix = (date: IsoDate) => (year(date) === year(today) ? '' : ` ${year(date)}`);
	if (to === null) return `Från ${datesLabel([from])}${suffix(from)}`;
	return year(from) === year(to)
		? `${spanText(from, to)}${suffix(to)}`
		: `${datesLabel([from])}${suffix(from)} – ${datesLabel([to])}${suffix(to)}`;
};

export interface LeaveGroups {
	ongoing: SickLeave[];
	upcoming: SickLeave[];
	ended: SickLeave[];
}

/** The leaves by their state today, each group with the latest first. */
export const groupLeaves = (leaves: readonly SickLeave[], today: IsoDate): LeaveGroups => {
	const latest = [...leaves].sort((a, b) => b.from.localeCompare(a.from));
	return {
		ongoing: latest.filter((l) => coversDate(l, today)),
		upcoming: latest.filter((l) => l.from > today),
		ended: latest.filter((l) => l.to !== null && l.to < today)
	};
};

/** The grade that says most about the leave: today's, the first one ahead or the last one had. */
export const shownGrade = (leave: SickLeave, today: IsoDate): number =>
	gradeOn(leave, leave.to !== null && leave.to < today ? leave.to : today);

/** Under the leave's days in the list: which day it is, or how many there are. */
export const leaveLength = (leave: SickLeave, today: IsoDate): string => {
	if (coversDate(leave, today)) return `Dag ${leaveDay(leave, today)}`;
	return leave.to === null ? 'Tills vidare' : plural(leaveDay(leave, leave.to), 'dag', 'dagar');
};

/** The row in Inställningar: "Pågår, 50 % sedan 11 januari", "2 pågår", "3 sjukskrivningar". */
export const leavesSummary = (leaves: readonly SickLeave[], today: IsoDate): string => {
	const { ongoing } = groupLeaves(leaves, today);
	if (ongoing.length > 1) return `${ongoing.length} pågår`;
	const [leave] = ongoing;
	if (leave) {
		const since = leaveSpan({ ...leave, to: null }, today).replace('Från ', '');
		return `Pågår, ${shownGrade(leave, today)} % sedan ${since}`;
	}
	return leaves.length === 0
		? 'Inga än'
		: plural(leaves.length, 'sjukskrivning', 'sjukskrivningar');
};
