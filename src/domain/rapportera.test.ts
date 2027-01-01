import { describe, expect, it } from 'vitest';
import { absenceCountings } from './flex.ts';
import { freeDaysByDate, type FreeDays } from './helgdagar.ts';
import {
	columnLabel,
	endChoices,
	endedCount,
	isIdleDay,
	isWholeWeek,
	nextPeriod,
	openSince,
	pendingPeriod,
	pendingTitle,
	periodLine,
	receiverPeriods,
	reconcileDays,
	reconcileText,
	reportTitle,
	rowClipboard,
	tableGroups,
	tableWeeks,
	workedIn
} from './rapportera.ts';
import { periodDates } from './rapportperiod.ts';
import {
	absenceTypes,
	absentAllDay,
	assignment,
	at,
	receiverReport,
	scopedReceiver,
	work
} from './testdata.ts';
import type { Break, Entry, IsoDate } from './types.ts';

const none = freeDaysByDate([]);
const countings = absenceCountings(absenceTypes);
const a1 = assignment();

// Made-up week 51 of 2026, Monday 14 to Sunday 20 December, seen the Monday after.
const WEEK = periodDates('2026-12-14', '2026-12-20');
const TODAY = '2026-12-21';

const lunch = (date: IsoDate): Break => ({
	id: `b-${date}`,
	start: at(date, '12:00'),
	end: at(date, '13:00'),
	kind: 'lunch'
});

const reconcile = (
	entries: Entry[],
	options: {
		breaks?: Break[];
		dates?: IsoDate[];
		today?: IsoDate;
		timerStart?: number;
		freeDays?: FreeDays;
	} = {}
) =>
	reconcileDays({
		dates: options.dates ?? WEEK,
		assignments: [a1],
		entries,
		breaks: options.breaks ?? [],
		freeDays: options.freeDays ?? none,
		countings,
		timerStart: options.timerStart ?? null,
		today: options.today ?? TODAY
	});

