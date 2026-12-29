import { describe, expect, it } from 'vitest';
import {
	ABSENCE_DAYS_MAX,
	absenceAssignments,
	absenceDays,
	datesLabel,
	dayName,
	dayRows,
	daySum,
	firstOverlap,
	minutesLabel,
	overlapping,
	endWheelStart,
	gapNeighbours,
	newIntervalSpan,
	overlapFix,
	parseClock,
	parsePauseSpan,
	parseSpan,
	pauseRowName,
	spanLabel
} from './dag.ts';
import { freeDaysByDate } from './helgdagar.ts';
import type { DayPauses } from './pauser.ts';
import { absentAllDay, absentBetween, absentFor, assignment, at, work } from './testdata.ts';
import type { Entry } from './types.ts';

const DAY = '2026-11-24';

const kinds = (entries: Entry[], pauses?: DayPauses) =>
	dayRows(entries, DAY, pauses).map((row) =>
		row.kind === 'allDay'
			? 'heldag'
			: row.kind === 'duration'
				? `utan klockslag ${row.minutes}`
				: row.kind === 'gap'
					? `lucka ${spanLabel(row)} ${row.minutes}`
					: row.kind === 'pause'
						? `${pauseRowName(row)} ${spanLabel(row)} ${row.minutes}`
						: `${spanLabel(row)}${row.overlap ? ' överlapp' : ''}`
	);

const lunch = (start: string, end: string, day = DAY) => ({
	id: `b-${start}`,
	start: at(day, start),
	end: at(day, end),
	kind: 'lunch' as const
});

describe('dayRows with pauses (ADR 0022)', () => {
	const entries = [
		work(DAY, '08:00', '12:00'),
		work(DAY, '12:40', '15:00'),
		work(DAY, '15:30', '17:00')
	];

	it('shows a pause with its kind and a real gap as a gap, the same day', () => {
		expect(kinds(entries, { breaks: [lunch('12:00', '12:40')], marked: false })).toEqual([
			'08:00–12:00',
			'Lunch 12:00–12:40 40',
			'12:40–15:00',
			'lucka 15:00–15:30 30',
			'15:30–17:00'
		]);
	});

	it('leaves the part of a gap no pause covers as a gap', () => {
		expect(kinds(entries, { breaks: [lunch('12:00', '12:30')], marked: false })).toEqual([
			'08:00–12:00',
			'Lunch 12:00–12:30 30',
			'lucka 12:30–12:40 10',
			'12:40–15:00',
			'lucka 15:00–15:30 30',
			'15:30–17:00'
		]);
	});

	it('makes every gap a pause on a day with the old mark and no pause of its own', () => {
		expect(kinds(entries, { breaks: [], marked: true })).toEqual([
			'08:00–12:00',
			'Paus 12:00–12:40 40',
			'12:40–15:00',
			'Paus 15:00–15:30 30',
			'15:30–17:00'
		]);
	});

	it('lets a pause of its own count over the old mark', () => {
		expect(kinds(entries, { breaks: [lunch('12:00', '12:40')], marked: true })).toEqual([
			'08:00–12:00',
			'Lunch 12:00–12:40 40',
			'12:40–15:00',
			'lucka 15:00–15:30 30',
			'15:30–17:00'
		]);
	});

	it('shows a pause over midnight with its real times on both days', () => {
		const late = [work(DAY, '20:00', '23:30'), work('2026-11-25', '00:30', '02:00')];
		const pauses = {
			breaks: [lunch('23:30', '00:30')].map((b) => ({ ...b, end: at('2026-11-25', '00:30') })),
			marked: false
		};
		expect(kinds(late, pauses)).toEqual(['20:00–23:30', 'Lunch 23:30–00:30 60']);
		expect(dayRows(late, '2026-11-25', pauses).map((r) => r.kind)).toEqual(['pause', 'interval']);
	});
});

