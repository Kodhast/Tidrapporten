import { describe, expect, it } from 'vitest';
import { absenceCountings } from './flex.ts';
import { freeDaysByDate } from './helgdagar.ts';
import { flexLabel, isFlexNegative, overview, type OverviewInput } from './oversikt.ts';
import {
	absenceTypes,
	absentAllDay,
	assignment,
	at,
	employer,
	hm,
	receiver,
	receiverReport,
	report,
	scopedReceiver,
	work
} from './testdata.ts';
import type { Entry } from './types.ts';

// Made-up weeks: week 47 of 2026 is 16–22 November and week 48 is 23–29 November, without
// holidays. "Now" is Wednesday 25 November at 12:00.
const NOW = at('2026-11-25', '12:00');
const a1 = assignment({ startDate: '2026-11-16' });

const week47: Entry[] = ['16', '17', '18', '19', '20'].map((d) =>
	work(`2026-11-${d}`, '08:00', '16:30')
);
const week48: Entry[] = [
	work('2026-11-23', '08:00', '16:00'),
	work('2026-11-24', '08:00', '17:00')
];

const input = (overrides: Partial<OverviewInput> = {}): OverviewInput => ({
	assignments: [a1],
	receivers: { a1: [receiver()] },
	entries: [...week47, ...week48],
	reports: [],
	freeDays: freeDaysByDate([]),
	countings: absenceCountings(absenceTypes),
	// The timer has run since 08:00 today.
	timer: {
		assignmentId: 'a1',
		subject: { kind: 'code', codeId: 'c1' },
		start: at('2026-11-25', '08:00')
	},
	now: NOW,
	...overrides
});

