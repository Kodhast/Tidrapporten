import { describe, expect, it } from 'vitest';
import { lastDayOfMonth } from './tid.ts';
import {
	MAX_PERIOD_DAYS,
	nextPeriodFrom,
	openPeriods,
	overlapCandidates,
	overlappingClosed,
	periodDates,
	periodLabel,
	periodProblem,
	spanLabel,
	suggestedEnd,
	sundayOf
} from './rapportperiod.ts';
import { receiverReport } from './testdata.ts';

describe('periodDates', () => {
	it('gives every day, both ends included, over a year end', () => {
		expect(periodDates('2026-12-30', '2027-01-02')).toEqual([
			'2026-12-30',
			'2026-12-31',
			'2027-01-01',
			'2027-01-02'
		]);
	});

	it('is one day when the period starts and ends on the same day', () => {
		expect(periodDates('2026-11-30', '2026-11-30')).toEqual(['2026-11-30']);
	});

	it('is empty when the end is before the start', () => {
		expect(periodDates('2026-12-02', '2026-12-01')).toEqual([]);
	});

	it('counts days, not hours, over the days summer time starts and ends', () => {
		expect(periodDates('2026-03-23', '2026-03-29')).toHaveLength(7);
		expect(periodDates('2026-10-19', '2026-10-25')).toHaveLength(7);
	});
});

describe('lastDayOfMonth and sundayOf', () => {
	it.each([
		['2026-12-28', '2026-12-31'],
		['2026-11-02', '2026-11-30'],
		['2027-02-10', '2027-02-28'],
		['2028-02-10', '2028-02-29'] // leap year
	])('the month of %s ends on %s', (date, last) => {
		expect(lastDayOfMonth(date)).toBe(last);
	});

	it.each([
		['2026-12-14', '2026-12-20'], // Monday
		['2026-12-17', '2026-12-20'], // Thursday
		['2026-12-20', '2026-12-20'], // Sunday
		['2026-12-28', '2027-01-03'] // week 53 ends in January
	])('the week of %s ends on %s', (date, sunday) => {
		expect(sundayOf(date)).toBe(sunday);
	});
});

describe('suggestedEnd', () => {
	it('ends on Sunday in a week within one month', () => {
		expect(suggestedEnd('2026-12-14', true)).toBe('2026-12-20');
	});

	it('ends on the month’s last day when it comes mid-week: 28–31 Dec, four days', () => {
		expect(suggestedEnd('2026-12-28', true)).toBe('2026-12-31');
	});

	it('goes on to Sunday for a receiver that does not break at the month end', () => {
		expect(suggestedEnd('2026-12-28', false)).toBe('2027-01-03');
	});

	it('is a single day when the month ends on a Monday', () => {
		// 30 November 2026 is a Monday.
		expect(suggestedEnd('2026-11-30', true)).toBe('2026-11-30');
	});

	it('ends on Sunday when the month ends on that Sunday', () => {
		// 31 May 2026 is a Sunday.
		expect(suggestedEnd('2026-05-25', true)).toBe('2026-05-31');
	});

	it('starts mid-week after a month end and ends on Sunday', () => {
		// 1 January 2027 is a Friday.
		expect(suggestedEnd('2027-01-01', true)).toBe('2027-01-03');
	});
});

describe('periodProblem', () => {
	it('takes one day and two whole weeks', () => {
		expect(periodProblem('2026-11-30', '2026-11-30')).toBeNull();
		expect(periodProblem('2026-11-23', '2026-12-06')).toBeNull();
		expect(MAX_PERIOD_DAYS).toBe(14);
	});

	it('refuses fifteen days', () => {
		expect(periodProblem('2026-11-23', '2026-12-07')).toBe('tooLong');
	});

	it('refuses an end before the start', () => {
		expect(periodProblem('2026-11-23', '2026-11-22')).toBe('endsBeforeStart');
	});
});

describe('nextPeriodFrom', () => {
	it('is the day after the last sent report', () => {
		const reports = [
			receiverReport('2026-12-14', '2026-12-20', 'sent'),
			receiverReport('2026-12-21', '2026-12-27', 'sent'),
			receiverReport('2026-12-28', '2026-12-31', 'draft')
		];
		expect(nextPeriodFrom(reports, 'm1', '2026-01-05')).toBe('2026-12-28');
	});

	it('counts an unlocked report as holding its days', () => {
		const reports = [receiverReport('2026-12-28', '2026-12-31', 'unlocked')];
		expect(nextPeriodFrom(reports, 'm1', '2026-01-05')).toBe('2027-01-01');
	});

	it('is the fallback for a receiver without closed reports, whatever others have', () => {
		const reports = [
			receiverReport('2026-12-14', '2026-12-20', 'sent', { receiverId: 'm2' }),
			receiverReport('2026-12-14', '2026-12-20', 'draft')
		];
		expect(nextPeriodFrom(reports, 'm1', '2026-12-14')).toBe('2026-12-14');
	});
});