describe('dayRows', () => {
	it('lists the intervals by start with the gaps between them, whole-day absence first', () => {
		const entries = [
			work(DAY, '12:30', '16:40'),
			work(DAY, '08:05', '09:00', 'c2'),
			work(DAY, '09:00', '11:45'),
			absentAllDay(DAY, 'semester')
		];
		expect(kinds(entries)).toEqual([
			'heldag',
			'08:05–09:00',
			'09:00–11:45',
			'lucka 11:45–12:30 45',
			'12:30–16:40'
		]);
	});

	it('marks the intervals that overlap and gives no gap inside an overlap', () => {
		const entries = [
			work(DAY, '09:00', '10:00'),
			work(DAY, '09:30', '10:15'),
			work(DAY, '10:15', '11:00')
		];
		expect(kinds(entries)).toEqual(['09:00–10:00 överlapp', '09:30–10:15 överlapp', '10:15–11:00']);
	});

	it('shows an interval over midnight on both days with its real times', () => {
		const late = work('2026-11-23', '22:00', '01:30', 'c1', DAY);
		const morning = work(DAY, '08:00', '09:00');
		// The gap starts where the night's interval ends on this day.
		expect(kinds([late, morning])).toEqual(['22:00–01:30', 'lucka 01:30–08:00 390', '08:00–09:00']);
		expect(dayRows([late], '2026-11-23')).toHaveLength(1);
	});

	it('leaves out other days, and whole-day absence on another day', () => {
		expect(kinds([work('2026-11-25', '08:00', '09:00'), absentAllDay('2026-11-25', 'x')])).toEqual(
			[]
		);
	});
});

describe('absence in minutes (ADR 0025)', () => {
	it('is last on its day, without overlaps or gaps', () => {
		const entries = [
			absentFor(DAY, 300, 'sjukdom'),
			work(DAY, '08:00', '11:00'),
			absentFor('2026-11-25', 60, 'sjukdom')
		];
		expect(kinds(entries)).toEqual(['08:00–11:00', 'utan klockslag 300']);
		expect(firstOverlap(entries, DAY)).toBeNull();
	});
});

describe('firstOverlap', () => {
	it('names the first overlapping pair in order of start', () => {
		const pair = firstOverlap([work(DAY, '09:30', '10:15'), work(DAY, '09:00', '10:00')], DAY);
		expect(pair?.map(spanLabel)).toEqual(['09:00–10:00', '09:30–10:15']);
	});

	it('is null without overlap; touching end to start is not one', () => {
		expect(
			firstOverlap([work(DAY, '08:00', '09:00'), work(DAY, '09:00', '10:00')], DAY)
		).toBeNull();
	});
});

describe('daySum', () => {
	it('sums per assignment and counts an overlap twice', () => {
		const other = { ...work(DAY, '09:30', '10:15'), assignmentId: 'a2' };
		const sum = daySum(
			[
				work(DAY, '08:05', '09:00'),
				work(DAY, '09:00', '10:00'),
				other,
				work(DAY, '10:15', '11:45'),
				work(DAY, '12:30', '16:40')
			],
			DAY
		);
		// 55 + 60 + 90 + 250 = 455 min for a1, 45 for a2: the mockup's 8 h 20 min.
		expect(sum).toEqual({
			total: 500,
			perAssignment: [
				['a1', 455],
				['a2', 45]
			]
		});
	});

	it('counts only the part on the day and leaves out whole-day absence', () => {
		const late = work('2026-11-23', '22:00', '01:30', 'c1', DAY);
		expect(daySum([late, absentAllDay(DAY, 'semester')], DAY).total).toBe(90);
		expect(daySum([late], '2026-11-23').total).toBe(120);
	});

	it('counts absence with clock times as interval time', () => {
		expect(daySum([absentBetween(DAY, '13:00', '15:00', 'semester')], DAY).total).toBe(120);
		expect(daySum([absentFor(DAY, 300, 'sjukdom')], DAY).total).toBe(300);
		expect(daySum([absentFor('2026-11-25', 300, 'sjukdom')], DAY).total).toBe(0);
	});
});