describe('overview', () => {
	it('counts flex, the week and today with the running timer', () => {
		// Week 47 open: 5 × 8:30 = 42:30 against 40:00 → +2:30.
		// Week 48 so far: 8 + 9 + 4 (the timer) = 21:00 against 8 + 8 + min(8, 4) = 20:00 → +1:00.
		const result = overview(input());
		expect(result.perAssignment).toHaveLength(1);
		const [a] = result.perAssignment;
		expect(a!.balance).toBe(hm('3:30'));
		expect(a!.weekFlex).toBe(hm('1:00'));
		expect(a!.weekActual).toBe(hm('21:00'));
		expect(a!.weekNorm).toBe(hm('40:00'));
		expect(result.total).toBe(hm('3:30'));
		expect(result.todayActual).toBe(hm('4:00'));
		expect(result.todayNorm).toBe(hm('8:00'));
	});

	it('counts a sent week as actual minus reported', () => {
		// Week 47 sent with 42:00: 42:30 − 42:00 = +0:30; with week 48's +1:00 → +1:30.
		const sent = report('2026-W47', 'sent', [504, 504, 504, 504, 504, 0, 0]);
		const [a] = overview(input({ reports: [sent] })).perAssignment;
		expect(a!.balance).toBe(hm('1:30'));
	});

	it('adds the opening balance and sums the assignments', () => {
		const a2 = assignment({
			id: 'a2',
			name: 'Andra',
			startDate: '2026-11-23',
			openingFlex: -90,
			order: 1
		});
		const result = overview(input({ assignments: [a2, a1], receivers: { a1: [receiver()] } }));
		// a2 has no time: −1:30 opening, and week 48 open with Monday and Tuesday's norm missing
		// (−16:00); today counts its norm only up to the actual time, which is none.
		expect(result.perAssignment.map((p) => p.assignment.id)).toEqual(['a1', 'a2']);
		expect(result.perAssignment[1]!.balance).toBe(hm('-17:30'));
		expect(result.total).toBe(hm('3:30') + hm('-17:30'));
		// Today's norm is both assignments' norm; the actual time is the timer's on a1.
		expect(result.todayNorm).toBe(hm('16:00'));
		expect(result.todayActual).toBe(hm('4:00'));
	});

	it('counts the total against the employment, with its own opening balance (ADR 0021)', () => {
		// The employment at 100 % from 16 November with +1:00 opening; a1 at 100 % under it, so
		// nothing is uncovered: +1:00 + 2:30 + 1:00 = +4:30. a2 has no employer and adds its own.
		const g1 = employer({
			terms: [{ from: '2026-11-16', scopePercent: 100, workdayMinutes: 480 }],
			openingFlex: hm('1:00')
		});
		const a2 = assignment({ id: 'a2', startDate: '2026-11-23', openingFlex: -90, order: 1 });
		const result = overview(
			input({ assignments: [{ ...a1, employerId: 'g1' }, a2], employers: [g1] })
		);
		expect(result.employments).toEqual([
			{ employer: g1, balance: hm('4:30'), weekFlex: hm('1:00'), scopePercent: 100 }
		]);
		expect(result.total).toBe(hm('4:30') + hm('-17:30'));
		// The assignment's own flex is still there.
		expect(result.perAssignment[0]!.balance).toBe(hm('3:30'));
	});

	it('counts the assignments on their own under an employer without periods', () => {
		const result = overview(
			input({ assignments: [{ ...a1, employerId: 'g1' }], employers: [employer()] })
		);
		expect(result.employments).toEqual([]);
		expect(result.total).toBe(hm('3:30'));
	});

	it('never counts the internal assignment on its own: its time has no norm (ADR 0024)', () => {
		const internal = { ...a1, employerId: 'g1', internal: true };
		const result = overview(input({ assignments: [internal], employers: [employer()] }));
		expect(result.employments).toEqual([]);
		expect(result.total).toBe(0);
	});

	it('counts the assignments on their own before the employment and after its end', () => {
		const own = [{ ...a1, employerId: 'g1' }];
		const later = employer({
			terms: [{ from: '2026-12-01', scopePercent: 100, workdayMinutes: 480 }]
		});
		const before = overview(input({ assignments: own, employers: [later] }));
		expect(before.employments).toEqual([]);
		expect(before.total).toBe(hm('3:30'));
		// Ended on Friday of week 47 (+2:30); week 48's +1:00 is a1's own again.
		const ended = employer({
			terms: [{ from: '2026-11-16', scopePercent: 100, workdayMinutes: 480 }],
			endDate: '2026-11-20'
		});
		const after = overview(input({ assignments: own, employers: [ended] }));
		expect(after.employments).toEqual([
			{ employer: ended, balance: hm('2:30'), weekFlex: 0, scopePercent: null }
		]);
		expect(after.total).toBe(hm('3:30'));
	});

	it('counts an archived assignment in the employment, but does not show it', () => {
		// a1 is archived: the employment still has its time, so the bench is not counted as empty.
		const g1 = employer({
			terms: [{ from: '2026-11-16', scopePercent: 100, workdayMinutes: 480 }]
		});
		const result = overview(
			input({ assignments: [{ ...a1, employerId: 'g1', archived: true }], employers: [g1] })
		);
		expect(result.perAssignment).toEqual([]);
		expect(result.total).toBe(hm('3:30'));
	});

	it('leaves out archived assignments and those that have not started', () => {
		const archived = assignment({ id: 'a2', archived: true });
		const later = assignment({ id: 'a3', startDate: '2026-12-01' });
		const result = overview(input({ assignments: [a1, archived, later] }));
		expect(result.perAssignment.map((p) => p.assignment.id)).toEqual(['a1']);
	});

	it('counts the unsent reports per receiver and ended week with time', () => {
		const r2 = receiver({ id: 'r2', name: 'Mottagare två', position: 2 });
		const gone = receiver({ id: 'r3', position: 3, archived: true });
		const receivers = { a1: [receiver(), r2, gone] };
		// Week 47 needs r1 and r2; week 48 has not ended; the archived receiver is not asked for.
		expect(overview(input({ receivers })).unsent).toBe(2);
		const sent = report('2026-W47', 'sent', [480, 480, 480, 480, 480, 0, 0]);
		const draft = report('2026-W47', 'draft', [480, 480, 480, 480, 480, 0, 0], 'r2');
		expect(overview(input({ receivers, reports: [sent, draft] })).unsent).toBe(1);
		const sentToo = { ...draft, status: 'sent' as const };
		expect(overview(input({ receivers, reports: [sent, sentToo] })).unsent).toBe(0);
		// An unlocked report is being changed and must be sent again.
		const unlocked = { ...draft, status: 'unlocked' as const };
		expect(overview(input({ receivers, reports: [sent, unlocked] })).unsent).toBe(1);
	});

	it('names the earliest ended week with a report not sent (issue 141)', () => {
		// Week 46 (9–15 November) has time too, so the assignment starts a week earlier.
		const early = assignment({ startDate: '2026-11-09' });
		const week46 = work('2026-11-10', '08:00', '16:00');
		const entries = [week46, ...week47, ...week48];
		expect(overview(input({ assignments: [early], entries })).oldestUnsent).toBe('2026-W46');
		const sent46 = report('2026-W46', 'sent', [480, 0, 0, 0, 0, 0, 0]);
		expect(overview(input({ assignments: [early], entries, reports: [sent46] })).oldestUnsent).toBe(
			'2026-W47'
		);
		// Week 48 has not ended: with week 47 sent nothing is waiting.
		const sent47 = report('2026-W47', 'sent', [480, 480, 480, 480, 480, 0, 0]);
		expect(overview(input({ reports: [sent47] })).oldestUnsent).toBeNull();
	});

	it('names the earliest week not sent over the turn of the year', () => {
		// 2026 has a week 53 (28 December–3 January); now is Wednesday 13 January 2027 (week 2).
		const winter = assignment({ startDate: '2026-12-28' });
		const entries = [work('2026-12-29', '08:00', '16:00'), work('2027-01-05', '08:00', '16:00')];
		const now = at('2027-01-13', '12:00');
		expect(overview(input({ assignments: [winter], entries, now })).oldestUnsent).toBe('2026-W53');
		const sent53 = report('2026-W53', 'sent', [0, 480, 0, 0, 0, 0, 0]);
		expect(
			overview(input({ assignments: [winter], entries, now, reports: [sent53] })).oldestUnsent
		).toBe('2027-W01');
	});

	it('counts a week of only komptid as needing a report', () => {
		const komp = absentAllDay('2026-11-17', 'komptid');
		expect(overview(input({ entries: [komp, ...week48] })).unsent).toBe(1);
	});

	it('does not count a week without time as unsent', () => {
		expect(overview(input({ entries: week48 })).unsent).toBe(0);
	});

	it('counts nothing for the timer when none runs', () => {
		const result = overview(input({ timer: null }));
		expect(result.todayActual).toBe(0);
		// Week 48: 17:00 against 16:00 so far; today's norm counts only up to the actual time.
		expect(result.perAssignment[0]!.weekFlex).toBe(hm('1:00'));
	});

	it('counts only the interval before a pause the timer is in (issue 95)', () => {
		// The timer ran 08:00–11:30 and is in a lunch until 12:30; it is 12:00.
		const result = overview(
			input({
				entries: [...week47, ...week48, work('2026-11-25', '08:00', '11:30')],
				timer: {
					assignmentId: 'a1',
					subject: { kind: 'code', codeId: 'c1' },
					start: at('2026-11-25', '12:30')
				}
			})
		);
		expect(result.todayActual).toBe(hm('3:30'));
	});
});