describe('reconcileDays', () => {
	it('shows a day with a pause over its gap as fine: 8 h of 8 h, 08:00–17:00, pause 60 min', () => {
		const [monday] = reconcile(
			[work('2026-12-14', '08:00', '12:00'), work('2026-12-14', '13:00', '17:00')],
			{ breaks: [lunch('2026-12-14')] }
		);
		expect(monday).toMatchObject({ actual: 480, norm: 480, pause: 60, issues: [], gap: null });
		expect(reconcileText(monday!)).toBe('8 h av 8 h · 08:00–17:00, paus 60 min');
	});

	it('warns of a gap no pause covers', () => {
		const days = reconcile([
			work('2026-12-15', '08:00', '12:00'),
			work('2026-12-15', '13:00', '17:00')
		]);
		expect(days[1]!.issues).toEqual(['gap']);
		expect(reconcileText(days[1]!)).toBe('8 h av 8 h · lucka 12:00–13:00');
	});

	it('warns of an overlap before a gap', () => {
		const days = reconcile([
			work('2026-12-16', '08:00', '12:00'),
			work('2026-12-16', '11:00', '15:00'),
			work('2026-12-16', '16:00', '17:00')
		]);
		expect(days[2]!.issues).toEqual(['overlap', 'gap']);
		expect(reconcileText(days[2]!)).toContain('överlapp 11:00–12:00');
	});

	it('calls a past workday without time empty, but not a weekend or today', () => {
		const days = reconcile([], { today: '2026-12-18' });
		expect(days.map((d) => d.issues)).toEqual([
			['empty'], // Monday
			['empty'],
			['empty'],
			['empty'],
			[], // Friday is today: not over yet
			[],
			[]
		]);
		expect(reconcileText(days[0]!)).toBe('Ingen tid, normen är 8 h');
	});

	it('does not call a holiday empty: Christmas Day 2026 is a Friday without a norm', () => {
		const days = reconcile([], {
			dates: periodDates('2026-12-21', '2026-12-27'),
			today: '2026-12-28'
		});
		const friday = days[4]!;
		expect(friday).toMatchObject({ date: '2026-12-25', norm: 0, issues: [] });
		expect(reconcileText(friday)).toBe('Ledig · Juldagen');
	});

	it('counts whole-day absence as time on the day, so it is not empty', () => {
		const days = reconcile([absentAllDay('2026-12-17', 'semester')]);
		expect(days[3]!.issues).toEqual([]);
		expect(days[3]!.span).toBeNull();
	});

	it('says that the timer runs on the day it started', () => {
		const days = reconcile([work('2026-12-18', '08:00', '10:00')], {
			today: '2026-12-18',
			timerStart: at('2026-12-18', '10:00')
		});
		expect(days[4]!.issues).toEqual(['running']);
		expect(reconcileText(days[4]!)).toBe('2 h av 8 h · timern går');
	});

	it('gives each day its part of an interval over midnight', () => {
		const days = reconcile([work('2026-12-14', '22:00', '02:00', 'c1', '2026-12-15')]);
		expect(reconcileText(days[0]!)).toBe('2 h av 8 h · 22:00–00:00');
		expect(reconcileText(days[1]!)).toBe('2 h av 8 h · 00:00–02:00');
		expect(days[1]!.pause).toBe(0);
	});

	it('counts the hours of the day summer time ends, 25 October 2026, by the clock', () => {
		// 01:00 to 05:00 by the clock is five hours: 02:00–03:00 comes twice.
		const [sunday] = reconcile([work('2026-10-25', '01:00', '05:00')], {
			dates: ['2026-10-25'],
			today: '2026-10-26'
		});
		expect(sunday).toMatchObject({ actual: 300, pause: 0 });
	});

	it('has nothing to look over on days after today', () => {
		const days = reconcile(
			[work('2026-12-17', '08:00', '09:00'), work('2026-12-17', '10:00', '11:00')],
			{ today: '2026-12-16' }
		);
		expect(days[3]!.issues).toEqual([]);
	});

	it('says why a day is off: an eve, the weekend and a day off of the owner’s', () => {
		const freeDays = freeDaysByDate([{ date: '2026-12-30', free: true, name: 'Klämdag' }]);
		const days = reconcile([], {
			dates: periodDates('2026-12-28', '2027-01-03'),
			today: '2027-01-04',
			freeDays
		});
		expect(days.map(reconcileText)).toEqual([
			'Ingen tid, normen är 8 h',
			'Ingen tid, normen är 8 h',
			'Ledig · Klämdag',
			'Ledig · Nyårsafton',
			'Ledig · Nyårsdagen',
			'Ledig · Helg',
			'Ledig · Helg'
		]);
		expect(days.map(isIdleDay)).toEqual([false, false, true, true, true, true, true]);
	});

	it('does not call an eve that is worked a day off', () => {
		const [eve] = reconcile([], {
			dates: ['2026-12-31'],
			today: '2027-01-04',
			freeDays: freeDaysByDate([{ date: '2026-12-31', free: false, name: 'Nyårsafton' }])
		});
		expect(reconcileText(eve!)).toBe('Ingen tid, normen är 8 h');
	});

	it('shows the time on a day off, and that it is one', () => {
		const days = reconcile([work('2026-12-19', '10:00', '11:00')]);
		expect(reconcileText(days[5]!)).toBe('1 h · Ledig · Helg · 10:00–11:00');
		expect(isIdleDay(days[5]!)).toBe(false);
	});

	it('has no working time on a weekday outside the assignment', () => {
		const [day] = reconcile([], { dates: ['2025-12-15'] });
		expect(reconcileText(day!)).toBe('Ingen arbetstid');
	});
});

const employer = scopedReceiver();
const customer = scopedReceiver({
	id: 'm2',
	name: 'Kund A',
	scope: { kind: 'customer', id: 'k1' },
	breakAtMonthEnd: false,
	order: 1
});
// Every period has time, unless a test says otherwise.
const any = () => true;
const sent = (receiverId: string, from: IsoDate, to: IsoDate) =>
	receiverReport(from, to, 'sent', { receiverId, id: `${receiverId}_${from}` });

describe('pendingPeriod', () => {
	const before = [sent('m1', '2026-12-07', '2026-12-13'), sent('m2', '2026-12-07', '2026-12-13')];

	it('asks for the oldest ended period, to the employer first', () => {
		const pending = pendingPeriod([customer, employer], before, TODAY, any)!;
		expect(pending).toMatchObject({ from: '2026-12-14', to: '2026-12-20', receiver: employer });
		expect(pendingTitle(pending, TODAY)).toBe('Vecka 51 är slut och inte rapporterad');
		expect(reportTitle(pending, TODAY)).toBe('Rapportera vecka 51');
	});

	it('goes on to the customer when the employer has its report', () => {
		const reports = [...before, sent('m1', '2026-12-14', '2026-12-20')];
		expect(pendingPeriod([customer, employer], reports, TODAY, any)?.receiver).toBe(customer);
	});

	it('asks for nothing when only the running period is open, or nothing is sent yet', () => {
		const reports = [
			...before,
			sent('m1', '2026-12-14', '2026-12-20'),
			sent('m2', '2026-12-14', '2026-12-20')
		];
		expect(pendingPeriod([customer, employer], reports, TODAY, any)).toBeNull();
		expect(pendingPeriod([customer, employer], [], TODAY, any)).toBeNull();
		expect(pendingPeriod([{ ...employer, archived: true }], before, TODAY, any)).toBeNull();
	});

	it('breaks the employer’s period at the month’s end: 28–31 December, then 1–3 January', () => {
		const today = '2027-01-04';
		const reports = [sent('m1', '2026-12-21', '2026-12-27')];
		const pending = pendingPeriod([employer], reports, today, any)!;
		expect(pending).toMatchObject({ from: '2026-12-28', to: '2026-12-31' });
		expect(pendingTitle(pending, today)).toBe(
			'Perioden 28–31 dec 2026 är slut och inte rapporterad'
		);
		expect(reportTitle(pending, today)).toBe('Rapportera 28–31 dec 2026');
		expect(endedCount([employer], reports, today, any)).toBe(2);
	});
});

