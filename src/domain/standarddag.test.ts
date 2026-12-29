import { describe, expect, it } from 'vitest';
import { freeDaysByDate } from './helgdagar.ts';
import {
	slotProblem,
	slotProblems,
	sortedSlots,
	standardDayPauses,
	standardDayRest,
	standardDaySuggestion,
	type SuggestionInput
} from './standarddag.ts';
import {
	absentAllDay,
	absentFor,
	assignment,
	at,
	code,
	receiverReport,
	report,
	scopedReceiver,
	work
} from './testdata.ts';

// Made-up days. Monday 23 November 2026 is an ordinary workday; "today" is Wednesday 25 November.
const MONDAY = '2026-11-23';
const day = [
	{ start: '08:00', end: '12:00', codeId: 'c1' },
	{ start: '12:45', end: '16:45', codeId: 'c2' }
];
const a1 = assignment({ standardDay: day });
const codes = { a1: [code('c1'), code('c2')] };

const input = (overrides: Partial<SuggestionInput> = {}): SuggestionInput => ({
	date: MONDAY,
	today: '2026-11-25',
	assignments: [a1],
	codes,
	entries: [],
	pauses: [],
	freeDays: new Map(),
	reports: [],
	...overrides
});

describe('standardDaySuggestion', () => {
	it('suggests the standard day on an empty workday', () => {
		expect(standardDaySuggestion(input())).toEqual([
			{ assignmentId: 'a1', codeId: 'c1', start: at(MONDAY, '08:00'), end: at(MONDAY, '12:00') },
			{ assignmentId: 'a1', codeId: 'c2', start: at(MONDAY, '12:45'), end: at(MONDAY, '16:45') }
		]);
	});

	it('places the slots in Swedish summer time', () => {
		// Monday 15 June 2026: 08:00 summer time is 06:00 UTC.
		const [first] = standardDaySuggestion(input({ date: '2026-06-15' }));
		expect(new Date(first!.start).toISOString()).toBe('2026-06-15T06:00:00.000Z');
	});

	it.each([
		['a Saturday', '2026-11-21', '2026-11-25'],
		['a holiday', '2026-01-06', '2026-11-25'],
		['a free eve', '2026-12-24', '2026-12-31'],
		['a coming day', '2026-11-26', '2026-11-25']
	])('suggests nothing on %s', (_, date, today) => {
		expect(standardDaySuggestion(input({ date, today }))).toEqual([]);
	});

	it('suggests nothing on an extra day off, but on a worked eve', () => {
		const off = freeDaysByDate([{ date: MONDAY, free: true, name: 'Ledig' }]);
		expect(standardDaySuggestion(input({ freeDays: off }))).toEqual([]);
		const eve = '2026-12-24';
		const worked = freeDaysByDate([{ date: eve, free: false, name: 'Jobbar' }]);
		expect(standardDaySuggestion(input({ date: eve, today: eve, freeDays: worked }))).toHaveLength(
			2
		);
	});

	it('suggests nothing on a day with time, absence or a pause', () => {
		expect(standardDaySuggestion(input({ entries: [work(MONDAY, '09:00', '10:00')] }))).toEqual([]);
		expect(standardDaySuggestion(input({ entries: [absentAllDay(MONDAY, 'semester')] }))).toEqual(
			[]
		);
		expect(
			standardDaySuggestion(
				input({ pauses: [{ start: at(MONDAY, '12:00'), end: at(MONDAY, '12:30') }] })
			)
		).toEqual([]);
	});

	it('leaves out an assignment whose week is sent or unlocked', () => {
		for (const status of ['sent', 'unlocked'] as const) {
			const reports = [report('2026-W48', status, [0, 0, 0, 0, 0, 0, 0])];
			expect(standardDaySuggestion(input({ reports }))).toEqual([]);
		}
		const draft = [report('2026-W48', 'draft', [0, 0, 0, 0, 0, 0, 0])];
		expect(standardDaySuggestion(input({ reports: draft }))).toHaveLength(2);
	});

	it('leaves out an assignment on a day that a sent period locks (ADR 0024)', () => {
		const employed = { ...a1, employerId: 'g1' };
		const periods = (from: string, to: string) => ({
			weeks: [],
			periods: {
				assignments: [employed],
				receivers: [scopedReceiver()],
				reports: [receiverReport(from, to, 'sent')]
			}
		});
		const on = (reports: SuggestionInput['reports']) =>
			standardDaySuggestion(input({ assignments: [employed], reports }));
		expect(on(periods('2026-11-16', MONDAY))).toEqual([]);
		// The period ended the day before: the day is open, though the week is the same.
		expect(on(periods('2026-11-16', '2026-11-22'))).toHaveLength(2);
	});

	it('leaves out archived, not started and ended assignments, and archived codes', () => {
		const archived = assignment({ id: 'a2', archived: true, standardDay: day });
		const later = assignment({ id: 'a3', startDate: '2026-12-01', standardDay: day });
		const ended = assignment({ id: 'a4', endDate: '2026-11-20', standardDay: day });
		const result = standardDaySuggestion(
			input({
				assignments: [a1, archived, later, ended],
				codes: { ...codes, a1: [code('c1'), code('c2', { archived: true })] }
			})
		);
		expect(result.map((s) => [s.assignmentId, s.codeId])).toEqual([['a1', 'c1']]);
	});

	it('takes the assignments in their order and the slots by start', () => {
		const a2 = assignment({
			id: 'a2',
			order: 0,
			standardDay: [{ start: '13:00', end: '15:00', codeId: 'k1' }]
		});
		const first = assignment({ order: 1, standardDay: [...day].reverse() });
		const result = standardDaySuggestion(
			input({
				assignments: [first, a2],
				codes: { ...codes, a2: [code('k1', { assignmentId: 'a2' })] }
			})
		);
		expect(result.map((s) => s.codeId)).toEqual(['k1', 'c1', 'c2']);
	});

	it('suggests nothing without a standard day', () => {
		expect(standardDaySuggestion(input({ assignments: [assignment()] }))).toEqual([]);
	});
});

