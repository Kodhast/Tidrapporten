import { describe, expect, it } from 'vitest';
import { absenceCountings } from './flex.ts';
import { freeDaysByDate } from './helgdagar.ts';
import {
	asksOverSchedule,
	dueChecks,
	flexSentKey,
	isReportTime,
	keepHandled,
	reminderNotice,
	type Check,
	type ReminderData
} from './paminnelser.ts';
import { withSickLeaves } from './sjukskrivning.ts';
import {
	absenceTypes,
	absentAllDay,
	assignment,
	at,
	employer,
	receiver,
	receiverReport,
	report,
	scopedReceiver,
	sickLeave,
	work
} from './testdata.ts';
import { addDays } from './tid.ts';
import type { Entry, Settings, SickLeave } from './types.ts';

const settings: Settings = {
	noTimerBy: '09:30',
	timerRunningAt: '19:00',
	remindEmptyDay: true,
	reportReminderFridayAt: '15:00',
	flexWarning: 1200,
	timerNotice: 'pauses',
	remindOverSchedule: false,
	remindCertificate: false,
	remindSickPayEnd: false,
	remindSickLeaveEnd: false
};

const keys = (checks: Check[]) => checks.map((c) => c.key);

// 2026-11-26 is a Thursday, 2026-11-27 a Friday.
describe('dueChecks', () => {
	it('looks at no timer, the empty day and the flex from 09:30, for two hours', () => {
		expect(dueChecks(at('2026-11-26', '09:29'), settings, new Set())).toEqual([]);
		expect(keys(dueChecks(at('2026-11-26', '09:30'), settings, new Set()))).toEqual([
			'noTimer_2026-11-26',
			'emptyDay_2026-11-26',
			'flex_2026-11-26'
		]);
		expect(dueChecks(at('2026-11-26', '11:30'), settings, new Set())).toEqual([]);
	});

	it('leaves out what is handled, and the flex in a week it was sent', () => {
		const handled = new Set(['noTimer_2026-11-26', flexSentKey('2026-W48')]);
		expect(keys(dueChecks(at('2026-11-26', '09:45'), settings, handled))).toEqual([
			'emptyDay_2026-11-26'
		]);
	});

	it('looks at the running timer at 19:00 and the report on Friday at 15:00 only', () => {
		expect(keys(dueChecks(at('2026-11-26', '19:10'), settings, new Set()))).toEqual([
			'timerRunning_2026-11-26'
		]);
		expect(dueChecks(at('2026-11-26', '15:10'), settings, new Set())).toEqual([]);
		expect(keys(dueChecks(at('2026-11-27', '15:10'), settings, new Set()))).toEqual([
			'report_2026-W48'
		]);
	});

	it('looks at the report every day at 15:00 for a user with periods (ADR 0024)', () => {
		// Which day the report is due is for reminderNotice: it depends on the receivers.
		const thursday = at('2026-11-26', '15:10');
		expect(isReportTime(thursday, settings)).toBe(true);
		expect(isReportTime(at('2026-11-26', '14:50'), settings)).toBe(false);
		expect(isReportTime(thursday, { ...settings, reportReminderFridayAt: null })).toBe(false);
		expect(keys(dueChecks(thursday, settings, new Set(), true))).toEqual(['report_2026-11-26']);
		expect(dueChecks(thursday, settings, new Set(['report_2026-11-26']), true)).toEqual([]);
	});

	it('takes nothing that is turned off, and the empty day at 09:30 without "no timer"', () => {
		const off: Settings = {
			...settings,
			noTimerBy: null,
			timerRunningAt: null,
			remindEmptyDay: false,
			reportReminderFridayAt: null,
			flexWarning: 0
		};
		expect(dueChecks(at('2026-11-27', '09:30'), off, new Set())).toEqual([]);
		expect(dueChecks(at('2026-11-27', '15:00'), off, new Set())).toEqual([]);
		expect(dueChecks(at('2026-11-27', '19:00'), off, new Set())).toEqual([]);
		expect(
			keys(dueChecks(at('2026-11-26', '09:40'), { ...off, remindEmptyDay: true }, new Set()))
		).toEqual(['emptyDay_2026-11-26']);
	});

	it('follows the local clock over summer time, in both directions', () => {
		// Summer time starts 2026-03-29 and ends 2026-10-25; the function runs in UTC.
		for (const day of ['2026-03-27', '2026-03-30', '2026-10-23', '2026-10-26']) {
			expect(keys(dueChecks(at(day, '09:30'), settings, new Set()))).toContain(`noTimer_${day}`);
			expect(dueChecks(at(day, '09:29'), settings, new Set())).toEqual([]);
		}
	});
});

