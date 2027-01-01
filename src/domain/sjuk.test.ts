import { describe, expect, it } from 'vitest';
import { assignmentFlex } from './flex.ts';
import { freeDaysByDate } from './helgdagar.ts';
import { absenceInMinutes, restOfDay, shareByNorm, shareWithin, employedTogether } from './sjuk.ts';
import { absentAllDay, absentBetween, assignment, at, work } from './testdata.ts';
import type { Assignment, Entry } from './types.ts';

const DAY = '2027-01-11'; // a Monday
const none = freeDaysByDate([]);
const scope = (scopePercent: number) => [{ from: '2026-01-01', scopePercent, workdayMinutes: 480 }];
const a = assignment({ id: 'a1', employerId: 'g1' });
const half1 = assignment({ id: 'a1', employerId: 'g1', terms: scope(50) });
const half2 = assignment({ id: 'a2', employerId: 'g1', terms: scope(50) });
const internal = assignment({ id: 'intern', employerId: 'g1', terms: scope(0), internal: true });
const sick = { subject: { kind: 'absence' as const, absenceTypeId: 'sjukdom' }, note: '' };
const on = (assignmentId: string, entry: Entry): Entry => ({ ...entry, assignmentId });

describe('restOfDay (issue 187)', () => {
	it.each([
		['worked 08:00–11:00 of 8 h', [a], [work(DAY, '08:00', '11:00')], 300],
		['nothing yet', [a], [], 480],
		['to the minute', [a], [work(DAY, '08:05', '11:12')], 293],
		['the norm reached', [a], [work(DAY, '08:00', '16:30')], 0],
		['a whole day of absence', [a], [absentAllDay(DAY, 'semester')], 0],
		[
			'komptid is not filled again',
			[a],
			[work(DAY, '08:00', '11:00'), absentBetween(DAY, '11:00', '13:00', 'komptid')],
			180
		],
		[
			'two at 50 % and internal time',
			[half1, half2, internal],
			[work(DAY, '08:00', '10:00'), on('intern', work(DAY, '10:00', '11:00'))],
			300
		],
		['yesterday’s time does not count', [a], [work('2027-01-10', '08:00', '11:00')], 480]
	])('%s', (_, assignments, entries, minutes) => {
		expect(restOfDay(assignments, entries, DAY, none)).toBe(minutes);
	});

	it('is nothing on a day off', () => {
		expect(restOfDay([a], [], '2027-01-10', none)).toBe(0);
		expect(restOfDay([a], [], '2027-01-06', none)).toBe(0);
	});
});

describe('shareByNorm', () => {
	it.each([
		[240, [240, 240], [120, 120]],
		[300, [240, 240], [150, 150]],
		[293, [240, 240], [158, 135]],
		[100, [96, 384], [15, 85]],
		[60, [0, 0], [60, 0]],
		[10, [240, 240], [10, 0]]
	])('%i over %j is %j', (minutes, norms, shares) => {
		expect(shareByNorm(minutes, norms)).toEqual(shares);
		expect(shares.reduce((s, m) => s + m, 0)).toBe(minutes);
	});
});

describe('shareWithin', () => {
	it.each([
		// As shareByNorm while everyone has room.
		[293, [240, 240], [158, 135]],
		[119, [60, 60], [60, 59]],
		[435, [150, 150, 150], [150, 150, 135]],
		// Everything that is left, also to the minute.
		[113, [53, 60], [53, 60]],
		// More than everyone has left still adds up.
		[300, [120, 150], [120, 180]]
	])('%i over %j is %j', (minutes, rests, shares) => {
		expect(shareWithin(minutes, rests)).toEqual(shares);
		expect(shares.reduce((s, m) => s + m, 0)).toBe(minutes);
	});
});

describe('absenceInMinutes', () => {
	const ids = () => {
		let n = 0;
		return () => `s${++n}`;
	};
	const share = (
		minutes: number,
		chosen: Assignment,
		assignments: readonly Assignment[],
		entries: Entry[] = []
	) =>
		absenceInMinutes({
			template: sick,
			minutes,
			chosen,
			assignments,
			entries,
			date: DAY,
			freeDays: none,
			newId: ids()
		});
	const minutesOf = (entries: Entry[]) =>
		entries.map((e) => [e.id, e.assignmentId, e.time.kind === 'duration' && e.time.minutes]);

	it('goes on the employer’s assignments with a norm, not the internal one', () => {
		const own = employedTogether(half1, [half1, half2, internal]);
		expect(minutesOf(share(240, half1, own))).toEqual([
			['s1', 'a1', 120],
			['s2', 'a2', 120]
		]);
	});

	it('goes on the chosen assignment alone without an employment, and is nothing for 0', () => {
		expect(employedTogether(half1, undefined)).toEqual([half1]);
		expect(minutesOf(share(240, half1, [half1]))).toEqual([['s1', 'a1', 240]]);
		expect(share(0, half1, [half1])).toEqual([]);
	});

	it('leaves out the employer’s archived assignments and other employers’', () => {
		const own = employedTogether(half1, [
			half1,
			{ ...half2, archived: true },
			assignment({ id: 'a3', employerId: 'g2' })
		]);
		expect(own).toEqual([half1]);
	});

	it('passes over an assignment whose day is already full', () => {
		const vacation = on('a2', absentAllDay(DAY, 'semester'));
		expect(minutesOf(share(240, half1, [half1, half2], [vacation]))).toEqual([['s1', 'a1', 240]]);
		// With every day full, a length typed by hand is shared as usual.
		const full = [vacation, absentAllDay(DAY, 'semester')];
		expect(minutesOf(share(60, half1, [half1, half2], full))).toEqual([
			['s1', 'a1', 30],
			['s2', 'a2', 30]
		]);
	});

	it('keeps the chosen assignment when it was archived while its timer ran', () => {
		const archived = { ...a, archived: true };
		const own = employedTogether(archived, [archived]);
		expect(own).toEqual([archived]);
		expect(minutesOf(share(300, archived, own))).toEqual([['s1', 'a1', 300]]);
	});

	it('gives the flex 0 for the day after 3 h of work and 5 h sick', () => {
		const started = { ...a, startDate: DAY };
		const worked = work(DAY, '08:00', '11:00');
		const rest = share(300, a, [a]);
		const balance = (entries: Entry[]) =>
			assignmentFlex({
				assignment: started,
				entries,
				freeDays: none,
				countings: new Map([['sjukdom', 'fillsNorm']]),
				firstReports: new Map(),
				now: at('2027-01-12', '00:01')
			}).balance;
		expect(balance([worked])).toBe(-300);
		expect(balance([worked, ...rest])).toBe(0);
	});
});
