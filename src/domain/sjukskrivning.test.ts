// The worked examples of issue 187: sick leaves as entries, in flex and in the reports.
import { describe, expect, it } from 'vitest';
import { assignmentFlex, timeByDay } from './flex.ts';
import { freeDaysByDate } from './helgdagar.ts';
import {
	certificateDate,
	changeStep,
	evenSchedule,
	isDerived,
	lastSickPayDate,
	leaveChangeIsLocked,
	leaveDay,
	hasSickTime,
	leaveHoldsEmployer,
	overlappingLeave,
	overSchedule,
	scheduleLabel,
	scopeOf,
	sickLeaveIdOf,
	sickDaysOf,
	spanProblem,
	stepStartError,
	storedOnly,
	weekShare,
	withEndDate,
	withoutStep,
	withSickLeaves,
	withStep,
	workdayNorm
} from './sjukskrivning.ts';
import { minutesLabel } from './dag.ts';
import { leaveEffects } from './sjukplats.ts';
import {
	absenceTypes,
	absentAllDay,
	absentBetween,
	absentFor,
	assignment,
	at,
	receiverReport,
	report,
	scopedReceiver,
	sickLeave,
	work
} from './testdata.ts';
import type { Assignment, Entry, Minutes, SickLeave, SickLeaveStep } from './types.ts';

const MONDAY = '2027-01-11';
const none = freeDaysByDate([]);
const terms = (scopePercent: number) => [{ from: '2026-01-01', scopePercent, workdayMinutes: 480 }];
const a = assignment({ employerId: 'g1', startDate: MONDAY });
const half1 = assignment({ employerId: 'g1', terms: terms(50) });
const half2 = assignment({ id: 'a2', employerId: 'g1', terms: terms(50) });
const internal = assignment({ id: 'intern', employerId: 'g1', terms: terms(0), internal: true });
const other = assignment({ id: 'b1', employerId: 'g2' });
const steps = (weekdays: SickLeaveStep['weekdays'], from = MONDAY, percent = 50) => [
	{ from, percent, weekdays }
];
/** Mon and Tue whole, Wed 4 h: 50 % of 40 h. */
const HALF: SickLeaveStep['weekdays'] = [null, null, 240, 0, 0];
const FOUR: SickLeaveStep['weekdays'] = [240, 240, 240, 240, 240];

const derive = (
	leave: SickLeave,
	entries: Entry[] = [],
	assignments: Assignment[] = [a],
	to = '2027-01-17',
	freeDays = none
) => withSickLeaves(entries, [leave], { assignments, freeDays }, to);

/** Actual sick time in the entries, over the assignments. */
const sickSum = (entries: Entry[], assignments = [a], freeDays = none): Minutes =>
	assignments.reduce(
		(sum, x) =>
			sum +
			[...timeByDay(x, entries.filter(isDerived), freeDays, new Map()).values()].reduce(
				(s, d) => s + d.actual,
				0
			),
		0
	);

const brief = (entries: Entry[]) =>
	entries
		.filter(isDerived)
		.map((e) => [
			e.time.kind === 'interval' ? '' : e.time.date.slice(8),
			e.assignmentId,
			e.time.kind === 'duration' ? e.time.minutes : e.time.kind
		]);

const flex = (entries: Entry[], now: number, x = a) =>
	assignmentFlex({
		assignment: x,
		entries,
		freeDays: none,
		countings: new Map(),
		firstReports: new Map(),
		now
	}).balance;

