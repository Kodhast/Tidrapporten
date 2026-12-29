import { describe, expect, it } from 'vitest';
import {
	absenceCountings,
	assignmentFlex,
	firstReceiver,
	flexReports,
	reportsWithOtherSum,
	timeByDay,
	totalFlex,
	weekFlex
} from './flex.ts';
import { freeDaysByDate } from './helgdagar.ts';
import {
	absenceTypes,
	absentAllDay,
	absentFor,
	absentBetween,
	assignment,
	at,
	hm,
	receiver,
	receiverReport,
	report,
	scopedReceiver,
	work,
	workFor
} from './testdata.ts';
import { weeksBetween } from './tid.ts';
import type { Assignment, Entry, IsoWeek, LegacyReport, Report, UtcMillis } from './types.ts';

const none = freeDaysByDate([]);
const countings = absenceCountings(absenceTypes);

const flexOf = (week: IsoWeek, entries: Entry[], now: UtcMillis, firstReport?: LegacyReport) => {
	const a = assignment();
	return weekFlex({
		assignment: a,
		week,
		days: timeByDay(a, entries, none, countings),
		freeDays: none,
		firstReport,
		now
	});
};

// The worked examples in ADR 0012. Week 2026-W48 runs Monday 23 to Sunday 29 November.
describe('the worked examples in ADR 0012', () => {
	it('1. open week, Wednesday 14:00: +0:15', () => {
		const entries = [
			workFor('2026-11-23', '8:30'),
			workFor('2026-11-24', '7:45'),
			workFor('2026-11-25', '5:00')
		];
		expect(flexOf('2026-W48', entries, at('2026-11-25', '14:00'))).toBe(hm('0:15'));
	});

	const example2 = () => [
		workFor('2026-11-23', '8:30'),
		workFor('2026-11-24', '9:00'),
		workFor('2026-11-25', '7:30'),
		workFor('2026-11-26', '8:15'),
		workFor('2026-11-27', '8:15')
	];

	it('2. sent week: 41:30 actual − 40:00 reported = +1:30', () => {
		const sent = report('2026-W48', 'sent', [480, 480, 480, 480, 480, 0, 0]);
		expect(flexOf('2026-W48', example2(), at('2026-12-01', '12:00'), sent)).toBe(hm('1:30'));
	});

	it('2. a second receiver with another sum is flagged, but flex still follows the first', () => {
		const first = report('2026-W48', 'sent', [480, 480, 480, 480, 480, 0, 0]);
		const second = report('2026-W48', 'sent', [480, 480, 480, 480, 360, 0, 0], 'r2');
		const same = report('2026-W48', 'sent', [480, 480, 480, 480, 480, 0, 0], 'r3');
		const draft = report('2026-W48', 'draft', [0, 0, 0, 0, 0, 0, 0], 'r4');
		expect(reportsWithOtherSum(first, [first, second, same, draft])).toEqual([second]);
		expect(flexOf('2026-W48', example2(), at('2026-12-01', '12:00'), first)).toBe(hm('1:30'));
	});

	// Example 3 needs a Thursday holiday: 2026-W20, where Ascension Day is Thursday 14 May.
	const example3 = () => [
		absentAllDay('2026-05-11', 'semester'),
		workFor('2026-05-12', '9:00'),
		workFor('2026-05-13', '8:30'),
		absentAllDay('2026-05-15', 'komptid')
	];

	it('3. open week after Friday with vacation, holiday and comp time: −6:30', () => {
		expect(flexOf('2026-W20', example3(), at('2026-05-16', '10:00'))).toBe(hm('-6:30'));
	});

	it('3. the same week sent with 32:00 to the first receiver: −6:30', () => {
		const sent = report('2026-W20', 'sent', [480, 480, 480, 0, 480, 0, 0]);
		expect(flexOf('2026-W20', example3(), at('2026-05-18', '10:00'), sent)).toBe(hm('-6:30'));
	});

	it('4. balance: opening +12:00 plus examples 2 and 3 = +7:00', () => {
		const a = assignment({
			startDate: '2026-05-11',
			endDate: '2026-11-29',
			openingFlex: hm('12:00')
		});
		// The weeks between the examples are sent with nothing reported and no time, so they add 0.
		const firstReports = new Map<IsoWeek, LegacyReport>(
			weeksBetween('2026-05-11', '2026-11-29').map((week) => [
				week,
				report(week, 'sent', [0, 0, 0, 0, 0, 0, 0])
			])
		);
		firstReports.set('2026-W20', report('2026-W20', 'sent', [480, 480, 480, 0, 480, 0, 0]));
		firstReports.set('2026-W48', report('2026-W48', 'sent', [480, 480, 480, 480, 480, 0, 0]));
		const result = assignmentFlex({
			assignment: a,
			entries: [...example3(), ...example2()],
			freeDays: none,
			countings,
			firstReports,
			now: at('2026-12-01', '12:00')
		});
		expect(result.byWeek.get('2026-W20')).toBe(hm('-6:30'));
		expect(result.byWeek.get('2026-W48')).toBe(hm('1:30'));
		expect(result.balance).toBe(hm('7:00'));
	});
});