describe('receiverPeriods', () => {
	const today = '2027-01-04';
	const week53 = { from: '2026-12-28', to: '2027-01-03' };

	it('lists each receiver’s periods in the week with their state', () => {
		const reports = [
			sent('m1', '2026-12-21', '2026-12-27'),
			{
				...sent('m1', '2026-12-28', '2026-12-31'),
				lines: [{ rowId: 'R-arbete', minutesPerDay: [480, 480, 480, 480] }],
				snapshot: {
					sentAt: at('2027-01-01', '09:30'),
					receiverName: 'Exempelkonsult AB',
					rowNames: {},
					assignmentNames: {},
					actualMinutes: 1920
				}
			},
			sent('m2', '2026-12-21', '2026-12-27')
		];
		const periods = receiverPeriods([customer, employer], reports, week53, today, any);
		expect(periods.map((p) => [p.receiver.id, p.from, p.to, p.state])).toEqual([
			['m1', '2026-12-28', '2026-12-31', 'sent'],
			['m1', '2027-01-01', '2027-01-03', 'ended'],
			['m2', '2026-12-28', '2027-01-03', 'ended']
		]);
		const label = (at: number) => `dag ${new Date(at).getUTCDate()}`;
		expect(periodLine(periods[0]!, today, label)).toBe('28–31 dec 2026 · 32 h · skickad dag 1');
		expect(periodLine(periods[1]!, today, label)).toBe('1–3 jan · inte rapporterad');
	});

	it('follows a draft’s end, and says that the period today lies in goes on', () => {
		const reports = [
			sent('m1', '2026-12-21', '2026-12-27'),
			receiverReport('2026-12-28', '2027-01-03', 'draft')
		];
		const periods = receiverPeriods([employer], reports, week53, today, any);
		expect(periods.map((p) => [p.from, p.to, p.state, p.report?.status])).toEqual([
			['2026-12-28', '2027-01-03', 'ended', 'draft']
		]);
		const now = receiverPeriods([employer], reports, { from: today, to: '2027-01-10' }, today, any);
		expect(now.map((p) => p.state)).toEqual(['ongoing']);
		expect(periodLine(now[0]!, today, () => '')).toBe('Vecka 1 · 4–10 jan · pågår');
	});

	it('keeps an archived receiver’s sent periods and an unlocked one’s state', () => {
		const reports = [
			{ ...sent('m1', '2026-12-28', '2026-12-31'), status: 'unlocked' as const },
			sent('m2', '2026-12-28', '2027-01-03')
		];
		const periods = receiverPeriods(
			[employer, { ...customer, archived: true }],
			reports,
			week53,
			today,
			any
		);
		expect(periods.map((p) => [p.receiver.id, p.from, p.state])).toEqual([
			['m1', '2026-12-28', 'unlocked'],
			['m1', '2027-01-01', 'ended'],
			['m2', '2026-12-28', 'sent']
		]);
		expect(periodLine(periods[0]!, today, () => '')).toBe('28–31 dec 2026 · 0 h · upplåst');
		expect(periodLine(periods[2]!, today, () => '')).toBe(
			'Vecka 53 · 28 dec–3 jan · 0 h · skickad'
		);
	});
});