describe('withSickLeaves', () => {
	it('gives every workday up to the last one, and none on the weekend', () => {
		const days = derive(sickLeave(), [], [a], '2027-01-19');
		expect(brief(days).map(([d]) => d)).toEqual(['11', '12', '13', '14', '15', '18', '19']);
		expect(days[0]).toMatchObject({
			assignmentId: 'a1',
			subject: { kind: 'absence', absenceTypeId: 'sjukdom' },
			time: { kind: 'allDay', date: MONDAY },
			note: 'Sjukskrivning 100 %'
		});
		expect(sickLeaveIdOf(days[0]!)).toBe('s1');
		expect(sickLeaveIdOf(work(MONDAY, '08:00', '09:00'))).toBeNull();
		expect(storedOnly(days)).toEqual([]);
	});

	it('stops at the last day and starts at `from` of the span', () => {
		const leave = sickLeave({ to: '2027-01-13' });
		expect(brief(derive(leave)).map(([d]) => d)).toEqual(['11', '12', '13']);
		const days = withSickLeaves(
			[],
			[leave],
			{ assignments: [a], freeDays: none },
			'2027-01-31',
			'2027-01-13'
		);
		expect(brief(days).map(([d]) => d)).toEqual(['13']);
	});

	it('50 % with whole Mon and Tue and half Wed is 20 h of 40 h', () => {
		const leave = sickLeave({ steps: steps(HALF) });
		expect(brief(derive(leave))).toEqual([
			['11', 'a1', 'allDay'],
			['12', 'a1', 'allDay'],
			['13', 'a1', 240]
		]);
		expect(sickSum(derive(leave))).toBe(20 * 60);
		expect(weekShare(HALF, 480)).toEqual({ sick: 1200, norm: 2400, percent: 50 });
	});

	it('the same week with a day off on Monday is 12 h', () => {
		const freeDays = freeDaysByDate([{ date: MONDAY, free: true, name: 'Ledig' }]);
		const days = derive(sickLeave({ steps: steps(HALF) }), [], [a], '2027-01-17', freeDays);
		expect(sickSum(days, [a], freeDays)).toBe(12 * 60);
	});

	it('shares by the norm: two at 50 % get 2 h each of 4 h, the internal one none', () => {
		const days = derive(
			sickLeave({ to: MONDAY, steps: steps(FOUR) }),
			[],
			[half1, half2, internal, other]
		);
		expect(brief(days)).toEqual([
			['11', 'a1', 120],
			['11', 'a2', 120]
		]);
	});

	it('is at most the day’s norm', () => {
		const days = derive(sickLeave({ to: MONDAY, steps: steps(FOUR) }), [], [half1]);
		expect(brief(days)).toEqual([['11', 'a1', 'allDay']]);
		expect(sickSum(days, [half1])).toBe(240);
	});

	it('follows the steps', () => {
		const leave = withStep(sickLeave({ to: '2027-01-14' }), {
			from: '2027-01-13',
			percent: 50,
			weekdays: FOUR
		});
		expect(brief(derive(leave)).map(([, , t]) => t)).toEqual(['allDay', 'allDay', 240, 240]);
		expect(derive(leave).at(-1)!.note).toBe('Sjukskrivning 50 %');
	});

	it('leaves out excepted days, and days replaced by sick time of their own', () => {
		const own = absentFor('2027-01-12', 60, 'sjukdom');
		const leave = sickLeave({ to: '2027-01-14', exceptDates: ['2027-01-13'] });
		expect(brief(derive(leave, [own])).map(([d]) => d)).toEqual(['11', '14']);
		// Sick time at another employer replaces nothing.
		const elsewhere = { ...own, assignmentId: 'b1' };
		expect(brief(derive(leave, [elsewhere], [a, other])).map(([d]) => d)).toEqual([
			'11',
			'12',
			'14'
		]);
	});

	it.each([
		['a whole day', '2027-01-11', true],
		['part of a day', '2027-01-13', true],
		['a day without', '2027-01-14', false],
		['the weekend', '2027-01-16', false],
		['an excepted day', '2027-01-12', false],
		['before the leave', '2027-01-08', false]
	])('the schedule has sick time on %s: %s is %s', (_, date, has) => {
		const leave = sickLeave({ steps: steps(HALF), exceptDates: ['2027-01-12'] });
		expect(hasSickTime(leave, date)).toBe(has);
	});

	it('vacation added afterwards is not counted on top', () => {
		const vacation = absentAllDay('2027-01-12', 'semester');
		expect(brief(derive(sickLeave({ to: '2027-01-12' }), [vacation])).map(([d]) => d)).toEqual([
			'11'
		]);
	});

	it('work never lowers the sick time', () => {
		const leave = sickLeave({ to: MONDAY, steps: steps(FOUR) });
		expect(sickSum(derive(leave, [work(MONDAY, '08:00', '16:00')]))).toBe(240);
	});

	it('counts an overlapping leave once, though the app never saves one', () => {
		const both = withSickLeaves(
			[],
			[sickLeave({ to: MONDAY }), sickLeave({ id: 's2', to: MONDAY })],
			{ assignments: [a], freeDays: none },
			MONDAY
		);
		expect(both).toHaveLength(1);
	});

	it('follows an assignment that ends and one whose scope changes in the leave', () => {
		const changing = assignment({
			employerId: 'g1',
			endDate: '2027-01-13',
			terms: [...terms(100), { from: '2027-01-12', scopePercent: 50, workdayMinutes: 480 }]
		});
		const days = derive(sickLeave(), [], [changing]);
		expect(brief(days).map(([d]) => d)).toEqual(['11', '12', '13']);
		expect(sickSum(days, [changing])).toBe(480 + 240 + 240);
	});

	it('is on the one assignment when it has no employer', () => {
		const alone = assignment({ id: 'c1' });
		expect(scopeOf(alone)).toEqual({ employerId: null, assignmentId: 'c1' });
		expect(scopeOf(a)).toEqual({ employerId: 'g1', assignmentId: null });
		const leave = sickLeave({ ...scopeOf(alone), to: MONDAY });
		expect(brief(derive(leave, [], [a, alone]))).toEqual([['11', 'c1', 'allDay']]);
	});
});

