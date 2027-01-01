import { linesMinutes } from './vecka.ts';
import { describe, expect, it } from 'vitest';
import { absenceCountings, timeByDay, type DayTime } from './flex.ts';
import { freeDaysByDate } from './helgdagar.ts';
import {
	draftReport,
	inScope,
	periodReportId,
	sentReport,
	periodReport,
	scopeAssignments,
	setOverride,
	suggestedMinutes,
	suggestPeriod
} from './periodforslag.ts';
import {
	absenceTypes,
	absentAllDay,
	assignment,
	employer,
	receiver,
	scopedReceiver,
	workFor
} from './testdata.ts';
import type { Assignment, Entry, Id, IsoDate, Receiver, SuggestionMode } from './types.ts';
import { suggestWeek } from './veckoforslag.ts';

const none = freeDaysByDate([]);
const countings = absenceCountings(absenceTypes);

// Two customer assignments at half time each and the employer's internal one at 0 %.
const half = [{ from: '2026-01-01', scopePercent: 50, workdayMinutes: 480 }];
const a1 = assignment({ id: 'a1', employerId: 'g1', customerId: 'k1', terms: half, order: 0 });
const a2 = assignment({ id: 'a2', employerId: 'g1', customerId: 'k2', terms: half, order: 1 });
const internal = assignment({
	id: 'int',
	employerId: 'g1',
	terms: [{ from: '2026-01-01', scopePercent: 0, workdayMinutes: 480 }],
	order: 2
});
const other = assignment({ id: 'x', employerId: 'g2', customerId: 'k1', order: 3 });
const all = [a1, a2, internal, other];

const on = (assignmentId: Id, entry: Entry): Entry => ({ ...entry, assignmentId });

const daysOf = (assignments: readonly Assignment[], entries: readonly Entry[]) =>
	new Map<Id, Map<IsoDate, DayTime>>(
		assignments.map((a) => [a.id, timeByDay(a, entries, none, countings)])
	);

const suggest = (
	entries: Entry[],
	from: IsoDate,
	to: IsoDate,
	mode: SuggestionMode,
	r: Receiver = scopedReceiver({ mapping: { ...scopedReceiver().mapping, c3: 'R-arbete' } })
) =>
	suggestPeriod({
		receiver: r,
		from,
		to,
		assignments: all,
		employers: [],
		days: daysOf(all, entries),
		freeDays: none,
		mode
	});

describe('scope', () => {
	it('gives the employer every assignment of its own, in their order', () => {
		expect(scopeAssignments({ kind: 'employer', id: 'g1' }, [other, internal, a2, a1])).toEqual([
			a1,
			a2,
			internal
		]);
	});

	it('gives the customer its assignments, whoever the employer is', () => {
		expect(scopeAssignments({ kind: 'customer', id: 'k1' }, all)).toEqual([a1, other]);
	});

	it('gives another receiver one assignment', () => {
		expect(inScope({ kind: 'assignment', id: 'a2' }, a2)).toBe(true);
		expect(inScope({ kind: 'assignment', id: 'a2' }, a1)).toBe(false);
	});
});

