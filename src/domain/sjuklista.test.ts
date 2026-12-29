// The list of sick leaves (issue 195), with worked examples. Made-up data.
import { describe, expect, it } from 'vitest';
import {
	groupLeaves,
	hasSeveralScopes,
	leaveLength,
	leaveSpan,
	leavesSummary,
	scopeNameOf,
	scopesOn,
	shownGrade
} from './sjuklista.ts';
import { assignment, employer, sickLeave } from './testdata.ts';
import type { SickLeave } from './types.ts';

const TODAY = '2027-01-26';
const whole = [null, null, null, null, null];
const leave = (id: string, from: string, to: string | null, percent = 100): SickLeave =>
	sickLeave({ id, from, to, steps: [{ from, percent, weekdays: whole }] });

describe('groupLeaves', () => {
	it('puts each leave in its state today, the latest first', () => {
		const groups = groupLeaves(
			[
				leave('old', '2026-10-05', '2026-10-07'),
				leave('now', '2027-01-11', null),
				leave('until yesterday', '2027-01-20', '2027-01-25'),
				leave('until today', '2027-01-21', TODAY),
				leave('ahead', '2027-02-01', null),
				leave('from today', TODAY, '2027-01-28')
			],
			TODAY
		);
		const ids = (list: SickLeave[]) => list.map((l) => l.id);
		expect(ids(groups.ongoing)).toEqual(['from today', 'until today', 'now']);
		expect(ids(groups.upcoming)).toEqual(['ahead']);
		expect(ids(groups.ended)).toEqual(['until yesterday', 'old']);
	});
});

describe('leaveSpan', () => {
	it.each([
		['2027-01-11', null, 'Från 11 januari'],
		['2026-12-28', null, 'Från 28 december 2026'],
		['2027-01-11', '2027-01-11', '11 januari'],
		['2027-01-11', '2027-01-15', '11–15 januari'],
		['2027-01-25', '2027-02-05', '25 januari – 5 februari'],
		['2026-11-16', '2026-11-20', '16–20 november 2026'],
		['2026-12-28', '2027-01-05', '28 december 2026 – 5 januari'],
		['2025-12-29', '2026-01-02', '29 december 2025 – 2 januari 2026']
	])('says %s to %s as %j', (from, to, text) => {
		expect(leaveSpan(leave('s', from, to), TODAY)).toBe(text);
	});
});

describe('leaveLength and shownGrade', () => {
	it('say the day of an ongoing leave, and the length of the others', () => {
		expect(leaveLength(leave('s', '2027-01-11', null), TODAY)).toBe('Dag 16');
		expect(leaveLength(leave('s', '2026-11-16', '2026-11-20'), TODAY)).toBe('5 dagar');
		expect(leaveLength(leave('s', '2027-02-01', '2027-02-01'), TODAY)).toBe('1 dag');
		expect(leaveLength(leave('s', '2027-02-01', null), TODAY)).toBe('Tills vidare');
	});

	it('show the grade today, the first ahead and the last of an ended leave', () => {
		const steps = [
			{ from: '2027-01-11', percent: 100, weekdays: whole },
			{ from: '2027-01-20', percent: 50, weekdays: whole },
			{ from: '2027-02-01', percent: 25, weekdays: whole }
		];
		expect(shownGrade(sickLeave({ steps }), TODAY)).toBe(50);
		expect(shownGrade(sickLeave({ steps }), '2027-01-01')).toBe(100);
		expect(shownGrade(sickLeave({ steps, to: '2027-02-05' }), '2027-03-01')).toBe(25);
	});
});

describe('leavesSummary', () => {
	it('says the ongoing leave, how many there are, or none', () => {
		const now = leave('a', '2027-01-11', null, 50);
		const old = leave('b', '2026-11-16', '2026-11-20');
		expect(leavesSummary([], TODAY)).toBe('Inga än');
		expect(leavesSummary([old], TODAY)).toBe('1 sjukskrivning');
		expect(leavesSummary([old, leave('c', '2027-02-01', null)], TODAY)).toBe('2 sjukskrivningar');
		expect(leavesSummary([old, now], TODAY)).toBe('Pågår, 50 % sedan 11 januari');
		expect(leavesSummary([now, { ...now, id: 'd', employerId: 'g2' }], TODAY)).toBe('2 pågår');
	});
});

describe('scopes', () => {
	const a = assignment({ id: 'a1', employerId: 'g1', order: 1 });
	const a2 = assignment({ id: 'a2', employerId: 'g1', order: 2 });
	const ended = assignment({ id: 'b1', name: 'Eget', order: 0, endDate: '2026-12-31' });

	it('are those of the assignments that run on the day, also one that has ended since', () => {
		const ids = (date: string) => scopesOn([a, a2, ended], date).map((s) => s.first.id);
		expect(ids(TODAY)).toEqual(['a1']);
		expect(ids('2026-12-31')).toEqual(['b1', 'a1']);
		expect(scopesOn([{ ...a, archived: true }], TODAY)).toEqual([]);
		expect(scopesOn([{ ...a, startDate: '2027-02-01' }], TODAY)).toEqual([]);
		// Only the internal assignment is left at the employer.
		const internal = assignment({
			id: 'i1',
			employerId: 'g2',
			internal: true,
			terms: [{ from: '2026-01-01', scopePercent: 0, workdayMinutes: 480 }]
		});
		expect(scopesOn([internal, a], TODAY).map((s) => s.first.id)).toEqual(['a1']);
	});

	it('need a name only when there are several', () => {
		const own = { employerId: null, assignmentId: 'b1' };
		const g1 = { employerId: 'g1', assignmentId: null };
		expect(hasSeveralScopes([], [], TODAY)).toBe(false);
		expect(hasSeveralScopes([g1], [a, a2, ended], TODAY)).toBe(false);
		expect(hasSeveralScopes([own], [a, ended], TODAY)).toBe(true);
		expect(scopeNameOf(own, [ended], [])).toBe('Eget');
		expect(scopeNameOf(g1, [], [employer({ id: 'g1', name: 'Exempelkonsult AB' })])).toBe(
			'Exempelkonsult AB'
		);
	});
});