describe('standardDaySuggestion with pauses (issue 104)', () => {
	const pause = (start: string, end: string) => ({
		start,
		end,
		codeId: '',
		kind: 'pause' as const
	});
	const pass = { start: '08:00', end: '17:00', codeId: 'c1' };
	const spans = (a: ReturnType<typeof assignment>[]) =>
		standardDaySuggestion(input({ assignments: a })).map((s) => [
			s.assignmentId,
			new Date(s.start).toISOString().slice(11, 16),
			new Date(s.end).toISOString().slice(11, 16)
		]);

	it('cuts the lunch out of the pass: 08:00–17:00 with 12:00–12:30 is 4 h + 4,5 h', () => {
		// Monday 23 November is winter time: 08:00 is 07:00 UTC.
		const a = assignment({ standardDay: [pass, pause('12:00', '12:30')] });
		expect(spans([a])).toEqual([
			['a1', '07:00', '11:00'],
			['a1', '11:30', '16:00']
		]);
		const [first, second] = standardDaySuggestion(input({ assignments: [a] }));
		expect((first!.end - first!.start + second!.end - second!.start) / 60_000).toBe(510);
	});

	it('cuts two pauses, and a pause at the start leaves one part', () => {
		const two = assignment({
			standardDay: [pause('15:00', '15:15'), pass, pause('12:00', '12:30')]
		});
		expect(spans([two])).toEqual([
			['a1', '07:00', '11:00'],
			['a1', '11:30', '14:00'],
			['a1', '14:15', '16:00']
		]);
		const atStart = assignment({ standardDay: [pass, pause('08:00', '08:30')] });
		expect(spans([atStart])).toEqual([['a1', '07:30', '16:00']]);
	});

	it('cuts only its own assignment’s passes', () => {
		const a = assignment({ standardDay: [pass, pause('12:00', '12:30')] });
		const b = assignment({
			id: 'a2',
			order: 1,
			standardDay: [{ start: '17:00', end: '18:00', codeId: 'k1' }]
		});
		const result = standardDaySuggestion(
			input({
				assignments: [a, b],
				codes: { ...codes, a2: [code('k1', { assignmentId: 'a2' })] }
			})
		);
		expect(result.map((s) => s.assignmentId)).toEqual(['a1', 'a1', 'a2']);
	});

	it('gives the pauses, also at the edge of a pass, but not one on an archived code’s pass', () => {
		const a = assignment({ standardDay: [pass, pause('16:30', '17:00'), pause('12:00', '12:30')] });
		expect(standardDayPauses(input({ assignments: [a] }))).toEqual([
			{ start: at(MONDAY, '12:00'), end: at(MONDAY, '12:30') },
			{ start: at(MONDAY, '16:30'), end: at(MONDAY, '17:00') }
		]);
		expect(spans([a])).toEqual([
			['a1', '07:00', '11:00'],
			['a1', '11:30', '15:30']
		]);
		const archived = { a1: [code('c1', { archived: true })] };
		expect(standardDayPauses(input({ assignments: [a], codes: archived }))).toEqual([]);
		expect(
			standardDayPauses(
				input({
					assignments: [a],
					pauses: [{ start: at(MONDAY, '12:00'), end: at(MONDAY, '12:30') }]
				})
			)
		).toEqual([]);
	});

	it('places the pause in Swedish summer time', () => {
		const a = assignment({ standardDay: [pass, pause('12:00', '12:30')] });
		const [first] = standardDaySuggestion(input({ date: '2026-06-15', assignments: [a] }));
		expect(new Date(first!.end).toISOString()).toBe('2026-06-15T10:00:00.000Z');
	});
});