describe('weekFlex, open week', () => {
	it('counts today only up to the actual time, so today gives plus but never minus', () => {
		const now = at('2026-11-25', '10:00');
		expect(flexOf('2026-W48', [workFor('2026-11-25', '2:00')], now)).toBe(
			hm('-16:00') // Monday and Tuesday without time; Wednesday 2:00 against 2:00
		);
		expect(flexOf('2026-W48', [workFor('2026-11-25', '9:00')], now)).toBe(hm('-15:00'));
	});

	it('does not count future days', () => {
		expect(flexOf('2026-W48', [], at('2026-11-23', '07:00'))).toBe(0);
	});

	it('treats a draft from the first receiver as an open week', () => {
		const draft = report('2026-W48', 'draft', [0, 0, 0, 0, 0, 0, 0]);
		expect(flexOf('2026-W48', [], at('2026-11-30', '10:00'), draft)).toBe(hm('-40:00'));
	});

	it('uses the reported time once the report is unlocked as well as sent', () => {
		const unlocked = report('2026-W48', 'unlocked', [480, 480, 480, 480, 480, 0, 0]);
		expect(flexOf('2026-W48', [], at('2026-11-30', '10:00'), unlocked)).toBe(hm('-40:00'));
		const lessReported = report('2026-W48', 'unlocked', [480, 480, 480, 480, 0, 0, 0]);
		expect(flexOf('2026-W48', [], at('2026-11-30', '10:00'), lessReported)).toBe(hm('-32:00'));
	});
});

describe('weekFlex over a change of summer time', () => {
	it('counts the real length of a night shift in 2026-W13, when the clocks go forward', () => {
		// Friday 22:00 to Saturday 06:00 is 8 hours; Saturday night to Sunday 06:00 only 7.
		const entries = [
			work('2026-03-27', '22:00', '06:00', 'c1', '2026-03-28'),
			work('2026-03-28', '22:00', '06:00', 'c1', '2026-03-29')
		];
		const now = at('2026-03-30', '10:00');
		expect(flexOf('2026-W13', entries, now)).toBe(hm('15:00') - hm('40:00'));
	});

	it('counts the extra hour in 2026-W43, when the clocks go back', () => {
		const entries = [work('2026-10-24', '22:00', '06:00', 'c1', '2026-10-25')];
		expect(flexOf('2026-W43', entries, at('2026-10-26', '10:00'))).toBe(hm('9:00') - hm('40:00'));
	});
});

describe('timeByDay and absence', () => {
	const a = assignment();
	const day = (entries: Entry[]) => timeByDay(a, entries, none, countings).get('2026-11-25');

	it.each([
		['semester', 'fillsNorm', 480, 480],
		['komptid', 'flexWithdrawal', 0, 480],
		['utbildning', 'worked', 480, 480]
	])('a whole day of %s (%s) counts %i actual and reports %i', (type, _counting, actual, shown) => {
		const result = day([absentAllDay('2026-11-25', type)]);
		expect(result?.actual).toBe(actual);
		expect(result?.bySubject.get(type)).toEqual({ kind: 'absence', clocked: 0, wholeDay: shown });
	});

	it.each([
		['semester', 240],
		['komptid', 0],
		['utbildning', 240]
	])('four hours of %s without clock times count %i actual (ADR 0025)', (type, actual) => {
		const result = day([absentFor('2026-11-25', 240, type)]);
		expect(result?.actual).toBe(actual);
		expect(result?.bySubject.get(type)).toEqual({ kind: 'absence', clocked: 240, wholeDay: 0 });
	});

	it.each([
		['semester', 240],
		['komptid', 0],
		['utbildning', 240]
	])('four hours of %s count %i actual', (type, actual) => {
		const result = day([absentBetween('2026-11-25', '08:00', '12:00', type)]);
		expect(result?.actual).toBe(actual);
		expect(result?.bySubject.get(type)).toEqual({ kind: 'absence', clocked: 240, wholeDay: 0 });
	});

	it('counts a whole day as the norm, rounded to a quarter', () => {
		const part = assignment({
			terms: [{ from: '2026-01-01', scopePercent: 80, workdayMinutes: 480 }]
		});
		const days = timeByDay(part, [absentAllDay('2026-11-25', 'semester')], none, countings);
		expect(days.get('2026-11-25')?.actual).toBe(390); // 80 % = 6:24, rounded to 6:30
	});

	it('counts an unknown absence type as filling the norm', () => {
		expect(day([absentAllDay('2026-11-25', 'okänd')])?.actual).toBe(480);
		expect(day([absentFor('2026-11-25', 90, 'okänd')])?.actual).toBe(90);
	});

	it('gives a whole day of absence on a weekend no time', () => {
		const weekend = timeByDay(a, [absentAllDay('2026-11-28', 'semester')], none, countings);
		expect(weekend.get('2026-11-28')?.actual).toBe(0);
	});

	it('counts an interval over midnight on both days', () => {
		const days = timeByDay(
			a,
			[work('2026-11-25', '22:00', '02:00', 'c1', '2026-11-26')],
			none,
			countings
		);
		expect(days.get('2026-11-25')?.actual).toBe(120);
		expect(days.get('2026-11-26')?.actual).toBe(120);
	});

	it('leaves out other assignments and days outside this one', () => {
		const other: Entry = { ...workFor('2026-11-25', '8:00'), assignmentId: 'a2' };
		const before = workFor('2025-12-30', '8:00');
		expect(timeByDay(a, [other, before], none, countings).size).toBe(0);
	});
});