describe('labels', () => {
	it('says a length in hours and minutes', () => {
		expect(minutesLabel(55)).toBe('55 min');
		expect(minutesLabel(90)).toBe('1 h 30 min');
		expect(minutesLabel(480)).toBe('8 h');
		expect(minutesLabel(0)).toBe('0 min');
	});

	it('names the day without the year', () => {
		expect(dayName(DAY)).toBe('Tisdag 24 november');
	});
});

describe('endWheelStart', () => {
	it('starts the end an hour after the start, round midnight, or at 16:00 without a start', () => {
		expect(endWheelStart('09:00')).toBe('10:00');
		expect(endWheelStart('23:30')).toBe('00:30');
		expect(endWheelStart('')).toBe('16:00');
	});
});

describe('parseClock', () => {
	it('reads 16:05, 16.05, 1605 and 9:30', () => {
		expect(['16:05', '16.05', '1605', ' 16:05 '].map(parseClock)).toEqual([
			'16:05',
			'16:05',
			'16:05',
			'16:05'
		]);
		expect(parseClock('9:30')).toBe('09:30');
	});

	it('refuses what is not a time', () => {
		for (const text of ['', '24:00', '16:60', 'fyra', '16']) expect(parseClock(text)).toBeNull();
	});
});

describe('parseSpan', () => {
	it('reads the start and end on the day', () => {
		expect(parseSpan(DAY, '08:05', '9.00')).toEqual({
			span: { start: at(DAY, '08:05'), end: at(DAY, '09:00') }
		});
	});

	it('reads an end not after the start as the next day', () => {
		expect(parseSpan(DAY, '22:00', '01:30')).toEqual({
			span: { start: at(DAY, '22:00'), end: at('2026-11-25', '01:30') }
		});
		expect(parseSpan(DAY, '22:00', '00:00')).toEqual({
			span: { start: at(DAY, '22:00'), end: at('2026-11-25', '00:00') }
		});
	});

	it('says which field is wrong', () => {
		expect(parseSpan(DAY, 'x', '09:00')).toEqual({
			error: { field: 'start', message: 'Skriv en tid som 16:05' }
		});
		expect(parseSpan(DAY, '08:00', '')).toEqual({
			error: { field: 'end', message: 'Skriv en tid som 16:05' }
		});
	});

	it('counts the real hours on the day summer time ends', () => {
		// 25 October 2026 has 25 hours: 01:00–10:00 is ten hours.
		const result = parseSpan('2026-10-25', '01:00', '10:00') as {
			span: { start: number; end: number };
		};
		expect((result.span.end - result.span.start) / 60_000).toBe(600);
	});
});

describe('overlapping', () => {
	const entries = [work(DAY, '09:00', '10:00'), absentAllDay(DAY, 'semester')];

	it('finds another interval the span overlaps', () => {
		const span = { start: at(DAY, '09:30'), end: at(DAY, '10:15') };
		expect(overlapping(entries, span, null)).toEqual({
			start: at(DAY, '09:00'),
			end: at(DAY, '10:00')
		});
	});

	it('ignores the interval itself and one that only touches', () => {
		const span = { start: at(DAY, '10:00'), end: at(DAY, '11:00') };
		expect(overlapping(entries, span, null)).toBeNull();
		const same = { start: at(DAY, '09:00'), end: at(DAY, '10:00') };
		expect(overlapping(entries, same, entries[0]!.id)).toBeNull();
	});
});

