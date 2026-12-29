import { describe, expect, it } from 'vitest';
import { freeDaysByDate } from './helgdagar.ts';
import { spanArc } from './hjul.ts';
import { sickDay, sickDayLabels, sickWhen } from './sjukdag.ts';
import { withSickLeaves } from './sjukskrivning.ts';
import {
	absentAllDay,
	absentBetween,
	absentFor,
	assignment,
	at,
	sickLeave,
	work
} from './testdata.ts';
import type { Assignment, Entry, SickLeave, SickLeaveStep, UtcMillis } from './types.ts';

// Monday 11 January 2027: 8 h norm and 2 h sick.
const MONDAY = '2027-01-11';
const none = freeDaysByDate([]);
const a = assignment({ employerId: 'g1' });
const steps = (minutes: number | null, percent = 25): SickLeaveStep[] => [
	{ from: MONDAY, percent, weekdays: [minutes, minutes, minutes, minutes, minutes] }
];
const quarter = sickLeave({ steps: steps(120) });

const day = (
	entries: Entry[],
	resumes: UtcMillis | null = null,
	{
		leaves = [quarter],
		assignments = [a],
		freeDays = none
	}: { leaves?: SickLeave[]; assignments?: Assignment[]; freeDays?: typeof none } = {}
) => {
	const context = { assignments, freeDays };
	return sickDay(withSickLeaves(entries, leaves, context, MONDAY), context, MONDAY, resumes);
};
const labels = (...args: Parameters<typeof day>) => sickDayLabels(day(...args)!);

describe('the day in a sick leave (issue 200)', () => {
	it('before the work: all of it is left, and nothing says when the sick time begins', () => {
		expect(day([])).toEqual({
			sick: 120,
			part: 120,
			toWork: 360,
			worked: 0,
			left: 360,
			from: null
		});
		expect(labels([])).toEqual(['6 h att jobba idag', 'sedan 2 h sjuk']);
	});

	it('while the timer runs: after the work that is left', () => {
		const running = [work(MONDAY, '08:00', '11:00')];
		const now = at(MONDAY, '11:00');
		expect(day(running, now)).toMatchObject({ left: 180, from: at(MONDAY, '14:00') });
		expect(labels(running, now)).toEqual(['3 h kvar av 6 h', 'sedan 2 h sjuk']);
		// The seconds do not move the time to and fro.
		const seconds = (s: number) => {
			const start = at(MONDAY, '08:00') + 20_000;
			const end = at(MONDAY, '11:00') + s * 1000;
			return day([{ ...running[0]!, time: { kind: 'interval', start, end } }], end)!.from;
		};
		expect(new Set([0, 25, 35, 59].map(seconds))).toEqual(new Set([at(MONDAY, '14:00')]));
	});

	it('without a timer in the middle of the day: what is left, but no time', () => {
		expect(day([work(MONDAY, '08:00', '11:00')])).toMatchObject({ left: 180, from: null });
	});

	it('in a pause: what is left stands still and the time moves on', () => {
		const before = [work(MONDAY, '08:00', '11:00')];
		expect(day(before, at(MONDAY, '11:30'))).toMatchObject({
			left: 180,
			from: at(MONDAY, '14:30')
		});
		expect(day(before, at(MONDAY, '12:00'))).toMatchObject({
			left: 180,
			from: at(MONDAY, '15:00')
		});
	});

	it('passes over what is already laid in ahead', () => {
		const before = [work(MONDAY, '08:00', '11:00')];
		const from = (start: string, end: string) =>
			day([...before, absentBetween(MONDAY, start, end, 'semester')], at(MONDAY, '11:00'))?.from;
		// 5 h to work with an hour off, 2 h of them left: the hour off lies in between, or after.
		expect(from('12:00', '13:00')).toBe(at(MONDAY, '14:00'));
		expect(from('15:00', '16:00')).toBe(at(MONDAY, '16:00'));
	});

	it('when the work is done, also beyond the schedule: from the last interval', () => {
		const done = [work(MONDAY, '08:00', '11:00'), work(MONDAY, '12:00', '15:00')];
		expect(day(done)).toMatchObject({ left: 0, from: at(MONDAY, '15:00') });
		expect(labels(done)).toEqual(['Klar för idag', 'sedan 2 h sjuk']);
		const over = [work(MONDAY, '08:00', '17:00')];
		expect(day(over)).toMatchObject({ left: 0, from: at(MONDAY, '17:00') });
		expect(labels(over)).toEqual(['Klar för idag', 'sedan 2 h sjuk']);
		// Another day's intervals say nothing of this one.
		const later = [...done, work('2027-01-12', '08:00', '09:00')];
		expect(day(later)?.from).toBe(at(MONDAY, '15:00'));
	});

	it('late: cut at 19 on the wheel, and off it after midnight', () => {
		const from = (now: UtcMillis) => day([], now)!.from!;
		const arc = (start: UtcMillis) => spanArc({ start, end: start + 120 * 60_000 }, MONDAY);
		expect(from(at(MONDAY, '12:00'))).toBe(at(MONDAY, '18:00'));
		expect(arc(at(MONDAY, '18:00'))).toEqual({ from: 275, degrees: 25 });
		expect(from(at(MONDAY, '20:00'))).toBe(at('2027-01-12', '02:00'));
		expect(arc(at('2027-01-12', '02:00'))).toBeNull();
	});

	it('other absence is no work either', () => {
		const vacation = [absentFor(MONDAY, 360, 'semester')];
		expect(day(vacation)).toEqual({
			sick: 120,
			part: 120,
			toWork: 0,
			worked: 0,
			left: 0,
			from: null
		});
		expect(labels(vacation)).toEqual(['Ingen arbetstid idag']);
		expect(sickWhen(day(vacation)!, false)).toBeNull();
		expect(day([absentFor(MONDAY, 120, 'komptid')])?.toWork).toBe(240);
	});

	it('adds up two assignments, and two employers’ leaves', () => {
		const half = [{ from: '2026-01-01', scopePercent: 50, workdayMinutes: 480 }];
		const halves = [
			assignment({ employerId: 'g1', terms: half }),
			assignment({ id: 'a2', employerId: 'g1', terms: half })
		];
		expect(day([], null, { assignments: halves })).toMatchObject({ sick: 120, toWork: 360 });
		const other = assignment({ id: 'b1', employerId: 'g2' });
		const leaves = [quarter, sickLeave({ id: 's2', employerId: 'g2', steps: steps(240, 50) })];
		expect(day([], null, { assignments: [a, other], leaves })).toMatchObject({
			sick: 360,
			toWork: 600
		});
		// Sick as a whole from one employer: the other's day is still to work.
		expect(day([], null, { assignments: [a, other], leaves: [sickLeave()] })).toMatchObject({
			sick: 480,
			part: 0,
			toWork: 480,
			from: null
		});
	});

	it('is nothing on a whole sick day, a day off, or a day without sick time', () => {
		expect(day([], null, { leaves: [sickLeave()] })).toBeNull();
		expect(day([], null, { leaves: [sickLeave({ steps: steps(0) })] })).toBeNull();
		expect(day([], null, { leaves: [] })).toBeNull();
		expect(day([absentAllDay(MONDAY, 'semester')])).toBeNull();
		const off = freeDaysByDate([{ date: MONDAY, free: true, name: 'Ledig' }]);
		expect(day([], null, { freeDays: off })).toBeNull();
	});
});