describe('periods without time', () => {
	const reports = [sent('m1', '2026-12-07', '2026-12-13')];
	const today = '2026-12-28';
	// Time in week 52 only; week 51 has none.
	const worked = workedIn(
		[assignment({ employerId: 'g1' })],
		[work('2026-12-22', '08:00', '12:00')]
	);

	it('asks only for a period with time in the receiver’s scope, as the start page does', () => {
		expect(pendingPeriod([employer], reports, today, worked)).toMatchObject({
			from: '2026-12-21'
		});
		expect(endedCount([employer], reports, today, worked)).toBe(1);
		const week51 = { from: '2026-12-14', to: '2026-12-20' };
		const [empty] = receiverPeriods([employer], reports, week51, today, worked);
		expect(empty!.state).toBe('empty');
		expect(periodLine(empty!, today, () => '')).toBe('Vecka 51 · 14–20 dec · ingen tid');
	});

	it('does not count time on an assignment outside the scope', () => {
		const other = workedIn(
			[assignment({ employerId: 'g2' })],
			[work('2026-12-22', '08:00', '12:00')]
		);
		expect(pendingPeriod([employer], reports, today, other)).toBeNull();
	});

	it('follows the entries from the oldest open period', () => {
		expect(openSince([employer, customer], reports, today)).toBe('2026-12-14');
		// Before a first sent report the periods begin with this week.
		expect(openSince([customer], [], today)).toBe('2026-12-28');
		expect(openSince([{ ...employer, archived: true }], reports, today)).toBeNull();
	});
});

describe('unlocked periods and the next receiver', () => {
	const today = '2026-12-21';
	const week51 = { from: '2026-12-14', to: '2026-12-20' };
	const both = workedIn(
		[assignment({ employerId: 'g1', customerId: 'k1' })],
		[work('2026-12-15', '08:00', '12:00')]
	);

	it('counts an unlocked period that has ended as waiting, as the start page does', () => {
		const reports = [{ ...sent('m1', '2026-12-07', '2026-12-13'), status: 'unlocked' as const }];
		const never = () => false;
		expect(pendingPeriod([employer], reports, today, never)).toMatchObject({
			from: '2026-12-07',
			to: '2026-12-13'
		});
		expect(endedCount([employer], reports, today, never)).toBe(1);
	});

	it('goes on to the customer’s period within the days just sent', () => {
		const reports = [
			sent('m1', '2026-12-07', '2026-12-13'),
			sent('m2', '2026-12-07', '2026-12-13'),
			sent('m1', '2026-12-14', '2026-12-20')
		];
		const done = { receiverId: 'm1', ...week51 };
		expect(nextPeriod([employer, customer], reports, today, both, done)).toMatchObject({
			receiver: customer,
			...week51
		});
		// Nothing more when the customer has its report too, or has no time in the days.
		const all = [...reports, sent('m2', '2026-12-14', '2026-12-20')];
		expect(nextPeriod([employer, customer], all, today, both, done)).toBeNull();
		expect(nextPeriod([employer, customer], reports, today, () => false, done)).toBeNull();
	});

	it('does not go on to a period outside the days just sent', () => {
		// The customer is a week behind: its period 7–13 December is not the next step of week 51.
		const reports = [
			sent('m1', '2026-12-07', '2026-12-13'),
			sent('m2', '2026-11-30', '2026-12-06'),
			sent('m1', '2026-12-14', '2026-12-20')
		];
		const done = { receiverId: 'm1', ...week51 };
		expect(nextPeriod([employer, customer], reports, today, () => true, done)).toBeNull();
	});
});

describe('endChoices', () => {
	it('offers the month’s end and Sunday when the month ends in the week', () => {
		expect(endChoices('2026-12-28', true)).toEqual([
			{ to: '2026-12-31', detail: '4 dagar · månaden ut (förslaget)' },
			{ to: '2027-01-03', detail: '7 dagar · hela veckan, över månadsskiftet' }
		]);
		expect(endChoices('2026-12-28', false)[1]!.detail).toBe(
			'7 dagar · hela veckan, över månadsskiftet (förslaget)'
		);
	});

	it('offers only Sunday in a week within the month, also from a day in it', () => {
		expect(endChoices('2026-12-14', true)).toEqual([
			{ to: '2026-12-20', detail: '7 dagar · veckan ut (förslaget)' }
		]);
		expect(endChoices('2027-01-01', true)).toEqual([
			{ to: '2027-01-03', detail: '3 dagar · veckan ut (förslaget)' }
		]);
	});
});

