import { describe, expect, it } from 'vitest';
import {
	besidePauses,
	intervalPauseStart,
	newPauseSpan,
	isIntervalEntry,
	parseIntervalPause,
	pauseEffect,
	planPause,
	splitForPause,
	type IntervalEntry,
	type PausePlanInput
} from './pausefterhand.ts';
import { NO_PAUSES } from './pauser.ts';
import { at, work } from './testdata.ts';
import type { Entry, Timer } from './types.ts';

const DAY = '2026-11-24';
const span = (start: string, end: string, endDay = DAY) => ({
	start: at(DAY, start),
	end: at(endDay, end)
});
const interval = (start: string, end: string, endDay = DAY): IntervalEntry => {
	const entry = { ...work(DAY, start, end, 'c1', endDay), note: 'Möte' };
	if (!isIntervalEntry(entry)) throw new Error('interval');
	return entry;
};

describe('intervalPauseStart', () => {
	it('a lunch begins at 11:30 when it fits', () => {
		expect(intervalPauseStart('lunch', span('07:20', '14:20'), 30)).toBe(at(DAY, '11:30'));
	});

	it('a lunch is moved into an interval that begins later or ends earlier', () => {
		expect(intervalPauseStart('lunch', span('12:00', '16:00'), 30)).toBe(at(DAY, '12:00'));
		expect(intervalPauseStart('lunch', span('07:00', '11:45'), 30)).toBe(at(DAY, '11:15'));
	});

	it('an errand lies in the middle, on a quarter', () => {
		// 07:20–14:20 with 30 min: the middle start is 10:35, the nearest quarter 10:30.
		expect(intervalPauseStart('errand', span('07:20', '14:20'), 30)).toBe(at(DAY, '10:30'));
	});

	it('an interval that begins on a second of its own is not started before', () => {
		const start = at(DAY, '07:20') + 13_000;
		expect(intervalPauseStart('lunch', { start, end: at(DAY, '08:00') }, 60)).toBe(
			at(DAY, '07:21')
		);
	});
});

describe('parseIntervalPause', () => {
	const day = span('07:20', '14:20');

	it('a lunch inside the interval', () => {
		expect(parseIntervalPause('11:30', 30, day)).toEqual({
			pause: { from: at(DAY, '11:30'), until: at(DAY, '12:00') }
		});
	});

	it('a wrong clock time', () => {
		expect(parseIntervalPause('25:00', 30, day)).toEqual({ error: 'Skriv en tid som 16:05' });
	});

	it('a pause outside the interval, or reaching out of it', () => {
		const error = { error: 'Pausen måste ligga inom 07:20–14:20' };
		expect(parseIntervalPause('07:00', 30, day)).toEqual(error);
		expect(parseIntervalPause('14:00', 30, day)).toEqual(error);
	});

	it('a pause at the start or the end of the interval', () => {
		expect(parseIntervalPause('07:20', 30, day)).toEqual({
			pause: { from: day.start, until: at(DAY, '07:50') }
		});
		expect(parseIntervalPause('13:50', 30, day)).toEqual({
			pause: { from: at(DAY, '13:50'), until: day.end }
		});
	});

	it('a pause within a minute of the ends takes the seconds of a timer interval too', () => {
		const exact = { start: at(DAY, '07:20') + 13_000, end: at(DAY, '14:20') + 40_000 };
		expect(parseIntervalPause('07:20', 30, exact)).toEqual({
			pause: { from: exact.start, until: at(DAY, '07:50') }
		});
		expect(parseIntervalPause('13:51', 30, exact)).toEqual({
			pause: { from: at(DAY, '13:51'), until: exact.end }
		});
	});

	it('not the whole interval', () => {
		expect(parseIntervalPause('07:20', 420, day)).toEqual({
			error: 'Pausen kan inte ta hela intervallet. Radera intervallet i stället.'
		});
	});

	it('an interval over midnight takes a pause on its second day', () => {
		const night = span('22:00', '02:00', '2026-11-25');
		expect(parseIntervalPause('00:30', 30, night)).toEqual({
			pause: { from: at('2026-11-25', '00:30'), until: at('2026-11-25', '01:00') }
		});
	});
});