describe('slotProblem', () => {
	const lunch = [{ start: '08:00', end: '12:00', codeId: 'c1' }];
	it('wants the end after the start', () => {
		expect(slotProblem({ start: '12:00', end: '12:00', codeId: 'c1' }, [])).toBe('order');
		expect(slotProblem({ start: '13:00', end: '12:00', codeId: 'c1' }, [])).toBe('order');
	});

	it('refuses an overlap but allows slots that meet', () => {
		expect(slotProblem({ start: '11:30', end: '13:00', codeId: 'c1' }, lunch)).toBe('overlap');
		expect(slotProblem({ start: '12:00', end: '13:00', codeId: 'c1' }, lunch)).toBeNull();
	});

	const pause = (start: string, end: string) => ({
		start,
		end,
		codeId: '',
		kind: 'pause' as const
	});

	it('wants a pause within a pass, and a pass may hold it', () => {
		expect(slotProblem(pause('10:00', '10:30'), lunch)).toBeNull();
		expect(slotProblem(pause('08:00', '12:00'), lunch)).toBeNull();
		expect(slotProblem(pause('11:45', '12:15'), lunch)).toBe('outside');
		expect(slotProblem(pause('12:00', '12:30'), lunch)).toBe('outside');
		expect(slotProblem(lunch[0]!, [pause('10:00', '10:30')])).toBeNull();
	});

	it('refuses a pause that overlaps another pause', () => {
		expect(slotProblem(pause('10:15', '10:45'), [...lunch, pause('10:00', '10:30')])).toBe(
			'overlap'
		);
		expect(slotProblem(pause('10:30', '11:00'), [...lunch, pause('10:00', '10:30')])).toBeNull();
	});

	it('finds the pause left outside when its pass shrinks', () => {
		expect(
			slotProblems([{ start: '08:00', end: '11:00', codeId: 'c1' }, pause('11:30', '12:00')])
		).toEqual([null, 'outside']);
	});
});

