import { describe, expect, it } from 'vitest';
import { markedDay, openGaps, pauseSpans, timerBreak } from './pauser.ts';
import { at, work } from './testdata.ts';
import type { Break } from './types.ts';

const DAY = '2026-11-24';
const entries = [
	work(DAY, '08:00', '12:00'),
	work(DAY, '12:40', '15:00'),
	work(DAY, '15:30', '17:00')
];
const span = (start: string, end: string, day = DAY) => ({
	start: at(day, start),
	end: at(day, end)
});
const pause = (start: string, end: string, id = `b-${start}`): Break => ({
	id,
	...span(start, end),
	kind: 'other'
});

describe('pauseSpans and openGaps', () => {
	it('a pause covers its gap, and the other gap stays open', () => {
		const pauses = { breaks: [pause('12:00', '12:40')], marked: false };
		expect(pauseSpans(entries, pauses, DAY)).toEqual([span('12:00', '12:40')]);
		expect(openGaps(entries, pauses, DAY)).toEqual([span('15:00', '15:30')]);
	});

	it('the old mark alone makes every gap a pause, and none open', () => {
		const pauses = { breaks: [], marked: true };
		expect(pauseSpans(entries, pauses, DAY)).toEqual([
			span('12:00', '12:40'),
			span('15:00', '15:30')
		]);
		expect(openGaps(entries, pauses, DAY)).toEqual([]);
	});

	it('a pause of its own on the day makes the mark count for nothing', () => {
		const pauses = { breaks: [pause('12:00', '12:40')], marked: true };
		expect(openGaps(entries, pauses, DAY)).toEqual([span('15:00', '15:30')]);
	});

	it('a pause over midnight is cut at it on each day', () => {
		const over: Break = {
			id: 'n',
			start: at(DAY, '23:30'),
			end: at('2026-11-25', '00:30'),
			kind: 'other'
		};
		const pauses = { breaks: [over], marked: false };
		expect(pauseSpans([], pauses, DAY)).toEqual([
			{ start: at(DAY, '23:30'), end: at('2026-11-25', '00:00') }
		]);
		expect(pauseSpans([], pauses, '2026-11-25')).toEqual([span('00:00', '00:30', '2026-11-25')]);
	});

	it('a pause over the night summer time begins is its real length: 01:30–03:30 is one hour', () => {
		const night = '2026-03-29';
		const over: Break = { id: 'n', ...span('01:30', '03:30', night), kind: 'other' };
		const [part] = pauseSpans([], { breaks: [over], marked: false }, night);
		expect((part!.end - part!.start) / 60_000).toBe(60);
	});
});

describe('markedDay', () => {
	it('none without the old mark', () => {
		expect(markedDay(entries, { breaks: [], marked: false }, DAY, null)).toBeNull();
	});

	it('on a day whose pauses the mark is, the other gaps become pauses', () => {
		expect(markedDay(entries, { breaks: [], marked: true }, DAY, span('12:00', '12:40'))).toEqual({
			date: DAY,
			gaps: [span('15:00', '15:30')]
		});
	});

	it('with pauses of their own, the mark only goes', () => {
		expect(
			markedDay(entries, { breaks: [pause('12:00', '12:40')], marked: true }, DAY, null)
		).toEqual({
			date: DAY,
			gaps: []
		});
	});
});

describe('timerBreak', () => {
	it('is the pause that ends where the timer starts again', () => {
		const lunch = pause('12:00', '12:40', 'timer-1');
		expect(timerBreak(at(DAY, '12:40'), [pause('10:00', '10:15'), lunch])).toBe(lunch);
		expect(timerBreak(at(DAY, '13:00'), [lunch])).toBeNull();
	});
});