describe('assignmentFlex and the total', () => {
	it('adds the opening balance and every week from the start', () => {
		const a = assignment({ startDate: '2026-11-23', openingFlex: hm('12:00') });
		const entries = [
			workFor('2026-11-23', '9:00'),
			workFor('2026-11-24', '9:00'),
			workFor('2026-11-30', '8:30')
		];
		const result = assignmentFlex({
			assignment: a,
			entries,
			freeDays: none,
			countings,
			firstReports: new Map(),
			now: at('2026-11-30', '17:00')
		});
		// W48: 18:00 actual − 40:00 norm = −22:00; W49 so far: 8:30 − 8:00 = +0:30.
		expect([...result.byWeek]).toEqual([
			['2026-W48', hm('-22:00')],
			['2026-W49', hm('0:30')]
		]);
		expect(result.balance).toBe(hm('12:00') - hm('22:00') + hm('0:30'));
	});

	it('counts the first week only from the start day', () => {
		const a = assignment({ startDate: '2026-11-25' });
		const result = assignmentFlex({
			assignment: a,
			entries: [workFor('2026-11-24', '8:00')],
			freeDays: none,
			countings,
			firstReports: new Map(),
			now: at('2026-11-28', '12:00')
		});
		expect(result.balance).toBe(hm('-24:00')); // Wednesday to Friday, Tuesday not counted
	});

	it('stops at the end date', () => {
		const a = assignment({ startDate: '2026-11-23', endDate: '2026-11-24' });
		const result = assignmentFlex({
			assignment: a,
			entries: [],
			freeDays: none,
			countings,
			firstReports: new Map(),
			now: at('2027-01-15', '12:00')
		});
		expect([...result.byWeek.keys()]).toEqual(['2026-W48']);
		expect(result.balance).toBe(hm('-16:00'));
	});

	it('sums the assignments', () => {
		expect(
			totalFlex([
				{ balance: 90, byWeek: new Map() },
				{ balance: -30, byWeek: new Map() }
			])
		).toBe(60);
	});
});

describe('firstReceiver', () => {
	it('is the receiver with the lowest position, archived or not', () => {
		const receivers = [
			receiver({ id: 'r2', position: 2 }),
			receiver({ id: 'r1', position: 1, archived: true })
		];
		expect(firstReceiver(receivers)?.id).toBe('r1');
		expect(firstReceiver([])).toBeUndefined();
	});
});

describe('reportsWithOtherSum', () => {
	it('flags nothing while the first report is not sent', () => {
		const other = report('2026-W48', 'sent', [60, 0, 0, 0, 0, 0, 0], 'r2');
		expect(reportsWithOtherSum(undefined, [other])).toEqual([]);
		expect(
			reportsWithOtherSum(report('2026-W48', 'draft', [0, 0, 0, 0, 0, 0, 0]), [other])
		).toEqual([]);
	});
});