const data = (overrides: Partial<ReminderData> = {}): ReminderData => ({
	assignments: [assignment()],
	receivers: { a1: [receiver()] },
	entries: [],
	reports: [],
	freeDays: freeDaysByDate([]),
	countings: absenceCountings(absenceTypes),
	timer: null,
	now: at('2026-11-26', '09:30'),
	pauses: new Set(),
	sickLeaves: [],
	...overrides
});

const check = (kind: Check['kind']): Check => ({ kind, key: kind });

describe('reminderNotice', () => {
	it('no timer: on a workday without time, with the button to start it', () => {
		expect(reminderNotice(check('noTimer'), data(), settings)).toEqual({
			kind: 'noTimer',
			title: 'Ingen timer igång',
			body: 'Klockan är 09:30 och dagen har ingen tid än.',
			url: '/?gor=starta',
			action: 'Starta timern'
		});
	});

	it('no timer: not with a timer, time, absence or a pause, nor on a day off', () => {
		const timer = {
			assignmentId: 'a1',
			subject: { kind: 'code' as const, codeId: 'c1' },
			start: at('2026-11-26', '08:00')
		};
		const none = [
			data({ timer }),
			data({ entries: [work('2026-11-26', '07:00', '08:00')] }),
			data({ entries: [absentAllDay('2026-11-26', 'semester')] }),
			data({ pauses: new Set(['2026-11-26']) }),
			data({ now: at('2026-11-28', '09:30') }), // Saturday
			data({ now: at('2026-12-25', '09:30') }), // juldagen
			data({ assignments: [assignment({ archived: true })] }),
			data({ assignments: [assignment({ startDate: '2026-12-01' })] })
		];
		for (const d of none) expect(reminderNotice(check('noTimer'), d, settings)).toBeNull();
	});

	it('no timer: on a workday in a part-time sick leave, not on a whole sick day (ADR 0025)', () => {
		// 2026-11-26 is a Thursday.
		const sick = (minutes: number | null) => {
			const d = data({ assignments: [assignment({ employerId: 'g1' })] });
			const weekdays = [0, 0, 0, minutes, 0];
			const leave = sickLeave({
				from: '2026-11-23',
				steps: [{ from: '2026-11-23', percent: 50, weekdays }]
			});
			return { ...d, entries: withSickLeaves([], [leave], d, '2026-11-30') };
		};
		expect(reminderNotice(check('noTimer'), sick(240), settings)).not.toBeNull();
		expect(reminderNotice(check('noTimer'), sick(null), settings)).toBeNull();
	});

	it('timer running: the start, with the day when it began another day', () => {
		const timer = (date: string, time: string) => ({
			assignmentId: 'a1',
			subject: { kind: 'code' as const, codeId: 'c1' },
			start: at(date, time)
		});
		const now = at('2026-11-26', '19:00');
		expect(
			reminderNotice(
				check('timerRunning'),
				data({ now, timer: timer('2026-11-26', '08:12') }),
				settings
			)
		).toMatchObject({
			title: 'Timern går fortfarande',
			body: 'Startad 08:12.',
			url: '/?gor=stoppa',
			action: 'Stoppa'
		});
		expect(
			reminderNotice(
				check('timerRunning'),
				data({ now, timer: timer('2026-11-25', '22:10') }),
				settings
			)?.body
		).toBe('Startad onsdag 25 november 22:10.');
		expect(reminderNotice(check('timerRunning'), data({ now }), settings)).toBeNull();
		// In a lunch until 19:30 the timer is not running.
		expect(
			reminderNotice(
				check('timerRunning'),
				data({ now, timer: timer('2026-11-26', '19:30') }),
				settings
			)
		).toBeNull();
		// An open lunch since 12:05 (issue 115) waits for the owner, so it is reminded of.
		const lunch = { ...timer('2026-11-26', '12:05'), pausedSince: at('2026-11-26', '12:05') };
		expect(
			reminderNotice(check('timerRunning'), data({ now, timer: lunch }), settings)
		).toMatchObject({
			title: 'Pausen pågår fortfarande',
			body: 'Sedan 12:05. Arbetad tid är sparad.',
			url: '/?gor=stoppa'
		});
	});

	it('empty day: the latest workday, also Friday on a Monday', () => {
		expect(reminderNotice(check('emptyDay'), data(), settings)).toMatchObject({
			title: 'Onsdagen saknar tid',
			body: 'Fyll i eller markera frånvaro.',
			url: '/#/dag/2026-11-25',
			action: 'Öppna dagen'
		});
		expect(
			reminderNotice(check('emptyDay'), data({ now: at('2026-11-30', '09:30') }), settings)?.url
		).toBe('/#/dag/2026-11-27');
		const filled = [
			data({ entries: [work('2026-11-25', '08:00', '12:00')] }),
			data({ entries: [absentAllDay('2026-11-25', 'semester')] }),
			data({ pauses: new Set(['2026-11-25']) }),
			data({ assignments: [assignment({ startDate: '2026-11-26' })] })
		];
		for (const d of filled) expect(reminderNotice(check('emptyDay'), d, settings)).toBeNull();
	});

	it('report: the receivers without a sent report this week', () => {
		const now = at('2026-11-27', '15:00');
		const two = { a1: [receiver(), receiver({ id: 'r2', position: 2 })] };
		const days = [480, 480, 480, 480, 480, 0, 0];
		expect(reminderNotice(check('report'), data({ now, receivers: two }), settings)).toEqual({
			kind: 'report',
			title: 'Veckorapporten är inte skickad',
			body: '2 mottagare väntar.',
			url: '/#/vecka/2026-W48/sammanfattning',
			action: 'Öppna veckan'
		});
		const oneSent = data({
			now,
			receivers: two,
			reports: [report('2026-W48', 'sent', days), report('2026-W48', 'unlocked', days, 'r2')]
		});
		expect(reminderNotice(check('report'), oneSent, settings)?.body).toBe('1 mottagare väntar.');
		const allSent = data({
			now,
			reports: [report('2026-W48', 'sent', days)]
		});
		expect(reminderNotice(check('report'), allSent, settings)).toBeNull();
		const archived = data({ now, receivers: { a1: [receiver({ archived: true })] } });
		expect(reminderNotice(check('report'), archived, settings)).toBeNull();
	});

	// Week 40 of 2026 is 28 September to 4 October: the employer's period ends with the month, on
	// Wednesday, and the next one on Sunday. Week 53 is 28 December to 3 January, where New Year's
	// Eve and New Year's Day are free.
	describe('report per period (ADR 0024)', () => {
		const employed = [assignment({ employerId: 'g1', customerId: 'k1' })];
		const withReceivers = (day: string, overrides: Partial<ReminderData> = {}) =>
			data({
				now: at(day, '15:00'),
				assignments: employed,
				scopedReceivers: [scopedReceiver()],
				periodReports: [],
				...overrides
			});
		const notice = (d: ReminderData) => reminderNotice(check('report'), d, settings);

		it('reminds on the period’s last workday: the month’s last day, then Friday', () => {
			expect(notice(withReceivers('2026-09-29'))).toBeNull();
			expect(notice(withReceivers('2026-09-30'))).toEqual({
				kind: 'report',
				title: 'Rapporten är inte skickad',
				body: '1 mottagare väntar.',
				url: '/#/vecka/2026-W40/sammanfattning',
				action: 'Öppna veckan'
			});
			const sent = [receiverReport('2026-09-28', '2026-09-30', 'sent')];
			// Sent: nothing more that day. The next period, 1–4 October, is due on Friday.
			expect(notice(withReceivers('2026-09-30', { periodReports: sent }))).toBeNull();
			expect(notice(withReceivers('2026-10-01', { periodReports: sent }))).toBeNull();
			expect(notice(withReceivers('2026-10-02', { periodReports: sent }))?.body).toBe(
				'1 mottagare väntar.'
			);
		});

		it('reminds of a period that was unlocked and is not sent again', () => {
			const unlocked = [receiverReport('2026-09-28', '2026-09-30', 'unlocked')];
			expect(notice(withReceivers('2026-09-29', { periodReports: unlocked }))).toBeNull();
			expect(notice(withReceivers('2026-09-30', { periodReports: unlocked }))?.body).toBe(
				'1 mottagare väntar.'
			);
			// The next period's last workday reminds of the receiver once, also when that one is sent.
			const next = receiverReport('2026-10-01', '2026-10-04', 'sent');
			for (const periodReports of [unlocked, [...unlocked, next]]) {
				expect(notice(withReceivers('2026-10-02', { periodReports }))?.body).toBe(
					'1 mottagare väntar.'
				);
			}
		});

		it('does not remind ahead of an unlocked period that has not come yet', () => {
			const periodReports = [
				receiverReport('2026-09-28', '2026-09-30', 'sent'),
				receiverReport('2026-10-01', '2026-10-04', 'unlocked')
			];
			expect(notice(withReceivers('2026-09-30', { periodReports }))).toBeNull();
			expect(notice(withReceivers('2026-10-02', { periodReports }))).not.toBeNull();
		});

		it('follows the week for a receiver that does not break at the month’s end', () => {
			const weekly = { scopedReceivers: [scopedReceiver({ breakAtMonthEnd: false })] };
			expect(notice(withReceivers('2026-09-30', weekly))).toBeNull();
			expect(notice(withReceivers('2026-10-02', weekly))).not.toBeNull();
		});

		it('takes the last workday before free days at the period’s end', () => {
			// 28–31 December: Thursday is New Year's Eve, so Wednesday is the last workday.
			expect(notice(withReceivers('2026-12-29'))).toBeNull();
			expect(notice(withReceivers('2026-12-30'))).not.toBeNull();
			expect(notice(withReceivers('2026-12-31'))).toBeNull();
		});

		it('counts each receiver that is due, not archived ones or ones without work in scope', () => {
			const receivers = [
				scopedReceiver(),
				scopedReceiver({ id: 'm2', scope: { kind: 'customer', id: 'k1' }, breakAtMonthEnd: false }),
				scopedReceiver({ id: 'm3', scope: { kind: 'customer', id: 'k2' }, breakAtMonthEnd: false }),
				scopedReceiver({ id: 'm4', archived: true })
			];
			const sent = [receiverReport('2026-09-28', '2026-09-30', 'sent')];
			expect(
				notice(withReceivers('2026-10-02', { scopedReceivers: receivers, periodReports: sent }))
					?.body
			).toBe('2 mottagare väntar.');
		});

		it('no longer asks for the receivers below the assignments', () => {
			// Friday 27 November with an unsent week below the assignment, and a sent period.
			const sent = [receiverReport('2026-11-23', '2026-11-29', 'sent')];
			expect(notice(withReceivers('2026-11-27', { periodReports: sent }))).toBeNull();
		});
	});

	it('flex: over the limit on either side, not at it', () => {
		const opening = (openingFlex: number) =>
			data({
				assignments: [assignment({ startDate: '2026-11-26', openingFlex })],
				now: at('2026-11-26', '00:00')
			});
		expect(reminderNotice(check('flex'), opening(1260), settings)).toEqual({
			kind: 'flex',
			title: 'Flexsaldot är +21,0 h',
			body: 'Gränsen är ±20 h.',
			url: '/',
			action: 'Öppna'
		});
		expect(reminderNotice(check('flex'), opening(-1260), settings)?.title).toBe(
			'Flexsaldot är −21,0 h'
		);
		expect(reminderNotice(check('flex'), opening(1200), settings)).toBeNull();
	});

	it('flex: against the employment when the employer has periods (ADR 0021)', () => {
		// The assignment's own +21 h is not in the total: the employment's −21 h opening is.
		const withEmployment = data({
			assignments: [assignment({ startDate: '2026-11-26', openingFlex: 1260, employerId: 'g1' })],
			employers: [
				employer({
					terms: [{ from: '2026-11-26', scopePercent: 100, workdayMinutes: 480 }],
					openingFlex: -1260
				})
			],
			now: at('2026-11-26', '00:00')
		});
		expect(reminderNotice(check('flex'), withEmployment, settings)?.title).toBe(
			'Flexsaldot är −21,0 h'
		);
	});
});

