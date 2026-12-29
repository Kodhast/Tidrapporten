// The worked examples of issue 196 (ADR 0027): other absence beside a sick leave. Made-up data.
import { describe, expect, it } from 'vitest';
import { timeByDay } from './flex.ts';
import { freeDaysByDate } from './helgdagar.ts';
import { lengthAfter, leaveEffects, type LeaveEffect } from './sjukplats.ts';
import { withEndDate, withSickLeaves } from './sjukskrivning.ts';
import {
	absenceTypes,
	absentAllDay,
	absentBetween,
	absentFor,
	assignment,
	at,
	sickLeave,
	work
} from './testdata.ts';
import type { Assignment, Entry, Minutes, SickLeave } from './types.ts';

const DAY = '2027-01-11'; // a Monday
const freeDays = freeDaysByDate([]);
const terms = [{ from: '2026-01-01', scopePercent: 50, workdayMinutes: 480 }];
const a = assignment({ employerId: 'g1' });
const half1 = assignment({ employerId: 'g1', terms });
const half2 = assignment({ id: 'a2', employerId: 'g1', terms });
const on = (assignmentId: string, entry: Entry): Entry => ({ ...entry, assignmentId });
const context = { assignments: [a], freeDays };
/** Sick for so long every day. */
const sick = (minutes: Minutes | null): SickLeave =>
	sickLeave({ steps: [{ from: DAY, percent: 50, weekdays: Array(5).fill(minutes) }] });

const effects = (
	before: SickLeave | null,
	after: SickLeave | null,
	entries: Entry[],
	assignments: Assignment[] = [a]
) => leaveEffects(before, after, entries, absenceTypes, { assignments, freeDays });

const applied = (entries: Entry[], list: LeaveEffect[]) => {
	const changes = new Map(list.flatMap((e) => e.changes.map(([was, is]) => [was.id, is] as const)));
	return entries.flatMap((e) => (changes.has(e.id) ? (changes.get(e.id) ?? []) : e));
};

/** The day's time in all, with the leave's. */
const total = (entries: Entry[], leave: SickLeave | null, assignments: Assignment[]) => {
	const all = withSickLeaves(
		entries,
		leave ? [leave] : [],
		{ assignments, freeDays },
		'2027-01-31'
	);
	return assignments.reduce(
		(sum, x) => sum + (timeByDay(x, all, freeDays, new Map()).get(DAY)?.actual ?? 0),
		0
	);
};

/** The absence's lengths after the change, by the entries' order. */
const lengths = (list: LeaveEffect[], assignments: Assignment[]) =>
	list.flatMap((e) => e.entries.map((x) => lengthAfter(e, x, { assignments, freeDays })));

describe('more sick time shortens the absence, and the day stays as long', () => {
	const vacation = (minutes = 0) =>
		minutes ? absentFor(DAY, minutes, 'semester') : absentAllDay(DAY, 'semester');
	it.each<[string, SickLeave | null, SickLeave, Entry[], Assignment[], number[], Minutes]>([
		['a whole day beside 2 h', null, sick(120), [vacation()], [a], [360], 480],
		['a whole sick day', null, sick(null), [vacation()], [a], [0], 480],
		[
			'6 h when the grade goes from 2 h to 4 h',
			sick(120),
			sick(240),
			[vacation(360)],
			[a],
			[240],
			480
		],
		['6 h when the days become whole', sick(120), sick(null), [vacation(360)], [a], [0], 480],
		[
			'work on the day',
			null,
			sick(120),
			[vacation(240), work(DAY, '08:00', '12:00')],
			[a],
			[120],
			480
		],
		[
			'an hour more than the norm',
			null,
			sick(120),
			[vacation(), work(DAY, '08:00', '09:00')],
			[a],
			[360],
			540
		],
		[
			'clock times',
			null,
			sick(120),
			[absentBetween(DAY, '08:00', '16:00', 'semester')],
			[a],
			[360],
			480
		],
		[
			'two at 50 %',
			null,
			sick(120),
			[vacation(), on('a2', vacation())],
			[half1, half2],
			[180, 180],
			480
		],
		[
			'the other one full of work',
			null,
			sick(120),
			[vacation(), on('a2', work(DAY, '08:00', '12:00'))],
			[half1, half2],
			[120],
			480
		],
		[
			'on the assignment that has no room first',
			null,
			sick(240),
			[vacation(120), on('a2', vacation(240))],
			[half1, half2],
			[120, 120],
			480
		],
		[
			'two kinds',
			null,
			sick(300),
			[vacation(240), absentFor(DAY, 240, 'komptid')],
			[a],
			[0, 180],
			480
		]
	])('%s', (_, before, after, entries, assignments, expected, sum) => {
		const { conflicts, adjusted } = effects(before, after, entries, assignments);
		const list = before ? adjusted : conflicts;
		expect((before ? conflicts : adjusted).length).toBe(0);
		expect(lengths(list, assignments)).toEqual(expected);
		expect(total(applied(entries, list), after, assignments)).toBe(sum);
	});

	it('leaves absence alone that already has room beside the sick time', () => {
		expect(effects(null, sick(120), [vacation(240)]).conflicts).toEqual([]);
		expect(effects(null, sick(120), [vacation(360)]).conflicts).toEqual([]);
		expect(lengths(effects(null, sick(120), [vacation(420)]).conflicts, [a])).toEqual([360]);
	});

	it('takes away an interval over midnight instead of cutting it', () => {
		const night = absentBetween(DAY, '14:00', '23:00', 'semester');
		const over = { ...night, time: { ...night.time, end: at('2027-01-12', '02:00') } } as Entry;
		expect(effects(null, sick(120), [over]).conflicts[0]!.changes).toEqual([[over, null]]);
	});
});