describe('sortedSlots', () => {
	it('takes a pass before a pause with the same start', () => {
		const p = { start: '08:00', end: '08:30', codeId: '', kind: 'pause' as const };
		const w = { start: '08:00', end: '12:00', codeId: 'c1' };
		expect(sortedSlots([p, w])).toEqual([w, p]);
	});
});

describe('standardDayRest (issue 117)', () => {
	const withLunch = assignment({
		standardDay: [
			{ start: '08:00', end: '17:00', codeId: 'c1' },
			{ kind: 'pause', start: '12:00', end: '12:30', codeId: '' }
		]
	});
	const rest = (overrides: Partial<SuggestionInput> = {}, timerStart: number | null = null) =>
		standardDayRest({ ...input({ assignments: [withLunch], ...overrides }), timerStart }).map(
			(s) => [s.start, s.end]
		);
	const span = (start: string, end: string) => [at(MONDAY, start), at(MONDAY, end)];

	it('is empty on a day the owner went home sick (issue 187)', () => {
		const entries = [work(MONDAY, '08:00', '11:00'), absentFor(MONDAY, 300, 'sjukdom')];
		expect(rest({ entries })).toEqual([]);
	});

	it('cuts the day’s time and the standard pause out of the passes', () => {
		expect(rest({ entries: [work(MONDAY, '09:00', '10:30')] })).toEqual([
			span('08:00', '09:00'),
			span('10:30', '12:00'),
			span('12:30', '17:00')
		]);
	});

	it('over the pause: what is on both sides of it is left', () => {
		expect(rest({ entries: [work(MONDAY, '11:00', '13:00')] })).toEqual([
			span('08:00', '11:00'),
			span('13:00', '17:00')
		]);
	});

	it('leaves out a part under 15 minutes, and a pass that is covered whole', () => {
		expect(rest({ entries: [work(MONDAY, '08:10', '12:00')] })).toEqual([span('12:30', '17:00')]);
		expect(
			rest({ entries: [work(MONDAY, '08:00', '12:00'), work(MONDAY, '12:30', '16:50')] })
		).toEqual([]);
	});

	it('nothing when the day already has the standard day’s time, at other hours', () => {
		expect(rest({ entries: [work(MONDAY, '10:00', '18:30')] })).toEqual([]);
	});

	it('the day’s pauses are not filled', () => {
		const entries = [work(MONDAY, '09:00', '10:00'), work(MONDAY, '11:00', '12:00')];
		const pauses = [{ start: at(MONDAY, '10:00'), end: at(MONDAY, '11:00') }];
		expect(rest({ entries, pauses })).toEqual([span('08:00', '09:00'), span('12:30', '17:00')]);
		expect(rest({ entries })).toEqual([
			span('08:00', '09:00'),
			span('10:00', '11:00'),
			span('12:30', '17:00')
		]);
	});

	it('nothing for an empty day, whole-day absence, a sent week, or today while the timer runs', () => {
		expect(rest()).toEqual([]);
		expect(
			rest({ entries: [work(MONDAY, '09:00', '10:00'), absentAllDay(MONDAY, 'semester')] })
		).toEqual([]);
		expect(
			rest({
				entries: [work(MONDAY, '09:00', '10:00')],
				reports: [report('2026-W48', 'sent', [0, 0, 0, 0, 0, 0, 0])]
			})
		).toEqual([]);
		const today = { date: MONDAY, today: MONDAY, entries: [work(MONDAY, '09:00', '10:00')] };
		expect(rest(today, at(MONDAY, '10:15'))).toEqual([]);
		expect(rest(today)).toHaveLength(3);
		// A timer from the evening before still runs over the day: its time is not stored yet.
		const tuesday = { ...today, today: '2026-11-24' };
		expect(rest(tuesday, at('2026-11-22', '18:00'))).toEqual([]);
		// One started the next day has nothing to do with it.
		expect(rest(tuesday, at('2026-11-24', '08:00'))).toHaveLength(3);
	});
});