describe('flex in a sick leave', () => {
	const leave = sickLeave({ steps: steps(FOUR) });
	const evening = at(MONDAY, '18:00');
	const nextDay = at('2027-01-12', '07:00');

	it.each([
		['4 h sick and 5 h work', '13:00', 60, { worked: 300, expected: 240, extra: 60 }],
		['4 h sick and 4 h work', '12:00', 0, null],
		['4 h sick and 3 h work', '11:00', -60, null]
	])('%s', (_, end, balance, warning) => {
		// Today is Tuesday, whose own 4 h is no plus: it counts its norm up to the actual time.
		const entries = derive(leave, [work(MONDAY, '08:00', end)]);
		expect(flex(entries, nextDay)).toBe(balance);
		expect(overSchedule(entries, [leave], { assignments: [a], freeDays: none }, MONDAY)).toEqual(
			warning
		);
	});

	it('the days ahead in the week are no plus yet', () => {
		expect(flex(derive(sickLeave()), evening)).toBe(0);
		expect(flex([absentAllDay('2027-01-14', 'semester')], evening)).toBe(0);
	});

	it('warns of any work on a whole sick day, and never outside a leave or its hours', () => {
		const context = { assignments: [a], freeDays: none };
		const entries = derive(sickLeave(), [work(MONDAY, '08:00', '09:00')]);
		expect(overSchedule(entries, [sickLeave()], context, MONDAY)).toEqual({
			worked: 60,
			expected: 0,
			extra: 60
		});
		expect(overSchedule(entries, [], context, MONDAY)).toBeNull();
		const free = sickLeave({ steps: steps([0, 0, 0, 0, 0]) });
		const long = [work(MONDAY, '08:00', '18:00')];
		expect(overSchedule(derive(free, long), [free], context, MONDAY)).toBeNull();
	});

	it('counts other absence off the schedule too (issue 200)', () => {
		const context = { assignments: [a], freeDays: none };
		const quarter = sickLeave({ steps: steps([120, 0, 0, 0, 0], MONDAY, 25) });
		const over = (day: Entry[]) => overSchedule(derive(quarter, day), [quarter], context, MONDAY);
		expect(over([absentFor(MONDAY, 360, 'semester'), work(MONDAY, '08:00', '09:00')])).toEqual({
			worked: 60,
			expected: 0,
			extra: 60
		});
		// Komptid too: the day's flex is −1 h where −2 h was planned.
		expect(over([absentFor(MONDAY, 120, 'komptid'), work(MONDAY, '08:00', '13:00')])).toEqual({
			worked: 300,
			expected: 240,
			extra: 60
		});
	});

	it('warns for each employer’s leave on the day, and adds them up', () => {
		const leaves = [sickLeave(), sickLeave({ id: 's2', employerId: 'g2' })];
		const context = { assignments: [a, other], freeDays: none };
		const over = (work: Entry[]) =>
			overSchedule(withSickLeaves(work, leaves, context, MONDAY), leaves, context, MONDAY);
		const second = { ...work(MONDAY, '10:00', '12:00'), assignmentId: 'b1' };
		expect(over([second])).toEqual({ worked: 120, expected: 0, extra: 120 });
		expect(over([work(MONDAY, '08:00', '09:00'), second])?.extra).toBe(180);
	});
});