describe('keepHandled', () => {
	it('drops what was handled two weeks ago or more', () => {
		const now = at('2026-11-26', '09:30');
		const day = 24 * 60 * 60_000;
		expect(keepHandled({ a: now - day, b: now - 14 * day, c: now - 13 * day }, now)).toEqual({
			a: now - day,
			c: now - 13 * day
		});
	});
});

describe('the reminders of a sick leave (issue 187)', () => {
	const on: Settings = {
		...settings,
		remindOverSchedule: true,
		remindCertificate: true,
		remindSickPayEnd: true,
		remindSickLeaveEnd: true
	};
	const MONDAY = '2027-01-11';
	const a = assignment({ employerId: 'g1' });
	const half = [{ from: MONDAY, percent: 50, weekdays: [240, 240, 240, 240, 240] }];
	const during = (
		date: string,
		leaves: SickLeave[],
		overrides: Partial<ReminderData> = {},
		time = '09:30'
	) => {
		const d = data({ assignments: [a], now: at(date, time), ...overrides });
		return { ...d, sickLeaves: leaves, entries: withSickLeaves(d.entries, leaves, d, date) };
	};
	const notice = (kind: Check['kind'], d: ReminderData) => reminderNotice(check(kind), d, on);
	/** The days in January and February 2027 when the reminder comes. */
	const days = (kind: Check['kind'], leaves: SickLeave[], entries: Entry[] = []) =>
		Array.from({ length: 50 }, (_, i) => addDays('2027-01-01', i)).filter(
			(date) => notice(kind, during(date, leaves, { entries })) !== null
		);

	it('looks at the dated ones in the morning, each with its own switch', () => {
		const morning = at('2027-01-17', '09:30');
		const kinds = (s: Settings) => dueChecks(morning, s, new Set()).map((c) => c.kind);
		const dated = ['certificate', 'sickPayEnd', 'sickLeaveEnd'];
		expect(kinds(on)).toEqual(expect.arrayContaining(dated));
		expect(kinds(settings)).not.toEqual(expect.arrayContaining(['certificate']));
		expect(kinds({ ...on, remindCertificate: false })).not.toContain('certificate');
		expect(kinds({ ...on, remindSickPayEnd: false })).not.toContain('sickPayEnd');
		expect(kinds({ ...on, remindSickLeaveEnd: false })).not.toContain('sickLeaveEnd');
	});

	it('looks at more work than the schedule at any time, until it is sent', () => {
		const noon = at(MONDAY, '12:30');
		const key = `overSchedule_${MONDAY}`;
		expect(dueChecks(noon, on, new Set(), false, true)).toEqual([{ kind: 'overSchedule', key }]);
		expect(dueChecks(noon, on, new Set())).toEqual([]);
		expect(dueChecks(noon, on, new Set([key]), false, true)).toEqual([]);
		expect(asksOverSchedule(noon, on, new Set([key]))).toBe(false);
		expect(asksOverSchedule(noon, settings, new Set())).toBe(false);
	});

	it('says how much the running timer is over the schedule', () => {
		const timer = {
			assignmentId: 'a1',
			subject: { kind: 'code' as const, codeId: 'c1' },
			start: at(MONDAY, '08:00')
		};
		const leaves = [sickLeave({ steps: half })];
		expect(notice('overSchedule', during(MONDAY, leaves, { timer }, '12:00'))).toBeNull();
		expect(notice('overSchedule', during(MONDAY, leaves, { timer }, '13:15'))).toEqual({
			kind: 'overSchedule',
			title: 'Mer tid än planerat i dag',
			body: '1 h 15 min över dagens schema.',
			url: '/',
			action: 'Öppna'
		});
		// In a lunch the entry before it is stored, and the timer adds nothing.
		const paused = { ...timer, start: at(MONDAY, '12:30'), pausedSince: at(MONDAY, '12:30') };
		const entries = [work(MONDAY, '08:00', '12:30')];
		expect(
			notice('overSchedule', during(MONDAY, leaves, { timer: paused, entries }, '14:00'))?.body
		).toBe('30 min över dagens schema.');
		expect(notice('overSchedule', during(MONDAY, [], { timer }, '20:00'))).toBeNull();
	});

	it('certificate: the day before day 8, when the leave reaches it', () => {
		expect(days('certificate', [sickLeave()])).toEqual(['2027-01-17']);
		expect(days('certificate', [sickLeave({ to: '2027-01-18' })])).toEqual(['2027-01-17']);
		expect(days('certificate', [sickLeave({ to: '2027-01-17' })])).toEqual([]);
	});

	it('sick pay: on day 14, when the leave goes on after it', () => {
		expect(days('sickPayEnd', [sickLeave()])).toEqual(['2027-01-24']);
		expect(days('sickPayEnd', [sickLeave({ to: '2027-01-24' })])).toEqual([]);
	});

	it('sick pay: ten days, well for two and sick again leaves four days, and a new day 8', () => {
		const leaves = [sickLeave({ to: '2027-01-20' }), sickLeave({ id: 's2', from: '2027-01-23' })];
		expect(days('sickPayEnd', leaves)).toEqual(['2027-01-26']);
		expect(days('certificate', leaves)).toEqual(['2027-01-17', '2027-01-29']);
	});

	it('sick pay: on the second day when earlier periods have used every day', () => {
		const leaves = [sickLeave({ to: '2027-01-26' }), sickLeave({ id: 's2', from: '2027-01-28' })];
		expect(days('sickPayEnd', leaves)).toEqual(['2027-01-24', '2027-01-29']);
		expect(notice('sickPayEnd', during('2027-01-29', leaves))?.title).toBe('Dag 14 har passerat');
	});

	it('end: the workday before the last day, not for one without an end or of one day', () => {
		// Friday 5 February, Sunday 7 February and Monday 8 February.
		expect(days('sickLeaveEnd', [sickLeave({ to: '2027-02-05' })])).toEqual(['2027-02-04']);
		expect(days('sickLeaveEnd', [sickLeave({ to: '2027-02-07' })])).toEqual(['2027-02-05']);
		expect(days('sickLeaveEnd', [sickLeave({ to: '2027-02-08' })])).toEqual(['2027-02-05']);
		expect(days('sickLeaveEnd', [sickLeave()])).toEqual([]);
		expect(days('sickLeaveEnd', [sickLeave({ to: MONDAY })])).toEqual([]);
	});

	it('names no sickness, and opens the leave', () => {
		const leaves = [sickLeave({ to: '2027-02-05' })];
		const notices = [
			notice('certificate', during('2027-01-17', leaves)),
			notice('sickPayEnd', during('2027-01-24', leaves)),
			notice('sickLeaveEnd', during('2027-02-04', leaves))
		];
		expect(notices.map((n) => n?.title)).toEqual([
			'I morgon är dag 8',
			'I dag är dag 14',
			'Slutdatum fredag 5 februari'
		]);
		for (const n of notices) {
			expect(`${n!.title} ${n!.body} ${n!.action}`).not.toMatch(/sjuk|läkar|intyg|frisk/i);
			expect(n!.url).toBe('/#/sjuk/s1');
		}
	});
});