describe('overlappingClosed', () => {
	const reports = [
		receiverReport('2026-11-23', '2026-11-30', 'sent'), // eight days: the week and Monday 30th
		receiverReport('2026-12-01', '2026-12-06', 'draft'),
		receiverReport('2026-11-23', '2026-11-29', 'sent', { receiverId: 'm2' })
	];

	it('finds a sent report that shares a day', () => {
		expect(
			overlappingClosed(reports, 'm1', { from: '2026-11-30', to: '2026-12-06' }).map((r) => r.id)
		).toEqual(['m1_2026-11-23']);
	});

	it('lets the next period start the day after, and ignores drafts and other receivers', () => {
		expect(overlappingClosed(reports, 'm1', { from: '2026-12-01', to: '2026-12-06' })).toEqual([]);
	});

	it('does not count the report itself', () => {
		expect(overlappingClosed(reports, 'm1', { from: '2026-11-23', to: '2026-11-30' })).toEqual([]);
	});
});

describe('overlapCandidates', () => {
	it('lists the first days from thirteen days before the period to its end, without its own', () => {
		const days = overlapCandidates({ from: '2026-12-28', to: '2026-12-31' });
		expect(days[0]).toBe('2026-12-15');
		expect(days.at(-1)).toBe('2026-12-31');
		expect(days).not.toContain('2026-12-28');
		expect(days).toHaveLength(16);
	});
});

describe('periodLabel', () => {
	const today = '2026-12-21';

	it('names a whole ISO week by its number', () => {
		expect(periodLabel('2026-12-14', '2026-12-20', today)).toBe('Vecka 51 · 14–20 dec');
	});

	it('names a short period by its days', () => {
		expect(periodLabel('2026-12-28', '2026-12-31', today)).toBe('28–31 dec');
	});

	it('names a long period by its days', () => {
		expect(periodLabel('2026-11-23', '2026-11-30', today)).toBe('23–30 nov');
	});

	it('names a single day', () => {
		expect(periodLabel('2026-11-30', '2026-11-30', today)).toBe('30 nov');
	});

	it('gives both months, and the year when it is another', () => {
		expect(spanLabel('2026-11-30', '2026-12-06', today)).toBe('30 nov–6 dec');
		expect(periodLabel('2026-12-28', '2027-01-03', today)).toBe('Vecka 53 · 28 dec–3 jan 2027');
		expect(spanLabel('2027-01-01', '2027-01-03', today)).toBe('1–3 jan 2027');
	});
});

describe('openPeriods', () => {
	const weekly = { id: 'm1', breakAtMonthEnd: false };
	const monthly = { id: 'm1', breakAtMonthEnd: true };
	const sent = receiverReport('2026-09-21', '2026-09-27', 'sent');

	it('runs from the day after the last closed report up to the period of today', () => {
		expect(openPeriods(monthly, [sent], '2026-10-06')).toEqual([
			{ from: '2026-09-28', to: '2026-09-30' },
			{ from: '2026-10-01', to: '2026-10-04' },
			{ from: '2026-10-05', to: '2026-10-11' }
		]);
		expect(openPeriods(weekly, [sent], '2026-09-27')).toEqual([]);
	});

	it('begins with this week before the first closed report, another receiver’s not counted', () => {
		const other = receiverReport('2026-09-21', '2026-09-27', 'sent', { receiverId: 'm2' });
		expect(openPeriods(weekly, [other], '2026-10-07')).toEqual([
			{ from: '2026-10-05', to: '2026-10-11' }
		]);
	});

	it('begins where the receiver was made to begin, so that its first week stays asked for', () => {
		// Made on Wednesday 7 October: the week of 5 October waits also when the next has begun.
		const made = { ...weekly, firstFrom: '2026-10-05' };
		expect(openPeriods(made, [], '2026-10-14')).toEqual([
			{ from: '2026-10-05', to: '2026-10-11' },
			{ from: '2026-10-12', to: '2026-10-18' }
		]);
		// Made to begin next week, since this one was reported the old way: nothing is open yet.
		expect(openPeriods({ ...weekly, firstFrom: '2026-10-12' }, [], '2026-10-10')).toEqual([]);
		// After a closed report the periods follow it.
		expect(openPeriods({ ...weekly, firstFrom: '2026-09-07' }, [sent], '2026-09-30')).toEqual([
			{ from: '2026-09-28', to: '2026-10-04' }
		]);
	});

	it('ends a period where its draft says, so two weeks are not asked for after one', () => {
		const draft = receiverReport('2026-09-28', '2026-10-11', 'draft');
		expect(openPeriods(weekly, [sent, draft], '2026-10-07')).toEqual([
			{ from: '2026-09-28', to: '2026-10-11' }
		]);
		// A draft with an end that cannot be is not followed.
		const broken = receiverReport('2026-09-28', '2026-11-30', 'draft');
		expect(openPeriods(weekly, [sent, broken], '2026-09-29')).toEqual([
			{ from: '2026-09-28', to: '2026-10-04' }
		]);
	});
});