describe('the schedule', () => {
	it.each([
		[100, 480, [null, null, null, null, null]],
		[50, 480, [240, 240, 240, 240, 240]],
		[25, 390, [105, 105, 105, 105, 105]]
	])('%i %% of %i min', (percent, norm, weekdays) => {
		expect(evenSchedule(percent, norm)).toEqual(weekdays);
	});

	it.each([
		[[null, null, null, null, null], 'Alla dagar hela'],
		[[240, 240, 240, 240, 240], 'Alla dagar 4 h'],
		[HALF, 'Mån, tis hel · ons 4 h'],
		[[0, 0, 0, 0, 0], 'Ingen sjuktid']
	])('%j reads %s', (weekdays, text) => {
		expect(scheduleLabel(weekdays, minutesLabel)).toBe(text);
	});

	it('the workday’s norm is over the assignments running that day', () => {
		const ended = assignment({ id: 'a3', employerId: 'g1', endDate: '2026-12-31' });
		expect(workdayNorm(sickLeave(), [half1, half2, internal, ended, other], MONDAY)).toBe(480);
	});
});

describe('changing a leave', () => {
	const two = withStep(sickLeave(), { from: '2027-01-25', percent: 50, weekdays: HALF });

	it('a new grade from a day keeps the days before; the same day replaces', () => {
		expect(two.steps.map((s) => [s.from, s.percent])).toEqual([
			[MONDAY, 100],
			['2027-01-25', 50]
		]);
		const again = withStep(two, { from: '2027-01-25', percent: 25, weekdays: FOUR });
		expect(again.steps.map((s) => s.percent)).toEqual([100, 25]);
		expect(withoutStep(two, '2027-01-25').steps).toHaveLength(1);
		expect(withoutStep(two, MONDAY).steps).toHaveLength(2);
	});

	it('an earlier end drops the steps after it', () => {
		expect(withEndDate(two, '2027-01-24').steps).toHaveLength(1);
		expect(withEndDate(two, '2027-01-25').steps).toHaveLength(2);
		expect(withEndDate(two, null)).toEqual(two);
	});

	it.each([
		['an open one before', { from: '2027-01-01' }, true],
		['one that ended the day before', { from: '2027-01-01', to: '2027-01-10' }, false],
		['one that ends on the first day', { from: '2027-01-01', to: MONDAY }, true],
		['one after', { from: '2027-02-01' }, false],
		['another employer’s', { employerId: 'g2' }, false]
	])('overlaps %s: %s', (_, o, overlaps) => {
		const leave = sickLeave({ to: '2027-01-20' });
		const found = overlappingLeave(leave, [leave, sickLeave({ id: 's2', ...o })]);
		expect(found !== undefined).toBe(overlaps);
	});
});

describe('the forms’ checks', () => {
	const leave = sickLeave({
		to: '2027-02-28',
		steps: [
			{ from: MONDAY, percent: 100, weekdays: [null, null, null, null, null] },
			{ from: '2027-01-25', percent: 50, weekdays: HALF }
		]
	});

	it('moves the leave with its first step, and only the step with another', () => {
		const first = { ...leave.steps[0]!, from: '2027-01-12' };
		expect(changeStep(leave, 0, first)).toMatchObject({
			from: '2027-01-12',
			steps: [{ from: '2027-01-12' }, { from: '2027-01-25' }]
		});
		expect(changeStep(leave, 1, { ...leave.steps[1]!, from: '2027-02-01' })).toMatchObject({
			from: MONDAY,
			steps: [{ from: MONDAY }, { from: '2027-02-01' }]
		});
	});

	it.each([
		['to another employer', a, 'g2', {}, true],
		['none', a, 'g1', {}, false],
		['into another employer’s leave', a, 'g2', { employerId: 'g2' }, true],
		['when the leave ended before the assignment', a, 'g2', { to: '2027-01-10' }, false],
		['when it ended before the leave', { ...a, endDate: '2027-01-10' }, 'g2', {}, false],
		['from none', other, 'g3', {}, false]
	])('a leave holds the employer, change %s: %s', (_, x, employerId, o, held) => {
		expect(leaveHoldsEmployer(x, employerId, [sickLeave(o)])).toBe(held);
	});

	it.each([
		[null, '', 'Ange från vilken dag'],
		[null, MONDAY, 'Välj en dag efter att sjukskrivningen började'],
		[null, '2027-01-25', 'Ett steg börjar redan den dagen'],
		[null, '2027-03-01', 'Sjukskrivningen slutar före den dagen'],
		[null, '2027-02-08', null],
		[0, '2027-01-04', null],
		[0, '2027-01-25', 'Välj en dag före nästa steg'],
		[1, MONDAY, 'Välj en dag efter att förra steget började'],
		[1, '2027-02-01', null]
	])('step %s from "%s": %s', (index, from, message) => {
		expect(stepStartError(leave, index, from)).toBe(message);
	});

	it('says which of the leave’s days is wrong', () => {
		const others = [sickLeave({ id: 's2', from: '2027-03-01', to: '2027-03-05' })];
		const span = (from: string, to: string | null) =>
			spanProblem({ ...leave, id: undefined, from, to }, others)?.field ?? null;
		expect(span('2027-02-01', '2027-02-28')).toBeNull();
		expect(span('2027-02-01', '2027-01-31')).toBe('to');
		expect(span('2027-02-01', null)).toBe('to');
		expect(span('2027-03-05', null)).toBe('from');
		expect(span('', null)).toBeNull();
	});
});

