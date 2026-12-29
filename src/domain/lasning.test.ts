import { describe, expect, it } from 'vitest';
import {
	datesOfEntry,
	dayStatus,
	entryChange,
	isOpenDay,
	reportChange,
	weekStatus,
	weeksOfEntry,
	withWeeks,
	type PeriodLocks
} from './lasning.ts';
import {
	absentAllDay,
	absentFor,
	assignment,
	receiverReport,
	report,
	scopedReceiver,
	work
} from './testdata.ts';
import type { LegacyReport, Report, ReportStatus } from './types.ts';

const r = (status: ReportStatus, receiverId = 'r1', week = '2026-W48'): LegacyReport =>
	report(week, status, [480, 480, 480, 480, 480, 0, 0], receiverId);

describe('weekStatus', () => {
	it.each([
		[[], 'open'],
		[[r('draft')], 'open'],
		[[r('draft'), r('unlocked', 'r2')], 'unlocked'],
		[[r('unlocked'), r('sent', 'r2')], 'sent'],
		[[r('sent', 'r1', '2026-W47')], 'open'], // another week
		[[{ ...r('sent'), assignmentId: 'a2' }], 'open'] // another assignment
	] as [LegacyReport[], string][])('%j is %s', (reports, status) => {
		expect(weekStatus(reports, 'a1', '2026-W48')).toBe(status);
	});
});

describe('weeksOfEntry', () => {
	it('is one week for an interval within a week and for a whole day', () => {
		expect(weeksOfEntry(work('2026-11-25', '08:00', '17:00'))).toEqual(['2026-W48']);
		expect(weeksOfEntry(absentAllDay('2026-11-29', 'semester'))).toEqual(['2026-W48']);
	});

	it('is two weeks for an interval over Sunday midnight', () => {
		const night = work('2026-11-29', '22:00', '02:00', 'c1', '2026-11-30');
		expect(weeksOfEntry(night)).toEqual(['2026-W48', '2026-W49']);
	});

	it('leaves out the next week when the interval ends exactly at midnight', () => {
		expect(weeksOfEntry(work('2026-11-29', '22:00', '00:00', 'c1', '2026-11-30'))).toEqual([
			'2026-W48'
		]);
	});
});

describe('entryChange', () => {
	const open = work('2026-11-18', '08:00', '17:00'); // 2026-W47
	const inSent = work('2026-11-25', '08:00', '17:00'); // 2026-W48
	const reports = [r('sent'), r('draft', 'r1', '2026-W47')];

	it('needs no log in an open week', () => {
		expect(entryChange(null, open, reports)).toEqual({
			logged: false,
			action: 'create',
			week: null,
			period: null
		});
	});

	it.each([
		['create', null, inSent],
		['update', inSent, { ...inSent, note: 'Rättad' }],
		['delete', inSent, null]
	] as const)('logs a %s in a sent week', (action, before, after) => {
		expect(entryChange(before, after, reports)).toEqual({
			logged: true,
			action,
			week: '2026-W48',
			period: null
		});
	});

	it('logs a move from an open week into a sent one, and out of it', () => {
		const moved = { ...open, time: inSent.time };
		expect(entryChange(open, moved, reports).logged).toBe(true);
		expect(entryChange(moved, open, reports).logged).toBe(true);
	});

	it('logs in an unlocked week too', () => {
		expect(entryChange(null, inSent, [r('unlocked')]).logged).toBe(true);
	});
});