describe('a pause that has been (issue 115)', () => {
	const before = { start: at(DAY, '08:00'), end: at(DAY, '12:00') };
	const after = { start: at(DAY, '12:40'), end: at(DAY, '17:00') };

	it('moves both edges within the intervals around it', () => {
		expect(parsePauseSpan(DAY, '12:00', '12:30', before, after)).toEqual({
			span: { start: at(DAY, '12:00'), end: at(DAY, '12:30') }
		});
		expect(parsePauseSpan(DAY, '08:01', '16:59', before, after)).toEqual({
			span: { start: at(DAY, '08:01'), end: at(DAY, '16:59') }
		});
	});

	it('keeps a minute of each interval', () => {
		expect(parsePauseSpan(DAY, '08:00', '12:30', before, after)).toEqual({
			error: { field: 'start', message: 'Pausen kan börja tidigast 08:01' }
		});
		expect(parsePauseSpan(DAY, '12:00', '17:00', before, after)).toEqual({
			error: { field: 'end', message: 'Pausen kan sluta senast 16:59' }
		});
		// An end before the start reads as the next day, past the interval after.
		expect(parsePauseSpan(DAY, '12:30', '12:00', before, after)).toMatchObject({
			error: { field: 'end' }
		});
	});

	it('finds the intervals a gap lies between', () => {
		const first = work(DAY, '08:00', '12:00');
		const second = work(DAY, '12:40', '17:00');
		const rows = dayRows([second, first], DAY);
		expect(gapNeighbours(rows, { start: at(DAY, '12:00'), end: at(DAY, '12:40') })).toEqual({
			before: first,
			after: second
		});
		expect(gapNeighbours(rows, { start: at(DAY, '12:10'), end: at(DAY, '12:40') })).toBeNull();
	});
});

describe('absenceAssignments (ADR 0024)', () => {
	const none = freeDaysByDate([]);
	const half = (id: string, overrides = {}) =>
		assignment({
			id,
			employerId: 'e1',
			terms: [{ from: '2026-01-01', scopePercent: 50, workdayMinutes: 480 }],
			...overrides
		});
	const internal = assignment({
		id: 'internt-e1',
		employerId: 'e1',
		internal: true,
		terms: [{ from: '2026-01-01', scopePercent: 0, workdayMinutes: 480 }]
	});
	const ids = (list: { id: string }[]) => list.map((a) => a.id);

	it("shares the day on the employer's assignments with a norm, not the internal one", () => {
		// Two assignments at 50 %: 4 h each, the employment's 8 h together.
		const all = [half('a1'), half('a2'), internal, half('a3', { employerId: 'e2' })];
		expect(ids(absenceAssignments(all, all[0]!, '2026-11-24', none))).toEqual(['a1', 'a2']);
		// Chosen through the internal assignment, the same two get it.
		expect(ids(absenceAssignments(all, internal, '2026-11-24', none))).toEqual(['a1', 'a2']);
	});

	it('leaves out an assignment outside its dates, an archived one and one on a break', () => {
		const ended = half('a2', { endDate: '2026-11-20' });
		const archived = half('a3', { archived: true });
		const onBreak = half('a4', {
			terms: [
				{ from: '2026-01-01', scopePercent: 50, workdayMinutes: 480 },
				{ from: '2026-11-01', scopePercent: 0, workdayMinutes: 480 }
			]
		});
		const all = [half('a1'), ended, archived, onBreak];
		expect(ids(absenceAssignments(all, all[0]!, '2026-11-24', none))).toEqual(['a1']);
		expect(ids(absenceAssignments(all, all[0]!, '2026-11-20', none))).toEqual(['a1', 'a2']);
	});

	it('keeps the chosen assignment without an employer, and when none has a norm', () => {
		const old = assignment({ id: 'a9' });
		expect(ids(absenceAssignments([old, half('a1')], old, '2026-11-24', none))).toEqual(['a9']);
		// A Saturday: no norm anywhere.
		expect(ids(absenceAssignments([half('a1'), half('a2')], internal, '2026-11-28', none))).toEqual(
			['internt-e1']
		);
	});
});