describe('flexLabel', () => {
	it.each([
		[hm('6:30'), '+6,5 h'],
		[hm('-1:30'), '−1,5 h'],
		[0, '0 h'],
		[2, '0 h'],
		[3, '+0,1 h'],
		[hm('-20:00'), '−20,0 h']
	])('%i min → %s', (minutes, label) => {
		expect(flexLabel(minutes)).toBe(label);
	});
});

describe('isFlexNegative', () => {
	it('follows the rounded label', () => {
		expect(isFlexNegative(-2)).toBe(false);
		expect(isFlexNegative(-3)).toBe(false);
		expect(isFlexNegative(-4)).toBe(true);
		expect(isFlexNegative(hm('-1:30'))).toBe(true);
	});
});

// Reports per period (ADR 0024). Week 47 was worked 42:30 and week 48 is running.
describe('overview with receivers on the top level (ADR 0024)', () => {
	const employed = { ...a1, employerId: 'g1' };
	const periods = (overrides: Partial<OverviewInput> = {}) =>
		input({
			assignments: [employed],
			scopedReceivers: [scopedReceiver()],
			periodReports: [receiverReport('2026-11-09', '2026-11-15', 'sent')],
			...overrides
		});

	it('counts an ended period with time that is not sent, and not the running one', () => {
		// The last sent period ended on 15 November: 16–22 has ended and has time, 23–29 runs.
		const result = overview(periods());
		expect(result.unsent).toBe(1);
		expect(result.oldestUnsent).toBe('2026-W47');
	});

	it('asks for nothing once the period is sent, and no longer for the old receivers', () => {
		const sent = [
			receiverReport('2026-11-09', '2026-11-15', 'sent'),
			receiverReport('2026-11-16', '2026-11-22', 'sent', { byAssignment: { a1: hm('42:00') } })
		];
		const result = overview(periods({ periodReports: sent }));
		// The receiver below the assignment has no sent week 47, which no longer counts.
		expect(result.unsent).toBe(0);
		expect(result.oldestUnsent).toBeNull();
		// Week 47: 42:30 − 42:00 reported = +0:30. Week 48 so far +1:00, as open.
		expect(result.perAssignment[0]!.balance).toBe(hm('1:30'));
	});

	it('leaves a period sent for a later week out of the total while the employment runs', () => {
		// Seen at the end of week 47, worked to the norm; week 48 is sent with 5 h over.
		const days = (first: number, hours: string) =>
			[0, 1, 2, 3, 4].map((i) => work(`2026-11-${first + i}`, '08:00', hours));
		const terms = [{ from: '2026-11-16', scopePercent: 100, workdayMinutes: 480 }];
		const at47 = (endDate: string | null) =>
			overview(
				periods({
					employers: [employer({ terms, endDate })],
					entries: [...days(16, '16:00'), ...days(23, '17:00')],
					periodReports: [
						receiverReport('2026-11-16', '2026-11-22', 'sent', {
							byAssignment: { a1: hm('40:00') }
						}),
						receiverReport('2026-11-23', '2026-11-29', 'sent', {
							byAssignment: { a1: hm('40:00') }
						})
					],
					timer: null,
					now: at('2026-11-22', '23:59')
				})
			);
		const running = at47(null);
		expect(running.employments[0]!.balance).toBe(0);
		expect(running.total).toBe(0);
		// An end that is still ahead is no end yet.
		expect(at47('2026-12-31').total).toBe(0);
	});

	it('counts reported internal time against the employment once the period is sent (issue 216)', () => {
		const terms = [{ from: '2026-11-16', scopePercent: 0, workdayMinutes: 480 }];
		const bench = { ...employed, terms, startDate: '2026-11-16', internal: true };
		const result = (reports: OverviewInput['periodReports']) =>
			overview(
				periods({
					assignments: [bench],
					employers: [employer({ terms: [{ ...terms[0]!, scopePercent: 100 }] })],
					entries: [16, 17, 18, 19, 20].map((d) => work(`2026-11-${d}`, '08:00', '16:00')),
					periodReports: reports,
					timer: null,
					now: at('2026-11-22', '23:59')
				})
			).total;
		expect(result([])).toBe(0);
		expect(
			result([
				receiverReport('2026-11-16', '2026-11-22', 'sent', {
					lines: [{ rowId: 'R-internt', minutesPerDay: [480, 480, 480, 480, 480, 0, 0] }],
					byAssignment: { a1: hm('40:00') }
				})
			])
		).toBe(0);
	});

	it('begins with this week before the receiver’s first sent report', () => {
		expect(overview(periods({ periodReports: [] })).unsent).toBe(0);
	});

	it('leaves out a period without time and archived receivers, and asks for an unlocked report', () => {
		expect(overview(periods({ entries: week48 })).unsent).toBe(0);
		const unlocked = [
			receiverReport('2026-11-09', '2026-11-15', 'sent'),
			receiverReport('2026-11-16', '2026-11-22', 'unlocked', { byAssignment: { a1: 0 } })
		];
		expect(overview(periods({ periodReports: unlocked }))).toMatchObject({
			unsent: 1,
			oldestUnsent: '2026-W47'
		});
		// With only an archived receiver the receivers below the assignments ask as before: week 47.
		expect(
			overview(periods({ scopedReceivers: [scopedReceiver({ archived: true })] })).unsent
		).toBe(1);
		expect(
			overview(
				periods({
					scopedReceivers: [
						scopedReceiver({ archived: true }),
						scopedReceiver({ id: 'm2', scope: { kind: 'customer', id: 'k9' } })
					]
				})
			).unsent
		).toBe(0);
	});
});