describe('splitForPause', () => {
	it('a pause in the middle splits the interval: the rest is a new interval without the note', () => {
		const entry = interval('07:20', '14:20');
		const changes = splitForPause(entry, { from: at(DAY, '11:30'), until: at(DAY, '12:00') }, 'ny');
		expect(changes).toEqual([
			[entry, { ...entry, time: { kind: 'interval', ...span('07:20', '11:30') } }],
			[
				null,
				{ ...entry, id: 'ny', time: { kind: 'interval', ...span('12:00', '14:20') }, note: '' }
			]
		]);
	});

	it('a pause at the start or the end shortens the interval', () => {
		const entry = interval('07:20', '14:20');
		expect(splitForPause(entry, { from: entry.time.start, until: at(DAY, '07:50') }, 'ny')).toEqual(
			[[entry, { ...entry, time: { kind: 'interval', ...span('07:50', '14:20') } }]]
		);
		expect(splitForPause(entry, { from: at(DAY, '13:50'), until: entry.time.end }, 'ny')).toEqual([
			[entry, { ...entry, time: { kind: 'interval', ...span('07:20', '13:50') } }]
		]);
	});
});

describe('a pause added to a day (issue 210)', () => {
	const timer: Timer = {
		assignmentId: 'a1',
		subject: { kind: 'code', codeId: 'c1' },
		start: at(DAY, '13:00')
	};
	const plan = (start: string, end: string, more: Partial<PausePlanInput> = {}) =>
		planPause({
			date: DAY,
			start,
			end,
			entries: [],
			pauses: NO_PAUSES,
			timer: null,
			now: at(DAY, '17:00'),
			newId: () => 'ny',
			...more
		});
	const ok = (...args: Parameters<typeof plan>) => {
		const planned = plan(...args);
		if ('error' in planned) throw new Error(planned.error.message);
		return planned;
	};
	const day = interval('08:00', '16:30');
	const absence = (time: Entry['time']): Entry => ({
		...day,
		id: 'f1',
		subject: { kind: 'absence', absenceTypeId: 'semester' },
		time
	});
	const lunch = (start: string, end: string) => ({
		breaks: [{ id: 'p1', kind: 'lunch' as const, ...span(start, end) }],
		marked: false
	});

	it('splits the interval it lies in', () => {
		const planned = ok('11:30', '12:00', { entries: [day] });
		expect(planned.changes.map(([, after]) => after.time)).toEqual([
			{ kind: 'interval', ...span('08:00', '11:30') },
			{ kind: 'interval', ...span('12:00', '16:30') }
		]);
		expect(pauseEffect(planned)).toBe(
			'Dras av från 08:00–16:30, som delas i 08:00–11:30 och 12:00–16:30.'
		);
	});

	it('shortens an interval at its start or end', () => {
		expect(pauseEffect(ok('07:30', '08:30', { entries: [day] }))).toBe(
			'Dras av från 08:00–16:30, som blir 08:30–16:30.'
		);
		expect(pauseEffect(ok('16:00', '17:00', { entries: [day] }))).toBe(
			'Dras av från 08:00–16:30, som blir 08:00–16:00.'
		);
	});

	it('makes room in two intervals', () => {
		const entries = [
			{ ...interval('08:00', '12:00'), id: 'e1' },
			{ ...interval('12:00', '16:00'), id: 'e2' }
		];
		const planned = ok('11:45', '12:15', { entries });
		expect(planned.changes.map(([before, after]) => [before?.id, after.time])).toEqual([
			['e1', { kind: 'interval', ...span('08:00', '11:45') }],
			['e2', { kind: 'interval', ...span('12:15', '16:00') }]
		]);
		expect(pauseEffect(planned)).toBe('Dras av från 08:00–12:00 och 12:00–16:00.');
	});

	it('lies alone on a day with only absence without clock times', () => {
		const entries = [absence({ kind: 'duration', date: DAY, minutes: 360 })];
		const planned = ok('11:30', '12:00', { entries });
		expect(planned).toEqual({ span: span('11:30', '12:00'), changes: [], onTimer: false });
		expect(pauseEffect(planned)).toBe(
			'Ligger utanför arbetstiden. Inget dras av, pausen syns bara på dagen.'
		);
	});

	it('takes the seconds a stopped timer leaves at the ends of an interval', () => {
		const exact = {
			...day,
			time: {
				kind: 'interval' as const,
				start: at(DAY, '08:00') + 13_000,
				end: at(DAY, '16:30') + 40_000
			}
		};
		// Right after the interval, and right before it: no overlap of some seconds.
		expect(ok('16:30', '17:00', { entries: [exact] })).toMatchObject({
			span: { start: exact.time.end, end: at(DAY, '17:00') },
			changes: []
		});
		expect(ok('07:30', '08:01', { entries: [exact] })).toMatchObject({
			span: { start: at(DAY, '07:30'), end: exact.time.start },
			changes: []
		});
		// Less than a minute left of the interval goes with the pause.
		expect(ok('16:00', '16:30', { entries: [exact] })).toMatchObject({
			span: { start: at(DAY, '16:00'), end: exact.time.end },
			changes: [[exact, { time: { end: at(DAY, '16:00') } }]]
		});
	});

	it.each([
		['25:00', '12:00', {}, 'start', 'Skriv en tid som 16:05'],
		['11:30', 'x', {}, 'end', 'Skriv en tid som 16:05'],
		['12:00', '12:00', {}, 'end', 'Pausen måste sluta efter att den börjat'],
		['11:30', '12:00', { pauses: lunch('11:45', '12:15') }, 'end', 'Pausen överlappar 11:45–12:15'],
		[
			'08:00',
			'16:30',
			{ entries: [day] },
			'end',
			'Pausen täcker hela 08:00–16:30. Radera intervallet i stället.'
		],
		[
			'11:30',
			'12:00',
			{ entries: [absence({ kind: 'interval', ...span('10:00', '12:00') })] },
			'end',
			'Pausen överlappar 10:00–12:00'
		]
	] as [string, string, Partial<PausePlanInput>, string, string][])(
		'refuses %s–%s',
		(start, end, more, field, message) => {
			expect(plan(start, end, more)).toEqual({ error: { field, message } });
		}
	);

	it('on a day with the old mark the gaps are pauses, which it may not overlap', () => {
		const entries = [interval('08:00', '12:00'), { ...interval('12:40', '16:00'), id: 'e2' }];
		const pauses = { breaks: [], marked: true };
		expect(plan('12:10', '12:30', { entries, pauses })).toEqual({
			error: { field: 'end', message: 'Pausen överlappar 12:00–12:40' }
		});
	});

	it('begins right after a pause that ended on a second of its own', () => {
		const end = at(DAY, '12:05') + 40_000;
		const pauses = {
			breaks: [{ id: 'p1', kind: 'lunch' as const, start: at(DAY, '11:30'), end }],
			marked: false
		};
		expect(ok('12:05', '12:20', { pauses }).span).toEqual({ start: end, end: at(DAY, '12:20') });
	});

	it('refuses a pause with no room between two edges within the minute', () => {
		const edge = at(DAY, '12:05') + 40_000;
		const before = { ...day, time: { ...day.time, end: edge } };
		const after = { ...day, id: 'e2', time: { ...day.time, start: edge } };
		expect(plan('12:05', '12:06', { entries: [before, after] })).toEqual({
			error: { field: 'end', message: 'Pausen måste sluta efter att den börjat' }
		});
	});

	it('cuts an interval over midnight on the day shown', () => {
		const night = interval('22:00', '02:00', '2026-11-25');
		expect(
			ok('00:30', '01:00', { entries: [night], date: '2026-11-25' }).changes.map(
				([, after]) => after.time
			)
		).toEqual([
			{ kind: 'interval', start: at(DAY, '22:00'), end: at('2026-11-25', '00:30') },
			{ kind: 'interval', start: at('2026-11-25', '01:00'), end: at('2026-11-25', '02:00') }
		]);
	});

	it('refuses a pause where a saved interval lies in the timer’s time', () => {
		expect(plan('14:00', '14:20', { timer, entries: [interval('13:30', '15:00')] })).toEqual({
			error: { field: 'end', message: 'Timern överlappar 13:30–15:00. Rätta det först.' }
		});
	});

	it('goes on the running timer when it lies in the timer’s time', () => {
		const planned = ok('14:00', '14:20', { timer });
		expect(planned).toEqual({ span: span('14:00', '14:20'), changes: [], onTimer: true });
		expect(pauseEffect(planned)).toBe('Dras av från timern, som går vidare från 14:20.');
		// Before the timer started it is as on any day.
		expect(ok('11:30', '12:00', { timer }).onTimer).toBe(false);
	});

	it('refuses what the timer cannot take', () => {
		const message = (start: string, end: string, t: Timer = timer) => {
			const planned = plan(start, end, { timer: t });
			return 'error' in planned ? planned.error.message : null;
		};
		expect(message('12:50', '13:20')).toBe('Pausen kan börja tidigast 13:01');
		expect(message('17:10', '17:20')).toBe('Pausen kan inte börja senare än nu');
		expect(message('14:00', '14:20', { ...timer, pausedSince: timer.start })).toBe(
			'Timern är i en paus. Ändra den på Idag.'
		);
	});

	it('a pause on a later day is not the timer’s', () => {
		const next = '2026-11-25';
		const entries = [work(next, '08:00', '16:30')];
		expect(ok('11:30', '12:00', { timer, date: next, entries }).onTimer).toBe(false);
	});

	it('refuses a pause ahead of the work, which a timer could run over', () => {
		const error = { field: 'start', message: 'Pausen kan inte börja senare än nu' };
		expect(plan('17:30', '18:00')).toEqual({ error });
		expect(ok('17:30', '18:00', { entries: [interval('08:00', '19:00')] }).changes).toHaveLength(2);
	});

	it('refuses a pause on a forgotten timer, which it would hide', () => {
		const forgotten = { ...timer, start: at(DAY, '06:00') };
		expect(plan('11:30', '12:00', { timer: forgotten })).toEqual({
			error: {
				field: 'end',
				message: 'Timern har gått i över tio timmar. Ange först på Idag när du slutade.'
			}
		});
		// An open pause that long is still a pause.
		const paused = { ...forgotten, pausedSince: forgotten.start };
		expect(plan('11:30', '12:00', { timer: paused })).toEqual({
			error: { field: 'end', message: 'Timern är i en paus. Ändra den på Idag.' }
		});
		// Before the timer started it is as on any day.
		expect(ok('05:00', '05:30', { timer: forgotten }).onTimer).toBe(false);
	});

	it('fills the gap up to an interval or a timer that begins on a second of its own', () => {
		const start = at(DAY, '13:00') + 40_000;
		const next = { ...day, time: { ...day.time, start } };
		expect(ok('12:00', '13:00', { entries: [next] })).toMatchObject({
			span: { start: at(DAY, '12:00'), end: start },
			changes: []
		});
		expect(ok('12:00', '13:00', { timer: { ...timer, start } })).toMatchObject({
			span: { start: at(DAY, '12:00'), end: start },
			onTimer: false
		});
	});

	it('ends at midnight', () => {
		const night = interval('23:30', '02:00', '2026-11-25');
		const planned = ok('23:30', '00:00', { entries: [night], now: at('2026-11-25', '08:00') });
		expect(planned.span).toEqual({ start: at(DAY, '23:30'), end: at('2026-11-25', '00:00') });
		expect(planned.changes.map(([, after]) => after.time)).toEqual([
			{ kind: 'interval', start: at('2026-11-25', '00:00'), end: at('2026-11-25', '02:00') }
		]);
	});

	it('an interval over pauses is saved beside them', () => {
		const breaks = [span('11:30', '12:00'), span('14:00', '14:15')];
		expect(besidePauses(span('08:00', '16:30'), breaks)).toEqual([
			span('08:00', '11:30'),
			span('12:00', '14:00'),
			span('14:15', '16:30')
		]);
		expect(besidePauses(span('08:00', '11:30'), breaks)).toEqual([span('08:00', '11:30')]);
		// Filled in instead of the pause.
		expect(besidePauses(span('11:30', '12:00'), breaks)).toEqual([span('11:30', '12:00')]);
	});

	describe('newPauseSpan', () => {
		const rest = { date: DAY, pauses: NO_PAUSES, timer: null, now: at(DAY, '17:00') };

		it('opens in the longest interval', () => {
			const entries = [interval('07:00', '08:00'), { ...interval('12:00', '16:00'), id: 'e2' }];
			expect(newPauseSpan('lunch', 30, { ...rest, entries })).toEqual(span('12:00', '12:30'));
			expect(newPauseSpan('errand', 30, { ...rest, entries })).toEqual(span('13:45', '14:15'));
		});

		it('opens at 11:30 on a day without work, after a pause already there', () => {
			expect(newPauseSpan('lunch', 30, { ...rest, entries: [] })).toEqual(span('11:30', '12:00'));
			expect(
				newPauseSpan('lunch', 30, { ...rest, entries: [], pauses: lunch('11:30', '12:10') })
			).toEqual(span('12:10', '12:40'));
		});

		it('opens in the running timer’s time', () => {
			expect(newPauseSpan('lunch', 30, { ...rest, entries: [], timer })).toEqual(
				span('13:01', '13:31')
			);
		});
	});
});