describe('absenceDays (issue 118)', () => {
	const a1 = assignment();
	const none = freeDaysByDate([]);

	it("goes on past one assignment's end while another of the employer's lasts (ADR 0024)", () => {
		const ends = assignment({ id: 'a1', endDate: '2026-11-24' });
		const later = assignment({ id: 'a2', startDate: '2026-11-24', endDate: '2026-11-26' });
		// Monday 23 to Thursday 26 November, then both have ended.
		const days = absenceDays('2026-11-23', 10, [ends, later], none, []);
		expect(days.dates).toEqual(['2026-11-23', '2026-11-24', '2026-11-25', '2026-11-26']);
		expect(days.ended).toBe('2026-11-26');
		expect(absenceDays('2026-11-20', 2, [later], none, []).outside).toEqual([
			'2026-11-20',
			'2026-11-23'
		]);
	});

	it('takes five workdays from a Monday', () => {
		expect(absenceDays('2026-11-23', 5, [a1], none, []).dates).toEqual([
			'2026-11-23',
			'2026-11-24',
			'2026-11-25',
			'2026-11-26',
			'2026-11-27'
		]);
	});

	it('takes 21, 22 and 23 December 2026', () => {
		const days = absenceDays('2026-12-21', 3, [a1], none, []);
		expect(days.dates).toEqual(['2026-12-21', '2026-12-22', '2026-12-23']);
		expect(datesLabel(days.dates)).toBe('21, 22 och 23 december');
	});

	it('passes over Christmas Eve, Christmas, Boxing Day and the weekend from 23 December', () => {
		// 24 Thu eve, 25 Fri, 26 Sat, 27 Sun; 31 Thu eve, 1 Jan Fri holiday.
		const days = absenceDays('2026-12-23', 5, [a1], none, []);
		expect(days.dates).toEqual([
			'2026-12-23',
			'2026-12-28',
			'2026-12-29',
			'2026-12-30',
			'2027-01-04'
		]);
		expect(datesLabel(days.dates)).toBe('23, 28, 29 och 30 december, 4 januari');
	});

	it('passes over an extra day off, and counts an eve the owner works', () => {
		const freeDays = freeDaysByDate([
			{ date: '2026-11-25', name: 'Ledig', free: true },
			{ date: '2026-12-24', name: 'Julafton', free: false }
		]);
		expect(absenceDays('2026-11-24', 3, [a1], freeDays, []).dates).toEqual([
			'2026-11-24',
			'2026-11-26',
			'2026-11-27'
		]);
		expect(absenceDays('2026-12-23', 2, [a1], freeDays, []).dates).toEqual([
			'2026-12-23',
			'2026-12-24'
		]);
	});

	it('passes over a day that already has time or absence, without counting it', () => {
		const entries = [work('2026-11-24', '08:00', '09:00'), absentAllDay('2026-11-26', 'sjuk')];
		const days = absenceDays('2026-11-23', 3, [a1], none, entries);
		expect(days.dates).toEqual(['2026-11-23', '2026-11-25', '2026-11-27']);
		expect(days.taken).toEqual(['2026-11-24', '2026-11-26']);
	});

	it('counts an interval from the evening before as time on the day', () => {
		const late = work('2026-11-22', '22:00', '01:00', 'c1', '2026-11-23');
		expect(absenceDays('2026-11-23', 1, [a1], none, [late]).taken).toEqual(['2026-11-23']);
	});

	it('stops where the assignment ends, and passes over days before it starts', () => {
		const short = assignment({ startDate: '2026-11-25', endDate: '2026-11-26' });
		const days = absenceDays('2026-11-24', 5, [short], none, []);
		expect(days.dates).toEqual(['2026-11-25', '2026-11-26']);
		expect(days.outside).toEqual(['2026-11-24']);
		expect(days.ended).toBe('2026-11-26');
	});

	it('takes at most 30 workdays', () => {
		const days = absenceDays('2026-11-02', 45, [a1], none, []);
		expect(days.dates).toHaveLength(ABSENCE_DAYS_MAX);
		expect(days.dates.at(-1)).toBe('2026-12-11');
	});
});