describe('suggestPeriod', () => {
	// Monday 14 December 2026: 4:10 for customer one, 3:20 for customer two and 1:00 internal.
	const monday = [
		on('a1', workFor('2026-12-14', '4:10', 'c1')),
		on('a2', workFor('2026-12-14', '3:20', 'c3')),
		on('int', workFor('2026-12-14', '1:00', 'i1'))
	];

	it('reports actual time per quarter on the receiver’s rows', () => {
		const s = suggest(monday, '2026-12-14', '2026-12-20', 'actualQuarter');
		expect(s.dates).toHaveLength(7);
		expect(suggestedMinutes(s, 'R-arbete', '2026-12-14')).toBe(255 + 195); // 4:15 + 3:15
		expect(suggestedMinutes(s, 'R-internt', '2026-12-14')).toBe(60);
		expect(s.actual).toBe(250 + 200 + 60);
		expect(s.norm).toBe(5 * 480); // 50 % + 50 % + 0 %, five workdays
		expect(s.unmapped).toEqual([]);
	});

	it('fills the day against the sum of the assignments’ norms, not assignment by assignment', () => {
		// Rounded: 4:15 + 3:15 + 1:00 = 8:30 against 8:00. The code with the most time gives way.
		const s = suggest(monday, '2026-12-14', '2026-12-20', 'fillNorm');
		const report = periodReport(s, scopedReceiver(), []);
		expect(report.byAssignment).toEqual({ a1: 225, a2: 195, int: 60 });
		expect(report.lines).toEqual([
			{ rowId: 'R-arbete', minutesPerDay: [420, 0, 0, 0, 0, 0, 0] },
			{ rowId: 'R-internt', minutesPerDay: [60, 0, 0, 0, 0, 0, 0] }
		]);
		expect(linesMinutes(report.lines)).toBe(480);
	});

	it('keeps internal time on a day without other work: it fills the employment’s day', () => {
		const s = suggest(
			[on('int', workFor('2026-12-15', '6:00', 'i1'))],
			'2026-12-14',
			'2026-12-20',
			'fillNorm'
		);
		expect(suggestedMinutes(s, 'R-internt', '2026-12-15')).toBe(480);
	});

	describe('with the employment’s norm (issue 216)', () => {
		const g1 = employer({
			terms: [{ from: '2026-01-01', scopePercent: 100, workdayMinutes: 480 }]
		});
		const fill = (
			entries: Entry[],
			employers = [g1],
			r = scopedReceiver(),
			list = [a1, internal]
		) => {
			const s = suggestPeriod({
				receiver: r,
				from: '2026-12-14',
				to: '2026-12-20',
				assignments: list,
				employers,
				days: daysOf(list, entries),
				freeDays: none,
				mode: 'fillNorm'
			});
			return periodReport(s, r, []).byAssignment;
		};
		const day = (customer: string, own: string) => [
			on('a1', workFor('2026-12-14', customer, 'c1')),
			on('int', workFor('2026-12-14', own, 'i1'))
		];

		it('reports internal time beside an assignment at half time, up to the employment’s norm', () => {
			expect(fill(day('4:00', '4:00'))).toEqual({ a1: 240, int: 240 });
			// 4:00 + 5:00 against 8:00: the code with the most time gives way.
			expect(fill(day('4:00', '5:00'))).toEqual({ a1: 240, int: 240 });
			// Seven minutes short of eight hours is eight hours to the quarter.
			expect(fill(day('4:00', '3:53'))).toEqual({ a1: 240, int: 240 });
		});

		it('fills a day below the norm to the assignments’ norm only', () => {
			expect(fill([on('a1', workFor('2026-12-14', '3:00', 'c1'))])).toEqual({ a1: 240, int: 0 });
			expect(fill([on('a1', workFor('2026-12-14', '4:00', 'c1'))])).toEqual({ a1: 240, int: 0 });
		});

		it('reports a customer’s long day to the employer, whose day has room for it', () => {
			// Six hours at half time and nothing internal: the employer gets 6 h, the customer 4 h.
			const long = [on('a1', workFor('2026-12-14', '6:00', 'c1'))];
			expect(fill(long)).toEqual({ a1: 360, int: 0 });
			const customer = scopedReceiver({ scope: { kind: 'customer', id: 'k1' } });
			expect(fill(long, [g1], customer)).toEqual({ a1: 240 });
		});

		it('reports nothing on a day off, and fills as before for an employer without periods', () => {
			expect(fill([on('int', workFor('2026-12-19', '2:00', 'i1'))])).toEqual({ a1: 0, int: 0 });
			expect(fill(day('4:00', '4:00'), [employer()])).toEqual({ a1: 0, int: 240 });
		});

		it('does not change the customer’s report', () => {
			const customer = scopedReceiver({ scope: { kind: 'customer', id: 'k1' } });
			expect(fill(day('6:00', '2:00'), [g1], customer)).toEqual({ a1: 240 });
		});
	});

	it('reports nothing on a weekend in fill mode, and the time in actual mode', () => {
		const saturday = [on('a1', workFor('2026-12-19', '2:00', 'c1'))];
		expect(suggest(saturday, '2026-12-14', '2026-12-20', 'fillNorm').parts).toEqual([]);
		expect(
			suggestedMinutes(
				suggest(saturday, '2026-12-14', '2026-12-20', 'actualQuarter'),
				'R-arbete',
				'2026-12-19'
			)
		).toBe(120);
	});

	it('puts whole-day absence on its row at each assignment’s norm', () => {
		const s = suggest(
			[
				on('a1', absentAllDay('2026-12-16', 'semester')),
				on('a2', absentAllDay('2026-12-16', 'semester'))
			],
			'2026-12-14',
			'2026-12-20',
			'fillNorm'
		);
		expect(s.parts).toEqual([
			{ rowId: 'R-ledigt', date: '2026-12-16', assignmentId: 'a1', minutes: 240 },
			{ rowId: 'R-ledigt', date: '2026-12-16', assignmentId: 'a2', minutes: 240 }
		]);
	});

	it('gives the customer only its own assignment, on its own rows', () => {
		const customer = scopedReceiver({
			id: 'm2',
			scope: { kind: 'customer', id: 'k1' },
			rows: [{ id: 'K-1', name: 'Projekt 4711' }],
			mapping: { c1: 'K-1' },
			breakAtMonthEnd: false
		});
		// `other` is the same customer through another employer, without time here.
		const s = suggest(monday, '2026-12-14', '2026-12-20', 'actualQuarter', customer);
		expect(s.assignments.map((a) => a.id)).toEqual(['a1', 'x']);
		expect(s.parts).toEqual([
			{ rowId: 'K-1', date: '2026-12-14', assignmentId: 'a1', minutes: 255 }
		]);
		expect(s.actual).toBe(250);
	});

	it('says what has time but no row, and leaves it out', () => {
		const s = suggest(monday, '2026-12-14', '2026-12-20', 'actualQuarter', scopedReceiver());
		expect(s.unmapped).toEqual(['c3']);
		expect(suggestedMinutes(s, 'R-arbete', '2026-12-14')).toBe(255);
	});

	it('treats a mapping to a row the receiver no longer has as no row', () => {
		const r = scopedReceiver({ rows: [{ id: 'R-arbete', name: 'Arbete' }] });
		expect(suggest(monday, '2026-12-14', '2026-12-20', 'actualQuarter', r).unmapped).toEqual([
			'c3',
			'i1'
		]);
	});

	it('takes a short period at a month end: 28–31 December is four columns', () => {
		const s = suggest(
			[
				on('a1', workFor('2026-12-28', '4:00', 'c1')),
				on('a1', workFor('2027-01-01', '4:00', 'c1')) // outside the period
			],
			'2026-12-28',
			'2026-12-31',
			'actualQuarter'
		);
		expect(s.dates).toEqual(['2026-12-28', '2026-12-29', '2026-12-30', '2026-12-31']);
		expect(periodReport(s, scopedReceiver(), []).lines).toEqual([
			{ rowId: 'R-arbete', minutesPerDay: [240, 0, 0, 0] }
		]);
		expect(s.norm).toBe(3 * 480); // New Year’s Eve is a day off by default
	});

	it('takes a long period: the week and the Monday that ends November, eight columns', () => {
		const s = suggest(
			[
				on('a1', workFor('2026-11-23', '4:00', 'c1')),
				on('a1', workFor('2026-11-30', '4:00', 'c1'))
			],
			'2026-11-23',
			'2026-11-30',
			'actualQuarter'
		);
		expect(periodReport(s, scopedReceiver(), []).lines).toEqual([
			{ rowId: 'R-arbete', minutesPerDay: [240, 0, 0, 0, 0, 0, 0, 240] }
		]);
		expect(s.norm).toBe(6 * 480);
	});

	it('equals the old week suggestion for one assignment and a whole week', () => {
		const single = assignment({ id: 'a1', employerId: 'g1' });
		const entries = [
			workFor('2026-12-14', '4:10', 'c1'),
			workFor('2026-12-14', '3:07', 'c2'),
			workFor('2026-12-15', '9:22', 'c1'),
			absentAllDay('2026-12-16', 'semester'),
			workFor('2026-12-17', '2:00', 'c2'),
			workFor('2026-12-19', '1:00', 'c1')
		];
		const days = timeByDay(single, entries, none, countings);
		for (const mode of ['fillNorm', 'actualQuarter'] as const) {
			const old = suggestWeek({
				assignment: single,
				receiver: receiver(),
				week: '2026-W51',
				days,
				freeDays: none,
				mode
			});
			const r = scopedReceiver({ rows: receiver().codes, mapping: receiver().mapping });
			const s = suggestPeriod({
				receiver: r,
				from: '2026-12-14',
				to: '2026-12-20',
				assignments: [single],
				employers: [],
				days: new Map([[single.id, days]]),
				freeDays: none,
				mode
			});
			expect(periodReport(s, r, []).lines).toEqual(
				old.lines.map((l) => ({ rowId: l.receiverCodeId, minutesPerDay: [...l.minutesPerDay] }))
			);
		}
	});
});