describe('the days a new leave asks about', () => {
	const context = { assignments: [a], freeDays: none };
	const conflicts = (leave: SickLeave, entries: Entry[]) =>
		leaveEffects(null, leave, entries, absenceTypes, context).conflicts.map((c) => [
			c.date,
			c.sick,
			c.entries.length
		]);

	it('finds vacation on days with sick time, with what they become', () => {
		const entries = [
			absentAllDay('2027-01-13', 'semester'),
			absentAllDay('2027-01-12', 'semester'),
			absentBetween('2027-01-12', '08:00', '09:00', 'komptid'),
			absentAllDay('2027-01-14', 'semester'), // no sick time on Thursday
			absentAllDay('2027-01-08', 'semester'), // before the leave
			absentAllDay('2027-01-11', 'utbildning'), // worked time
			work('2027-01-13', '08:00', '09:00')
		];
		expect(conflicts(sickLeave({ steps: steps(HALF) }), entries)).toEqual([
			['2027-01-12', 480, 2],
			['2027-01-13', 240, 1]
		]);
	});

	it('does not ask again about a day that is excepted, or a sick day of its own', () => {
		const vacation = absentAllDay('2027-01-12', 'semester');
		expect(conflicts(sickLeave({ exceptDates: ['2027-01-12'] }), [vacation])).toEqual([]);
		expect(conflicts(sickLeave(), [vacation, absentFor('2027-01-12', 60, 'sjukdom')])).toEqual([]);
	});
});

describe('leaveChangeIsLocked', () => {
	const context = { assignments: [a], freeDays: none };
	const to = '2027-01-31';
	const sentWeek = [report('2027-W02', 'sent', [480, 480, 480, 480, 480, 0, 0])];
	const periods = {
		weeks: [],
		periods: {
			assignments: [a],
			receivers: [scopedReceiver()],
			reports: [receiverReport(MONDAY, '2027-01-17', 'sent')]
		}
	};

	it.each([
		['a sent week', sentWeek],
		['a sent period', periods]
	])('with %s, only a change of its days needs a reason', (_, locks) => {
		const leave = sickLeave();
		const locked = (before: SickLeave | null, after: SickLeave | null, removed: Entry[] = []) =>
			leaveChangeIsLocked(
				before,
				after,
				removed,
				removed.map((e) => [e, null]),
				context,
				locks,
				to
			);
		expect(locked(null, leave)).toBe(true);
		expect(locked(leave, null)).toBe(true);
		expect(locked(null, sickLeave({ from: '2027-01-18' }))).toBe(false);
		const step = { percent: 50, weekdays: FOUR };
		expect(locked(leave, withStep(leave, { from: '2027-01-18', ...step }))).toBe(false);
		expect(locked(leave, withStep(leave, { from: '2027-01-15', ...step }))).toBe(true);
		expect(locked(leave, withEndDate(leave, '2027-01-17'))).toBe(false);
		expect(locked(leave, withEndDate(leave, '2027-01-14'))).toBe(true);
		// A vacation that is shortened on a sent day needs one too.
		const vacation = absentAllDay(MONDAY, 'semester');
		const shorter = absentFor(MONDAY, 360, 'semester');
		expect(
			leaveChangeIsLocked(
				null,
				sickLeave({ from: '2027-01-18' }),
				[vacation],
				[[vacation, { ...shorter, id: vacation.id }]],
				context,
				locks,
				to
			)
		).toBe(true);
	});
});