describe('less sick time lengthens absence that filled the day', () => {
	const six = absentFor(DAY, 360, 'semester');
	it('a lower grade, and a deleted, ended or moved leave', () => {
		expect(lengths(effects(sick(120), sick(60), [six]).adjusted, [a])).toEqual([420]);
		for (const after of [null, { ...sick(120), from: '2027-01-12' }]) {
			expect(effects(sick(120), after, [six]).adjusted[0]!.changes).toEqual([
				[six, { ...six, time: { kind: 'allDay', date: DAY } }]
			]);
		}
		const friday = absentFor('2027-01-15', 360, 'semester');
		const ended = withEndDate(sick(120), '2027-01-13');
		expect(effects(sick(120), ended, [six, friday]).adjusted.map((e) => e.date)).toEqual([
			'2027-01-15'
		]);
	});

	it('is whole days again on two assignments', () => {
		const entries = [absentFor(DAY, 180, 'semester'), on('a2', absentFor(DAY, 180, 'semester'))];
		const { adjusted } = effects(sick(120), null, entries, [half1, half2]);
		expect(adjusted[0]!.changes.map(([, is]) => is!.time.kind)).toEqual(['allDay', 'allDay']);
	});

	it('on one of two assignments, also when the other has nothing or a whole day', () => {
		const both = [half1, half2];
		const three = absentFor(DAY, 180, 'semester');
		expect(lengths(effects(sick(120), sick(240), [three], both).adjusted, both)).toEqual([120]);
		expect(effects(sick(120), null, [three], both).adjusted[0]!.changes[0]![1]!.time).toEqual({
			kind: 'allDay',
			date: DAY
		});
		// All the sick time is on the second: 2 h of its 4 h.
		const whole = absentAllDay(DAY, 'semester');
		const two = on('a2', absentFor(DAY, 120, 'semester'));
		for (const [after, sum] of [
			[sick(180), 480],
			[null, 480]
		] as const) {
			const { adjusted } = effects(sick(120), after, [whole, two], both);
			expect(adjusted[0]!.changes.map(([was]) => was)).toEqual([two]);
			expect(total(applied([whole, two], adjusted), after, both)).toBe(sum);
		}
	});

	it('takes back what another assignment’s work took', () => {
		const entries = [absentFor(DAY, 120, 'semester'), on('a2', work(DAY, '08:00', '12:00'))];
		const { adjusted } = effects(sick(120), null, entries, [half1, half2]);
		expect(lengths(adjusted, [half1, half2])).toEqual([240]);
	});

	it('far ahead becomes the whole day instead of going when the days become whole', () => {
		const summer = absentFor('2027-07-05', 360, 'semester');
		const list = (keepAfter: string | null) =>
			leaveEffects(sick(120), sick(null), [summer], absenceTypes, context, keepAfter).adjusted;
		expect(list('2027-01-25')[0]!.changes).toEqual([
			[summer, { ...summer, time: { kind: 'allDay', date: '2027-07-05' } }]
		]);
		expect(list(null)[0]!.changes).toEqual([[summer, null]]);
		// Also beside a whole day on another assignment, but not an hour that did not fill the day.
		const july = (entry: Entry, on = [half1, half2]) =>
			leaveEffects(
				sick(120),
				sick(null),
				[absentAllDay('2027-07-05', 'semester'), entry],
				absenceTypes,
				{ assignments: on, freeDays },
				'2027-01-25'
			).adjusted[0]!.changes[0]![1];
		expect(july(on('a2', absentFor('2027-07-05', 120, 'semester')))?.time.kind).toBe('allDay');
		expect(july(on('a2', absentFor('2027-07-05', 60, 'semester')))).toBeNull();
	});

	it('not when the day was not full, the absence has clock times or is the whole day', () => {
		for (const entry of [
			absentFor(DAY, 240, 'semester'),
			absentBetween(DAY, '10:00', '16:00', 'semester'),
			absentAllDay(DAY, 'semester')
		]) {
			expect(effects(sick(120), null, [entry])).toEqual({ conflicts: [], adjusted: [] });
		}
		// Whole-day vacation put in after the leave stays also when there is more sick time.
		expect(effects(sick(120), sick(240), [absentAllDay(DAY, 'semester')]).adjusted).toEqual([]);
	});

	it('never touches worked time, or an excepted day', () => {
		const training = absentFor(DAY, 360, 'utbildning');
		expect(effects(sick(120), sick(240), [training]).adjusted).toEqual([]);
		const excepted = { ...sick(120), exceptDates: [DAY] };
		expect(effects(excepted, { ...sick(240), exceptDates: [DAY] }, [six]).adjusted).toEqual([]);
	});
});