describe('overrides', () => {
	const entries = [
		on('a1', workFor('2026-12-14', '5:00', 'c1')),
		on('a2', workFor('2026-12-14', '3:00', 'c3')),
		on('a1', workFor('2026-12-15', '4:00', 'c1'))
	];
	const r = scopedReceiver({ mapping: { ...scopedReceiver().mapping, c3: 'R-arbete' } });
	const s = suggest(entries, '2026-12-14', '2026-12-20', 'actualQuarter', r);

	it('keeps a changed cell and lets the others follow the suggestion', () => {
		const overrides = setOverride([], s, 'R-arbete', '2026-12-14', 450);
		expect(overrides).toEqual([{ rowId: 'R-arbete', date: '2026-12-14', minutes: 450 }]);
		// Tuesday is corrected afterwards: the suggestion follows, Monday's change stays.
		const later = suggest(
			[...entries, on('a1', workFor('2026-12-15', '1:00', 'c2'))],
			'2026-12-14',
			'2026-12-20',
			'actualQuarter',
			r
		);
		expect(periodReport(later, r, overrides).lines).toEqual([
			{ rowId: 'R-arbete', minutesPerDay: [450, 300, 0, 0, 0, 0, 0] }
		]);
	});

	it('takes less time off the assignment with the most in the cell first', () => {
		const report = periodReport(s, r, [{ rowId: 'R-arbete', date: '2026-12-14', minutes: 450 }]);
		expect(report.byAssignment).toEqual({ a1: 270 + 240, a2: 180, int: 0 });
	});

	it('goes on to the next assignment when the first has no more to give', () => {
		const report = periodReport(s, r, [{ rowId: 'R-arbete', date: '2026-12-14', minutes: 60 }]);
		expect(report.byAssignment).toEqual({ a1: 0 + 240, a2: 60, int: 0 });
	});

	it('gives more time to the assignment with the most in the cell', () => {
		const report = periodReport(s, r, [{ rowId: 'R-arbete', date: '2026-12-14', minutes: 510 }]);
		expect(report.byAssignment).toEqual({ a1: 330 + 240, a2: 180, int: 0 });
	});

	it('gives time in an empty cell to the assignment with the most on the row', () => {
		const report = periodReport(s, r, [{ rowId: 'R-arbete', date: '2026-12-16', minutes: 120 }]);
		expect(report.byAssignment).toEqual({ a1: 300 + 240 + 120, a2: 180, int: 0 });
		expect(report.lines[0]!.minutesPerDay).toEqual([480, 240, 120, 0, 0, 0, 0]);
	});

	it('gives time on a row without any time to the first assignment in the scope', () => {
		const report = periodReport(s, r, [{ rowId: 'R-internt', date: '2026-12-16', minutes: 60 }]);
		expect(report.byAssignment).toEqual({ a1: 300 + 240 + 60, a2: 180, int: 0 });
		expect(report.lines.map((l) => l.rowId)).toEqual(['R-arbete', 'R-internt']);
	});

	it('drops the override when the cell is set back to the suggestion', () => {
		const changed = setOverride([], s, 'R-arbete', '2026-12-14', 450);
		expect(setOverride(changed, s, 'R-arbete', '2026-12-14', 480)).toEqual([]);
	});

	it('keeps a cell set to zero, and holds a cell within a day', () => {
		expect(setOverride([], s, 'R-arbete', '2026-12-14', 0)).toEqual([
			{ rowId: 'R-arbete', date: '2026-12-14', minutes: 0 }
		]);
		expect(setOverride([], s, 'R-arbete', '2026-12-14', 5000)[0]!.minutes).toBe(1440);
		expect(setOverride([], s, 'R-arbete', '2026-12-14', -5)[0]!.minutes).toBe(0);
	});

	it('ignores an override for a day outside the period', () => {
		const short = suggest(entries, '2026-12-14', '2026-12-14', 'actualQuarter', r);
		const report = periodReport(short, r, [
			{ rowId: 'R-arbete', date: '2026-12-15', minutes: 600 }
		]);
		expect(report.lines).toEqual([{ rowId: 'R-arbete', minutesPerDay: [480] }]);
	});

	it('puts a row the receiver no longer has last', () => {
		const report = periodReport(s, r, [{ rowId: 'R-borta', date: '2026-12-14', minutes: 30 }]);
		expect(report.lines.map((l) => l.rowId)).toEqual(['R-arbete', 'R-borta']);
	});
});