describe('newIntervalSpan', () => {
	const today = '2026-12-02';
	const now = at(today, '14:20') + 35_000;
	const span = (start: string, end: string, endDate = today) => ({
		start: at(today, start),
		end: at(endDate, end)
	});
	const withDay = assignment({
		standardDay: [
			{ kind: 'pause', start: '07:30', end: '07:45', codeId: '' },
			{ start: '09:00', end: '12:00', codeId: 'c1' }
		]
	});

	it('starts where the day’s latest interval ended and ends now, cut to the minute', () => {
		const entries = [work(today, '08:00', '12:00'), work(today, '12:30', '13:15')];
		expect(newIntervalSpan({ date: today, now, entries })).toEqual(span('13:15', '14:20'));
	});

	it('an empty day starts at the standard day’s first pass, not its pause', () => {
		expect(newIntervalSpan({ date: today, now, entries: [], assignment: withDay })).toEqual(
			span('09:00', '14:20')
		);
	});

	it('without a standard day at 08:00', () => {
		expect(newIntervalSpan({ date: today, now, entries: [] })).toEqual(span('08:00', '14:20'));
	});

	it('an hour after the start when now is not after it', () => {
		const early = at(today, '07:10');
		expect(newIntervalSpan({ date: today, now: early, entries: [] })).toEqual(
			span('08:00', '09:00')
		);
	});

	it('starts at the next whole minute after an interval that ended within one', () => {
		const stopped = {
			...work(today, '12:00', '12:00'),
			time: {
				kind: 'interval' as const,
				start: at(today, '12:00'),
				end: at(today, '13:15') + 23_000
			}
		};
		expect(newIntervalSpan({ date: today, now, entries: [stopped] })).toEqual(
			span('13:16', '14:20')
		);
	});

	it('another day ends an hour after the start', () => {
		const entries = [work('2026-11-30', '08:00', '16:30')];
		expect(newIntervalSpan({ date: '2026-11-30', now, entries })).toEqual({
			start: at('2026-11-30', '16:30'),
			end: at('2026-11-30', '17:30')
		});
	});

	it('leaves out an interval that ends the next day, and one that has not ended yet', () => {
		const entries = [
			work(today, '22:00', '01:00', 'c1', '2026-12-03'),
			work('2026-12-01', '22:00', '00:30', 'c1', today),
			{
				...work(today, '13:00', '13:00'),
				time: { kind: 'interval' as const, start: at(today, '13:00'), end: now + 60_000 }
			}
		];
		expect(newIntervalSpan({ date: today, now, entries })).toEqual(span('00:30', '14:20'));
	});
});

describe('overlapFix (issue 117)', () => {
	const other = work(DAY, '12:30', '18:02');
	const span = (start: string, end: string) => ({ start: at(DAY, start), end: at(DAY, end) });
	const times = (fix: ReturnType<typeof overlapFix>) =>
		fix?.changes.map(([before, after]) => [
			before?.id ?? null,
			after.id,
			spanLabel(after.time as never)
		]);

	it('splits the other in two when the span lies inside it', () => {
		const fix = overlapFix([other], span('15:00', '16:00'), null, 'ny');
		expect(fix?.kind).toBe('split');
		expect(times(fix)).toEqual([
			[other.id, other.id, '12:30–15:00'],
			[null, 'ny', '16:00–18:02']
		]);
	});

	it('cuts the other short over its end or its start, also from the same start', () => {
		expect(times(overlapFix([other], span('17:00', '19:00'), null, 'ny'))).toEqual([
			[other.id, other.id, '12:30–17:00']
		]);
		expect(times(overlapFix([other], span('11:00', '13:00'), null, 'ny'))).toEqual([
			[other.id, other.id, '13:00–18:02']
		]);
		expect(times(overlapFix([other], span('12:30', '13:00'), null, 'ny'))).toEqual([
			[other.id, other.id, '13:00–18:02']
		]);
	});

	it('nothing when it covers the other, overlaps two, none, only itself or the running timer', () => {
		expect(overlapFix([other], span('12:00', '19:00'), null, 'ny')).toBeNull();
		const second = work(DAY, '19:00', '20:00');
		expect(overlapFix([other, second], span('18:00', '19:30'), null, 'ny')).toBeNull();
		expect(overlapFix([other], span('08:00', '09:00'), null, 'ny')).toBeNull();
		expect(overlapFix([other], span('13:00', '14:00'), other.id, 'ny')).toBeNull();
		expect(overlapFix([other], span('13:00', '14:00'), null, 'ny', other.id)).toBeNull();
		expect(
			overlapFix([absentAllDay(DAY, 'semester')], span('13:00', '14:00'), null, 'ny')
		).toBeNull();
	});
});
