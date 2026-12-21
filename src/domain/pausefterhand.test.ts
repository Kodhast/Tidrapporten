import { describe, expect, it } from 'vitest';
import {
	intervalPauseStart,
	isIntervalEntry,
	parseIntervalPause,
	splitForPause,
	type IntervalEntry
} from './pausefterhand.ts';
import { at, work } from './testdata.ts';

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