describe('draftReport and sentReport', () => {
	const entries = [
		on('a1', workFor('2026-12-28', '5:00', 'c1')),
		on('a2', workFor('2026-12-29', '3:00', 'c3')),
		on('int', workFor('2026-12-29', '1:00', 'i1'))
	];
	const r = scopedReceiver({ mapping: { ...scopedReceiver().mapping, c3: 'R-arbete' } });
	const s = suggest(entries, '2026-12-28', '2026-12-31', 'actualQuarter', r);
	const overrides = [
		{ rowId: 'R-arbete', date: '2026-12-28', minutes: 330 },
		{ rowId: 'R-arbete', date: '2027-01-02', minutes: 60 } // left from a longer period
	];

	it('names the report by receiver and first day', () => {
		expect(periodReportId('m1', '2026-12-28')).toBe('m1_2026-12-28');
	});

	it('keeps only the changed cells of the period in a draft', () => {
		expect(draftReport(r, '2026-12-28', '2026-12-31', 'actualQuarter', overrides)).toEqual({
			id: 'm1_2026-12-28',
			receiverId: 'm1',
			from: '2026-12-28',
			to: '2026-12-31',
			status: 'draft',
			mode: 'actualQuarter',
			lines: [],
			overrides: [overrides[0]],
			byAssignment: null,
			snapshot: null,
			lastChangeId: null
		});
	});

	it('holds what is reported per row and assignment, and the names as they are', () => {
		const draft = draftReport(r, '2026-12-28', '2026-12-31', 'actualQuarter', overrides);
		expect(sentReport(draft, r, s, 1_000)).toEqual({
			...draft,
			status: 'sent',
			lines: [
				{ rowId: 'R-arbete', minutesPerDay: [330, 180, 0, 0] },
				{ rowId: 'R-internt', minutesPerDay: [0, 60, 0, 0] }
			],
			byAssignment: { a1: 330, a2: 180, int: 60 },
			snapshot: {
				sentAt: 1_000,
				receiverName: 'Exempelkonsult AB',
				rowNames: { 'R-arbete': 'Arbete', 'R-internt': 'Internt' },
				assignmentNames: {
					a1: 'Exempeluppdraget',
					a2: 'Exempeluppdraget',
					int: 'Exempeluppdraget'
				},
				actualMinutes: 540
			}
		});
	});

	it('keeps the earlier name of a row the receiver no longer has', () => {
		const draft = draftReport(r, '2026-12-28', '2026-12-31', 'actualQuarter', [
			{ rowId: 'R-borta', date: '2026-12-30', minutes: 60 }
		]);
		const earlier = {
			sentAt: 0,
			receiverName: 'Exempelkonsult AB',
			rowNames: { 'R-borta': 'Gammal rad' },
			assignmentNames: {},
			actualMinutes: 0
		};
		expect(sentReport(draft, r, s, 1_000, earlier).snapshot?.rowNames['R-borta']).toBe(
			'Gammal rad'
		);
		expect(sentReport(draft, r, s, 1_000).snapshot?.rowNames['R-borta']).toBe('R-borta');
	});
});

it('suggests 8 h a day, not 16, once an archived assignment has its end (issue 217)', () => {
	const active = assignment({ id: 'a1', employerId: 'g1' });
	const week = [14, 15, 16, 17, 18].map((day) => on('a1', workFor(`2026-12-${day}`, '8:00')));
	const reported = (archived: Assignment) => {
		const both = [active, archived];
		const s = suggestPeriod({
			receiver: scopedReceiver(),
			from: '2026-12-14',
			to: '2026-12-20',
			assignments: both,
			employers: [
				employer({ terms: [{ from: '2026-01-01', scopePercent: 100, workdayMinutes: 480 }] })
			],
			days: daysOf(both, week),
			freeDays: none,
			mode: 'fillNorm'
		});
		return suggestedMinutes(s, 'R-arbete', '2026-12-14');
	};
	const archived = assignment({ id: 'a2', employerId: 'g1', archived: true });
	expect(reported(archived)).toBe(960);
	expect(reported({ ...archived, endDate: '2026-12-11' })).toBe(480);
});