describe('reportChange', () => {
	const draft = r('draft');
	const sent = { ...r('sent'), lastChangeId: null };
	const unlocked = { ...r('unlocked'), lastChangeId: 'log1' };
	const snapshot = {
		sentAt: 1_000,
		assignmentName: 'Exempeluppdraget',
		receiverName: 'Mottagare ett',
		codeNames: {},
		actualMinutes: 2400
	};
	const changed = (x: LegacyReport): LegacyReport => ({
		...x,
		lines: [{ receiverCodeId: 'R-arbete', minutesPerDay: [480, 480, 480, 480, 420, 0, 0] }]
	});

	it.each([
		['new draft', null, draft, { allowed: true, action: 'create', locked: false }],
		['sent at once', null, sent, { allowed: true, action: 'send', locked: false }],
		['new unlocked', null, unlocked, { allowed: false }],
		['draft changed', draft, changed(draft), { allowed: true, action: 'update', locked: false }],
		['draft sent', draft, sent, { allowed: true, action: 'send', locked: false }],
		['draft deleted', draft, null, { allowed: true, action: 'delete', locked: false }],
		['draft to unlocked', draft, unlocked, { allowed: false }],
		[
			'sent unlocked',
			sent,
			{ ...sent, status: 'unlocked', lastChangeId: 'log1' },
			{ allowed: true, action: 'unlock', locked: true }
		],
		[
			'sent unlocked from a copy with the client’s send time',
			{ ...sent, snapshot: { ...snapshot, sentAt: 2_000 } },
			{ ...sent, snapshot: { ...snapshot, sentAt: 1_000 }, status: 'unlocked' },
			{ allowed: true, action: 'unlock', locked: true }
		],
		['sent changed', sent, changed(sent), { allowed: false }],
		[
			'sent unlocked and changed',
			sent,
			changed({ ...sent, status: 'unlocked' }),
			{ allowed: false }
		],
		['sent deleted', sent, null, { allowed: false }],
		['sent to draft', sent, draft, { allowed: false }],
		[
			'unlocked changed',
			unlocked,
			changed(unlocked),
			{ allowed: true, action: 'update', locked: true }
		],
		[
			'unlocked sent again',
			unlocked,
			{ ...unlocked, status: 'sent' },
			{ allowed: true, action: 'send', locked: true }
		],
		['unlocked to draft', unlocked, { ...unlocked, status: 'draft' }, { allowed: false }],
		['unlocked deleted', unlocked, null, { allowed: false }]
	] as [string, LegacyReport | null, LegacyReport | null, object][])(
		'%s',
		(_, before, after, result) => {
			expect(reportChange(before, after)).toEqual(result);
		}
	);
});