describe('day 8 and day 14', () => {
	const last = (leave: SickLeave, others: SickLeave[] = [], entries: Entry[] = []) =>
		lastSickPayDate(leave, [leave, ...others], entries, [a, other]);

	it('sick from 11 January 2027: day 8 is the 18th and day 14 the 24th', () => {
		expect(certificateDate(sickLeave())).toBe('2027-01-18');
		expect(leaveDay(sickLeave(), '2027-01-18')).toBe(8);
		expect(last(sickLeave())).toBe('2027-01-24');
	});

	it('sick 10 days, well 2, sick again: 4 days are left, and day 8 starts over', () => {
		const first = sickLeave({ id: 's0', from: '2027-01-01', to: '2027-01-10' });
		const again = sickLeave({ from: '2027-01-13' });
		expect(last(again, [first])).toBe('2027-01-16');
		expect(certificateDate(again)).toBe('2027-01-20');
	});

	it.each([
		['the 24th, five days after the 19th', '2027-01-24', '2027-01-27'],
		['the 25th, six days after', '2027-01-25', '2027-02-07']
	])('ill again on %s', (_, from, expected) => {
		// Ten days, up to the 19th, and one at another employer that does not count.
		const first = sickLeave({ id: 's0', from: '2027-01-10', to: '2027-01-19' });
		const elsewhere = sickLeave({ id: 's9', employerId: 'g2', from: '2027-01-20', to: null });
		expect(last(sickLeave({ from }), [first, elsewhere])).toBe(expected);
	});

	it('counts single sick days before, and says when the days were already used', () => {
		expect(last(sickLeave(), [], [absentAllDay('2027-01-08', 'sjukdom')])).toBe('2027-01-23');
		expect(last(sickLeave(), [], [absentAllDay('2027-01-08', 'semester')])).toBe('2027-01-24');
		const long = sickLeave({ id: 's0', from: '2026-12-01', to: '2027-01-08' });
		expect(last(sickLeave(), [long])).toBe('2026-12-14');
	});
});

it('puts all sick time on the active assignment once the archived one has its end (issue 217)', () => {
	const active = assignment({ id: 'a1', employerId: 'g1' });
	const archived = assignment({ id: 'a2', employerId: 'g1', archived: true });
	const half = sickLeave({
		to: MONDAY,
		steps: [{ from: MONDAY, percent: 50, weekdays: [240, 240, 240, 240, 240] }]
	});
	const minutes = (gone: Assignment) =>
		withSickLeaves([], [half], { assignments: [active, gone], freeDays: none }, MONDAY).map((e) => [
			e.assignmentId,
			e.time.kind === 'duration' && e.time.minutes
		]);
	expect(minutes(archived)).toEqual([
		['a1', 120],
		['a2', 120]
	]);
	expect(minutes({ ...archived, endDate: '2027-01-08' })).toEqual([['a1', 240]]);
});

it('gives an assignment the sick days only it carries, for its last day (issue 217)', () => {
	const own = assignment({ id: 'a1', employerId: 'g1' });
	const next = assignment({
		id: 'a2',
		employerId: 'g1',
		startDate: '2027-01-13',
		terms: [{ from: '2027-01-13', scopePercent: 100, workdayMinutes: 480 }]
	});
	const days = (assignments: Assignment[], to = '2027-01-15') => {
		const { own: alone, sharedTo } = sickDaysOf(
			own,
			[sickLeave()],
			{ assignments, freeDays: none },
			to
		);
		return [brief(alone).map(([d]) => d), sharedTo];
	};
	const week = ['11', '12', '13', '14', '15'];
	expect(days([own])).toEqual([week, null]);
	expect(days([own], '2027-01-12')).toEqual([['11', '12'], null]);
	expect(days([own, next])).toEqual([['11', '12'], '2027-01-15']);
	expect(days([own, { ...next, archived: true }])).toEqual([week, null]);
	expect(days([own, { ...next, employerId: 'g2' }])).toEqual([week, null]);
});