describe('the table', () => {
	const receiver = scopedReceiver({
		mapping: { c1: 'R-arbete', i1: 'R-internt', semester: 'R-ledigt' }
	});
	const sources = [
		{ id: 'c1', name: 'Utveckling', assignment: 'Uppdrag A', assignmentId: 'a1', absence: false },
		{ id: 'c2', name: 'Möten', assignment: 'Uppdrag B', assignmentId: 'a2', absence: false },
		{ id: 'i1', name: 'Internmöte', assignment: 'Internt', assignmentId: 'int', absence: false },
		{ id: 'semester', name: 'Semester', assignment: null, assignmentId: null, absence: true }
	];
	const report = {
		lines: [
			{ rowId: 'R-arbete', minutesPerDay: [480, 0] },
			{ rowId: 'R-internt', minutesPerDay: [0, 120] },
			{ rowId: 'R-ledigt', minutesPerDay: [0, 360] }
		],
		byAssignment: {}
	};
	const title = (id: string) => (id === 'int' ? 'Internt' : `Uppdrag A · Kund A (${id})`);

	it('groups the employer’s rows by assignment, internal time and absence', () => {
		const groups = tableGroups(receiver, report, sources, title);
		expect(groups.map((g) => [g.title, g.rows.map((r) => r.name)])).toEqual([
			['Uppdrag A · Kund A (a1)', ['Arbete']],
			['Internt', ['Internt']],
			['Frånvaro', ['Frånvaro']]
		]);
		expect(groups[0]!.rows[0]!.minutes).toEqual([480, 0]);
	});

	it('keeps two assignments with the same name in groups of their own', () => {
		const twins = [
			{ id: 'c1', name: 'Utveckling', assignment: 'Uppdrag', assignmentId: 'a1', absence: false },
			{ id: 'c2', name: 'Utveckling', assignment: 'Uppdrag', assignmentId: 'a2', absence: false }
		];
		const two = scopedReceiver({
			rows: [
				{ id: 'R1', name: 'Ett' },
				{ id: 'R2', name: 'Två' }
			],
			mapping: { c1: 'R1', c2: 'R2' }
		});
		const lines = [
			{ rowId: 'R1', minutesPerDay: [60] },
			{ rowId: 'R2', minutesPerDay: [60] }
		];
		const groups = tableGroups(two, { lines, byAssignment: {} }, twins, (id) => `Uppdrag (${id})`);
		expect(groups.map((g) => g.title)).toEqual(['Uppdrag (a1)', 'Uppdrag (a2)']);
	});

	it('puts a row with time of several kinds first, without a heading', () => {
		const mixed = { ...receiver, mapping: { ...receiver.mapping, c2: 'R-arbete' } };
		expect(tableGroups(mixed, report, sources, title).map((g) => g.title)).toEqual([
			'',
			'Internt',
			'Frånvaro'
		]);
	});

	it('shows a sent report with the names its rows were sent with', () => {
		const names = { 'R-arbete': 'Arbete (då)' };
		const nameOf = (sent: boolean) =>
			tableGroups(receiver, report, sources, title, names, sent)
				.flatMap((g) => g.rows)
				.find((r) => r.rowId === 'R-arbete')?.name;
		expect(nameOf(true)).toBe('Arbete (då)');
		// An unlocked one is being changed and is sent with the names as they are now.
		expect(nameOf(false)).toBe('Arbete');
	});

	it('is one group for other receivers, and keeps the name of a row that is gone', () => {
		const groups = tableGroups(
			{ ...receiver, scope: { kind: 'customer', id: 'k1' }, rows: receiver.rows.slice(1) },
			report,
			sources,
			title,
			{ 'R-arbete': 'Arbete (då)' }
		);
		expect(groups).toHaveLength(1);
		expect(groups[0]!.rows.map((r) => r.name)).toEqual(['Arbete (då)', 'Internt', 'Frånvaro']);
	});

	it('shows a long period week by week, weekends only with time', () => {
		const dates = periodDates('2026-12-28', '2027-01-04');
		const saturday = [0, 0, 0, 0, 0, 60, 0, 0];
		expect(tableWeeks(dates, [])).toEqual([
			{ week: '2026-W53', days: [0, 1, 2, 3, 4], all: [0, 1, 2, 3, 4, 5, 6] },
			{ week: '2027-W01', days: [7], all: [7] }
		]);
		expect(tableWeeks(dates, [saturday])[0]!.days).toEqual([0, 1, 2, 3, 4, 5]);
	});

	it('heads the columns with the day of the month when the period is not a whole week', () => {
		expect(columnLabel('2026-12-28', true)).toBe('Må 28');
		expect(columnLabel('2026-12-28', false)).toBe('Må');
		expect(isWholeWeek('2026-12-14', '2026-12-20')).toBe(true);
		expect(isWholeWeek('2026-12-28', '2026-12-31')).toBe(false);
		expect(isWholeWeek('2026-12-15', '2026-12-21')).toBe(false);
	});

	it('copies a row with a tab between the days and 0 for a day without time', () => {
		expect(rowClipboard([480, 0, 450], [0, 1, 2])).toBe('8\t0\t7,5');
		expect(rowClipboard([480, 0, 450], [2])).toBe('7,5');
	});
});