// Week 53 of 2026 is 28 December to 3 January. The period 28–31 December is sent to the employer:
// the month ends on the Thursday.
describe('locking by period (ADR 0024)', () => {
	const locks = (reports: Report[], overrides: Partial<PeriodLocks> = {}): PeriodLocks => ({
		assignments: [
			assignment({ employerId: 'g1', customerId: 'k1' }),
			assignment({ id: 'a2', employerId: 'g2' })
		],
		receivers: [scopedReceiver()],
		reports,
		...overrides
	});
	const sent = [receiverReport('2026-12-28', '2026-12-31', 'sent')];
	const thursday = work('2026-12-31', '08:00', '17:00');
	const friday = work('2027-01-01', '08:00', '17:00');

	it('gives the days of an entry: one, or two over midnight', () => {
		expect(datesOfEntry(thursday)).toEqual(['2026-12-31']);
		expect(datesOfEntry(absentAllDay('2026-12-31', 'semester'))).toEqual(['2026-12-31']);
		expect(datesOfEntry(absentFor('2026-12-31', 300, 'sjukdom'))).toEqual(['2026-12-31']);
		expect(datesOfEntry(work('2026-12-31', '22:00', '02:00', 'c1', '2027-01-01'))).toEqual([
			'2026-12-31',
			'2027-01-01'
		]);
		expect(datesOfEntry(work('2026-12-31', '22:00', '00:00', 'c1', '2027-01-01'))).toEqual([
			'2026-12-31'
		]);
	});

	it('locks a day in the sent period but not the day after it, in the same week', () => {
		expect(dayStatus(locks(sent), 'a1', '2026-12-31')).toBe('sent');
		expect(dayStatus(locks(sent), 'a1', '2027-01-01')).toBe('open');
		expect(entryChange(null, thursday, { weeks: [], periods: locks(sent) })).toEqual({
			logged: true,
			action: 'create',
			week: null,
			period: { from: '2026-12-28', to: '2026-12-31' }
		});
		expect(entryChange(null, friday, { weeks: [], periods: locks(sent) })).toEqual({
			logged: false,
			action: 'create',
			week: null,
			period: null
		});
	});

	it('takes the reports per week and the periods as one, as the views hand them on', () => {
		const both = { weeks: [], periods: locks(sent) };
		expect(entryChange(null, thursday, both)).toEqual(
			entryChange(null, thursday, { weeks: [], periods: locks(sent) })
		);
		expect(entryChange(null, friday, both).logged).toBe(false);
		// A sent week wins over the period in the log entry, which names one of them.
		const week53: LegacyReport = {
			id: 'a1_r1_2026-W53',
			assignmentId: 'a1',
			receiverId: 'r1',
			week: '2026-W53',
			status: 'sent',
			mode: 'fillNorm',
			lines: [],
			snapshot: null,
			lastChangeId: null
		};
		expect(entryChange(null, friday, withWeeks(both, [week53]))).toMatchObject({
			logged: true,
			week: '2026-W53',
			period: null
		});
		expect(withWeeks([], [week53])).toEqual([week53]);
	});

	it('says whether a day is open for an assignment, by its week and by the periods', () => {
		const both = { weeks: [], periods: locks(sent) };
		expect(isOpenDay(both, 'a1', '2026-12-31')).toBe(false);
		expect(isOpenDay(both, 'a1', '2027-01-01')).toBe(true);
		// Another employer's assignment is not locked by this employer's period.
		expect(isOpenDay(both, 'a2', '2026-12-31')).toBe(true);
		expect(isOpenDay([], 'a1', '2026-12-31')).toBe(true);
	});

	it('logs a move into the period and out of it, and an interval that runs out of it', () => {
		const moved = { ...friday, time: thursday.time };
		expect(entryChange(friday, moved, { weeks: [], periods: locks(sent) }).logged).toBe(true);
		expect(entryChange(moved, friday, { weeks: [], periods: locks(sent) }).logged).toBe(true);
		const night = work('2026-12-27', '22:00', '02:00', 'c1', '2026-12-28');
		expect(entryChange(night, null, { weeks: [], periods: locks(sent) }).period).toEqual({
			from: '2026-12-28',
			to: '2026-12-31'
		});
	});

	it('locks only the assignments in the receiver’s scope', () => {
		const other = { ...thursday, assignmentId: 'a2' };
		expect(entryChange(null, other, { weeks: [], periods: locks(sent) }).logged).toBe(false);
		expect(
			entryChange(
				null,
				{ ...thursday, assignmentId: 'saknas' },
				{ weeks: [], periods: locks(sent) }
			).logged
		).toBe(false);
		// The customer's receiver covers the customer's assignment, another customer's not.
		const customer = (id: string) =>
			locks([receiverReport('2026-12-28', '2026-12-31', 'sent', { receiverId: 'm2' })], {
				receivers: [scopedReceiver({ id: 'm2', scope: { kind: 'customer', id } })]
			});
		expect(dayStatus(customer('k1'), 'a1', '2026-12-30')).toBe('sent');
		expect(dayStatus(customer('k2'), 'a1', '2026-12-30')).toBe('open');
		const own = locks([receiverReport('2026-12-28', '2026-12-31', 'sent', { receiverId: 'm3' })], {
			receivers: [scopedReceiver({ id: 'm3', scope: { kind: 'assignment', id: 'a2' } })]
		});
		expect(dayStatus(own, 'a2', '2026-12-30')).toBe('sent');
		expect(dayStatus(own, 'a1', '2026-12-30')).toBe('open');
	});

	it('locks in an unlocked period and under an archived receiver, but not in a draft', () => {
		const unlocked = [receiverReport('2026-12-28', '2026-12-31', 'unlocked')];
		expect(dayStatus(locks(unlocked), 'a1', '2026-12-29')).toBe('unlocked');
		expect(
			dayStatus(
				locks(sent, { receivers: [scopedReceiver({ archived: true })] }),
				'a1',
				'2026-12-29'
			)
		).toBe('sent');
		const draft = [receiverReport('2026-12-28', '2026-12-31', 'draft')];
		expect(entryChange(null, thursday, { weeks: [], periods: locks(draft) }).logged).toBe(false);
	});

	it('names the earliest period, and the week when an old report locks the entry too', () => {
		const two = [
			receiverReport('2027-01-01', '2027-01-03', 'sent'),
			receiverReport('2026-12-28', '2026-12-31', 'sent')
		];
		const night = work('2026-12-31', '22:00', '02:00', 'c1', '2027-01-01');
		expect(entryChange(null, night, { weeks: [], periods: locks(two) }).period).toEqual({
			from: '2026-12-28',
			to: '2026-12-31'
		});
		expect(
			entryChange(null, thursday, { weeks: [r('sent', 'r1', '2026-W53')], periods: locks(sent) })
		).toEqual({
			logged: true,
			action: 'create',
			week: '2026-W53',
			period: null
		});
	});
});