// Flex per period (ADR 0024, skill tidsregler). Week 40 of 2026 is 28 September to 4 October, and
// the period to the employer ends with the month, on Wednesday 30 September.
describe('flex per period sent to the employer (ADR 0024)', () => {
	const a = assignment({ startDate: '2026-09-28', employerId: 'g1' });
	const flexOfPeriods = (
		target: Assignment,
		entries: Entry[],
		now: UtcMillis,
		periodReports: Report[],
		firstReports = new Map<IsoWeek, LegacyReport>()
	) =>
		assignmentFlex({
			assignment: target,
			entries,
			freeDays: none,
			countings,
			firstReports,
			periodReports,
			now
		});
	const sentPeriod = (from: string, to: string, byAssignment: Record<string, number>) =>
		receiverReport(from, to, 'sent', { byAssignment });
	const week40 = [
		workFor('2026-09-28', '9:00'),
		workFor('2026-09-29', '8:00'),
		workFor('2026-09-30', '7:30'),
		workFor('2026-10-01', '8:00'),
		workFor('2026-10-02', '8:30')
	];
	const friday = at('2026-10-02', '17:00');

	it('gives a split week the same flex before and after its first part is sent as the norm', () => {
		// Open: 41:00 actual − (4 × 8:00 + min(8:00, 8:30)) = +1:00.
		expect(flexOfPeriods(a, week40, friday, []).balance).toBe(hm('1:00'));
		// 28–30 sent as 24:00: 24:30 − 24:00 = +0:30. Thursday is open and even, Friday +0:30.
		const sent = flexOfPeriods(a, week40, friday, [
			sentPeriod('2026-09-28', '2026-09-30', { a1: hm('24:00') })
		]);
		expect([...sent.byWeek]).toEqual([['2026-W40', hm('1:00')]]);
		expect(sent.balance).toBe(hm('1:00'));
	});

	it('counts a sent period as actual minus the reported, whatever the norm', () => {
		// 28–30 sent as worked, 24:30: the period gives 0 and Friday +0:30.
		const result = flexOfPeriods(a, week40, friday, [
			sentPeriod('2026-09-28', '2026-09-30', { a1: hm('24:30') })
		]);
		expect(result.balance).toBe(hm('0:30'));
		// An unlocked report still counts, a draft does not (flexReports leaves it out).
		const unlocked = { ...sentPeriod('2026-09-28', '2026-09-30', { a1: hm('24:30') }) };
		expect(flexOfPeriods(a, week40, friday, [{ ...unlocked, status: 'unlocked' }]).balance).toBe(
			hm('0:30')
		);
	});

	it('gives each of two part-time assignments its own part of the report', () => {
		// Week 48, 23–29 November, sent as 20:00 each. a1 worked 22:00 and a2 19:00.
		const half = { from: '2026-01-01', scopePercent: 50, workdayMinutes: 480 };
		const first = assignment({ startDate: '2026-11-23', employerId: 'g1', terms: [half] });
		const second = { ...first, id: 'a2' };
		const days = ['23', '24', '25', '26', '27'].map((d) => `2026-11-${d}`);
		const entries = [
			...days.map((d, i) => workFor(d, i === 0 ? '6:00' : '4:00')),
			...days.map((d, i) => ({ ...workFor(d, i === 0 ? '3:00' : '4:00'), assignmentId: 'a2' }))
		];
		const reports = [sentPeriod('2026-11-23', '2026-11-29', { a1: hm('20:00'), a2: hm('20:00') })];
		const now = at('2026-11-30', '07:00');
		expect(flexOfPeriods(first, entries, now, reports).balance).toBe(hm('2:00'));
		expect(flexOfPeriods(second, entries, now, reports).balance).toBe(hm('-1:00'));
	});

	it('takes komptid from the flex and lets other absence fill the period', () => {
		const b = assignment({ startDate: '2026-11-23', employerId: 'g1' });
		const worked = ['23', '24', '26', '27'].map((d) => workFor(`2026-11-${d}`, '8:00'));
		const reports = [sentPeriod('2026-11-23', '2026-11-29', { a1: hm('40:00') })];
		const now = at('2026-11-30', '07:00');
		// Komptid counts no actual time: 32:00 − 40:00 reported = −8:00.
		expect(
			flexOfPeriods(b, [...worked, absentAllDay('2026-11-25', 'komptid')], now, reports).balance
		).toBe(hm('-8:00'));
		// Semester counts as the day's norm: 40:00 − 40:00 = 0.
		expect(
			flexOfPeriods(b, [...worked, absentAllDay('2026-11-25', 'semester')], now, reports).balance
		).toBe(0);
	});

	it('follows only the reports to the receiver of the assignment’s employer', () => {
		const receivers = [
			scopedReceiver(),
			scopedReceiver({ id: 'm2', scope: { kind: 'customer', id: 'k1' } }),
			scopedReceiver({ id: 'm3', scope: { kind: 'employer', id: 'g2' } })
		];
		const reports = [
			receiverReport('2026-12-28', '2026-12-31', 'sent'),
			receiverReport('2027-01-01', '2027-01-03', 'draft'),
			receiverReport('2026-12-28', '2027-01-03', 'sent', { receiverId: 'm2' }),
			receiverReport('2026-12-28', '2027-01-03', 'sent', { receiverId: 'm3' })
		];
		const target = { ...a, customerId: 'k1' };
		expect(flexReports(target, receivers, reports).map((r) => r.id)).toEqual(['m1_2026-12-28']);
		expect(flexReports(assignment(), receivers, reports)).toEqual([]);
	});

	it('counts a period of two weeks over the end of summer time on the week of its last day', () => {
		// 19 October to 1 November 2026; the clocks go back on Sunday 25 October, so the night
		// from 22:00 to 04:00 is seven hours: two on Saturday and five on Sunday.
		const b = assignment({ startDate: '2026-10-19', employerId: 'g1' });
		const night = work('2026-10-24', '22:00', '04:00', 'c1', '2026-10-25');
		const reports = [sentPeriod('2026-10-19', '2026-11-01', { a1: hm('6:00') })];
		const result = flexOfPeriods(b, [night], at('2026-11-02', '07:00'), reports);
		// No day of the period counts against the norm; Monday 2 November has no time yet.
		expect([...result.byWeek]).toEqual([
			['2026-W43', 0],
			['2026-W44', hm('1:00')],
			['2026-W45', 0]
		]);
		expect(result.balance).toBe(hm('1:00'));
	});

	it('leaves a week with an old sent report as it was, next to a period', () => {
		const b = assignment({ startDate: '2026-11-23', employerId: 'g1' });
		const entries = [workFor('2026-11-23', '9:00'), workFor('2026-11-30', '8:30')];
		const old = new Map([['2026-W48', report('2026-W48', 'sent', [480, 0, 0, 0, 0, 0, 0])]]);
		const reports = [sentPeriod('2026-11-30', '2026-11-30', { a1: hm('8:00') })];
		const result = flexOfPeriods(b, entries, at('2026-12-01', '07:00'), reports, old);
		// W48: 9:00 − 8:00 reported. W49: Monday's period 8:30 − 8:00; Tuesday has no time yet.
		expect([...result.byWeek]).toEqual([
			['2026-W48', hm('1:00')],
			['2026-W49', hm('0:30')]
		]);
	});

	it('gives a period its days in a week with an old report, which keeps the others', () => {
		const b = assignment({ startDate: '2026-11-23', employerId: 'g1' });
		const entries = ['23', '24', '25', '26', '27'].map((d) => workFor(`2026-11-${d}`, '9:00'));
		const old = new Map([
			['2026-W48', report('2026-W48', 'sent', [480, 540, 540, 540, 540, 0, 0])]
		]);
		const now = at('2026-11-30', '07:00');
		// The old report alone: 45:00 − 44:00 = +1:00.
		expect(flexOfPeriods(b, entries, now, [], old).byWeek.get('2026-W48')).toBe(hm('1:00'));
		// Monday sent again as a period of 8:30: +0:30, and Tuesday to Friday stay 36:00 − 36:00.
		const monday = [sentPeriod('2026-11-23', '2026-11-23', { a1: hm('8:30') })];
		expect(flexOfPeriods(b, entries, now, monday, old).byWeek.get('2026-W48')).toBe(hm('0:30'));
		// The whole week as a period: the old report has no day left.
		const week = [sentPeriod('2026-11-23', '2026-11-29', { a1: hm('45:00') })];
		expect(flexOfPeriods(b, entries, now, week, old).byWeek.get('2026-W48')).toBe(0);
	});

	it('counts one report when two receivers of the employer share a day', () => {
		const receivers = [scopedReceiver({ archived: true }), scopedReceiver({ id: 'm2', order: 1 })];
		const reports = [
			receiverReport('2026-11-23', '2026-11-29', 'sent'),
			receiverReport('2026-11-16', '2026-11-22', 'sent'),
			receiverReport('2026-11-23', '2026-11-25', 'sent', { receiverId: 'm2' })
		];
		// The receiver in use goes first; the archived one keeps the week only it has.
		expect(flexReports(a, receivers, reports).map((r) => r.id)).toEqual([
			'm2_2026-11-23',
			'm1_2026-11-16'
		]);
	});
});
