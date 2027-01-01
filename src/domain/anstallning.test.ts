import { describe, expect, it } from 'vitest';
import { employmentFlex, type CountedAssignment } from './anstallning.ts';
import { absenceCountings, assignmentFlex, timeByDay } from './flex.ts';
import { freeDaysByDate } from './helgdagar.ts';
import { draftReport, sentReport, suggestPeriod } from './periodforslag.ts';
import {
	absenceTypes,
	absentFor,
	assignment,
	at,
	employer,
	hm,
	report,
	scopedReceiver,
	workFor
} from './testdata.ts';
import type {
	Assignment,
	Employer,
	Entry,
	IsoDate,
	LegacyReport,
	Report,
	ReportOverride,
	SuggestionMode,
	UtcMillis
} from './types.ts';
import { linesMinutes } from './vecka.ts';

// Made-up weeks: week 47 of 2026 is 16–22 November without holidays. The employment starts on
// Monday 16 November with no opening balance.
const free = freeDaysByDate([]);
const countings = absenceCountings(absenceTypes);
const MONDAY_AFTER = at('2026-11-23', '07:00');
const DAYS = ['16', '17', '18', '19', '20'].map((d) => `2026-11-${d}`);

const employment = (overrides: Partial<Employer> = {}): Employer =>
	employer({
		terms: [{ from: '2026-11-16', scopePercent: 100, workdayMinutes: 480 }],
		...overrides
	});
const assignmentA = assignment({
	id: 'a1',
	startDate: '2026-11-16',
	terms: [{ from: '2026-11-16', scopePercent: 50, workdayMinutes: 480 }],
	employerId: 'g1'
});
const internal = assignment({
	id: 'a2',
	startDate: '2026-11-16',
	terms: [{ from: '2026-11-16', scopePercent: 0, workdayMinutes: 480 }],
	employerId: 'g1'
});

const counted = (
	a: Assignment,
	entries: readonly Entry[],
	now: UtcMillis,
	firstReport?: LegacyReport,
	periodReports: readonly Report[] = []
): CountedAssignment => {
	const own = entries.map((e) => ({ ...e, assignmentId: a.id }));
	const { byWeek } = assignmentFlex({
		assignment: a,
		entries: own,
		freeDays: free,
		countings,
		firstReports: new Map(firstReport ? [[firstReport.week, firstReport]] : []),
		periodReports,
		now
	});
	return { assignment: a, days: timeByDay(a, own, free, countings), byWeek };
};

describe('employmentFlex (ADR 0021)', () => {
	it('counts the worked example: +1 h against the employment', () => {
		// Assignment A at 50 %: 22 h worked, 20 h reported and sent → +2 h.
		const a = counted(
			assignmentA,
			DAYS.map((d, i) => workFor(d, i === 0 ? '6:00' : '4:00')),
			MONDAY_AFTER,
			report('2026-W47', 'sent', [240, 240, 240, 240, 240, 0, 0])
		);
		// An internal assignment at 0 %: 19 h worked → +19 h.
		const b = counted(
			internal,
			DAYS.map((d, i) => workFor(d, i === 4 ? '3:00' : '4:00')),
			MONDAY_AFTER
		);
		expect(a.byWeek.get('2026-W47')).toBe(hm('2:00'));
		expect(b.byWeek.get('2026-W47')).toBe(hm('19:00'));
		// Uncovered norm: 40 h for the employment − 20 h for A − 0 h = 20 h. 2 + 19 − 20 = +1 h,
		// which is 41 h worked against 20 h reported and 20 h uncovered.
		const flex = employmentFlex({
			employer: employment(),
			assignments: [a, b],
			freeDays: free,
			now: MONDAY_AFTER
		});
		expect(flex?.byWeek.get('2026-W47')).toBe(hm('1:00'));
		expect(flex?.balance).toBe(hm('1:00'));
	});

	it('equals the assignment when both are full time, but with its own opening balance', () => {
		const full = assignment({ startDate: '2026-11-16', employerId: 'g1', openingFlex: hm('4:00') });
		const a = counted(
			{ ...full, terms: [{ from: '2026-11-16', scopePercent: 100, workdayMinutes: 480 }] },
			DAYS.map((d) => workFor(d, '8:30')),
			MONDAY_AFTER
		);
		const flex = employmentFlex({
			employer: employment({ openingFlex: hm('-1:00') }),
			assignments: [a],
			freeDays: free,
			now: MONDAY_AFTER
		});
		expect(a.byWeek.get('2026-W47')).toBe(hm('2:30'));
		expect(flex?.balance).toBe(hm('1:30'));
	});

	it('takes the whole norm on the bench, where no assignment asks for any', () => {
		const flex = employmentFlex({
			employer: employment(),
			assignments: [counted(internal, [], MONDAY_AFTER)],
			freeDays: free,
			now: MONDAY_AFTER
		});
		expect(flex?.balance).toBe(hm('-40:00'));
	});

	it('gives plus when the assignments ask for more than the employment', () => {
		// Employment at 50 %, an assignment at 100 % worked to its norm: 20 h more than the employment.
		const a = counted(
			{ ...assignmentA, terms: [{ from: '2026-11-16', scopePercent: 100, workdayMinutes: 480 }] },
			DAYS.map((d) => workFor(d, '8:00')),
			MONDAY_AFTER
		);
		const flex = employmentFlex({
			employer: employment({
				terms: [{ from: '2026-11-16', scopePercent: 50, workdayMinutes: 480 }]
			}),
			assignments: [a],
			freeDays: free,
			now: MONDAY_AFTER
		});
		expect(flex?.balance).toBe(hm('20:00'));
	});

	it('counts a change of scope mid-week from its day, and stops at the end', () => {
		const flex = employmentFlex({
			employer: employment({
				terms: [
					{ from: '2026-11-16', scopePercent: 100, workdayMinutes: 480 },
					{ from: '2026-11-19', scopePercent: 0, workdayMinutes: 480 }
				],
				endDate: '2026-11-20'
			}),
			assignments: [],
			freeDays: free,
			now: at('2026-12-07', '12:00')
		});
		// Monday to Wednesday at 8 h, Thursday and Friday a break; no weeks after the end.
		expect([...flex!.byWeek]).toEqual([['2026-W47', hm('-24:00')]]);
	});

	it('counts today only up to the time worked, as an open week does', () => {
		// Monday 16 November at 12:00 with 3 h worked in the internal assignment.
		const now = at('2026-11-16', '12:00');
		const flex = employmentFlex({
			employer: employment(),
			assignments: [counted(internal, [workFor('2026-11-16', '3:00')], now)],
			freeDays: free,
			now
		});
		expect(flex?.balance).toBe(0);
	});

	it('leaves out holidays, and is null for an employer without periods', () => {
		const flex = employmentFlex({
			employer: employment({
				terms: [{ from: '2026-12-21', scopePercent: 100, workdayMinutes: 480 }]
			}),
			assignments: [],
			freeDays: free,
			now: at('2026-12-28', '07:00')
		});
		// Week 52: 21–23 December are workdays; julafton, juldagen and annandagen are not.
		expect(flex?.balance).toBe(hm('-24:00'));
		expect(
			employmentFlex({ employer: employer(), assignments: [], freeDays: free, now: MONDAY_AFTER })
		).toBeNull();
	});

	it('has only the opening balance before the employment starts', () => {
		expect(
			employmentFlex({
				employer: employment({
					terms: [{ from: '2027-01-04', scopePercent: 100, workdayMinutes: 480 }],
					openingFlex: hm('3:00')
				}),
				assignments: [],
				freeDays: free,
				now: MONDAY_AFTER
			})
		).toEqual({ balance: hm('3:00'), byWeek: new Map() });
	});
});

// The employer's report with internal time, through the whole chain: suggested, sent and counted
// (issue 216). The balance is the one before the report is sent and the one after.
describe('a period sent to the employer with internal time (issue 216)', () => {
	type Times = readonly (string | null)[];
	interface Case {
		/** Hours per weekday in the customer assignment and in the internal one; null for none. */
		customer?: Times;
		internal?: Times;
		extra?: readonly Entry[];
		mode?: SuggestionMode;
		employer?: Employer;
		assignment?: Assignment;
		from?: IsoDate;
		to?: IsoDate;
		now?: UtcMillis;
		status?: Report['status'];
		overrides?: readonly ReportOverride[];
	}
	const week = (time: string | null): Times => DAYS.map(() => time);

	const sendPeriod = (input: Case) => {
		const g1 = input.employer ?? employment();
		const a = input.assignment ?? assignmentA;
		const now = input.now ?? MONDAY_AFTER;
		const [from, to] = [input.from ?? '2026-11-16', input.to ?? '2026-11-22'];
		const entriesOf = (times: Times | undefined, codeId: string) =>
			(times ?? []).flatMap((time, i) =>
				time === null ? [] : [workFor(`2026-11-${16 + i}`, time, codeId)]
			);
		const own = [
			// On the bench there is no customer assignment.
			...(input.customer ? [{ assignment: a, entries: entriesOf(input.customer, 'c1') }] : []),
			{
				assignment: internal,
				entries: [...entriesOf(input.internal, 'i1'), ...(input.extra ?? [])]
			}
		];
		const balance = (reports: readonly Report[]) =>
			employmentFlex({
				employer: g1,
				assignments: own.map((o) => counted(o.assignment, o.entries, now, undefined, reports)),
				periodReports: reports,
				freeDays: free,
				now
			})!;
		const open = balance([]);
		const receiver = scopedReceiver();
		const mode = input.mode ?? 'actualQuarter';
		const suggestion = suggestPeriod({
			receiver,
			from,
			to,
			assignments: own.map((o) => o.assignment),
			employers: [g1],
			days: new Map(own.map((o) => [o.assignment.id, counted(o.assignment, o.entries, now).days])),
			freeDays: free,
			mode
		});
		const sent = sentReport(
			draftReport(receiver, from, to, mode, input.overrides ?? []),
			receiver,
			suggestion,
			now
		);
		const after = balance([{ ...sent, status: input.status ?? 'sent' }]);
		return {
			reported: linesMinutes(sent.lines),
			open: open.balance,
			sent: after.balance,
			byWeek: after.byWeek
		};
	};

	it.each<[string, Case, string]>([
		['half internal, actual time', { customer: week('4:00'), internal: week('4:00') }, '40:00'],
		[
			'half internal, filled',
			{ customer: week('4:00'), internal: week('4:00'), mode: 'fillNorm' },
			'40:00'
		],
		['only internal, actual time', { internal: week('8:00') }, '40:00'],
		['only internal, filled', { internal: week('8:00'), mode: 'fillNorm' }, '40:00']
	])('%s: everything is reported and the balance stays at 0', (_, input, reported) => {
		expect(sendPeriod(input)).toMatchObject({ reported: hm(reported), open: 0, sent: 0 });
	});

	it('does not change the balance when days are uneven but all time is reported', () => {
		// Ten hours on Monday and six on Tuesday fill two days, in the report as in the open week.
		const uneven = ['10:00', '6:00', '8:00', '8:00', '8:00'];
		expect(sendPeriod({ internal: uneven })).toMatchObject({ open: 0, sent: 0 });
		// Two hours short stay short, and a Saturday can make up for a Friday.
		expect(sendPeriod({ internal: [...uneven.slice(0, 4), '6:00'] })).toMatchObject({
			open: hm('-2:00'),
			sent: hm('-2:00')
		});
		expect(sendPeriod({ internal: [...uneven.slice(0, 4), null, '8:00'] })).toMatchObject({
			open: 0,
			sent: 0
		});
	});

	it('gives the worked example of ADR 0021 in a sent period too', () => {
		const customer = ['6:00', '4:00', '4:00', '4:00', '4:00'];
		const time = ['4:00', '4:00', '4:00', '4:00', '3:00'];
		const filled = { rowId: 'R-arbete', date: '2026-11-16', minutes: 240 };
		const noInternal = DAYS.map((date) => ({ rowId: 'R-internt', date, minutes: 0 }));
		// The customer's 22 h are reported as 20 h. Internal time reported or not: +1 h.
		expect(
			sendPeriod({ customer, internal: time, overrides: [filled, ...noInternal] })
		).toMatchObject({
			reported: hm('20:00'),
			sent: hm('1:00')
		});
		expect(sendPeriod({ customer, internal: time, overrides: [filled] })).toMatchObject({
			reported: hm('39:00'),
			sent: hm('1:00')
		});
	});

	it('leaves overtime that is reported out, and keeps what is not reported as plus', () => {
		const internalTime = ['10:00', '8:00', '8:00', '8:00', '8:00'];
		expect(sendPeriod({ internal: internalTime })).toMatchObject({
			reported: hm('42:00'),
			sent: 0
		});
		expect(sendPeriod({ internal: internalTime, mode: 'fillNorm' })).toMatchObject({
			reported: hm('40:00'),
			sent: hm('2:00')
		});
	});

	it('leaves the plus of an assignment that asks for more than the employment', () => {
		const result = sendPeriod({
			customer: week('8:00'),
			assignment: {
				...assignmentA,
				terms: [{ from: '2026-11-16', scopePercent: 100, workdayMinutes: 480 }]
			},
			employer: employment({
				terms: [{ from: '2026-11-16', scopePercent: 50, workdayMinutes: 480 }]
			})
		});
		expect(result).toMatchObject({ open: hm('20:00'), sent: hm('20:00') });
	});

	it('fills a customer day to the assignment’s norm, not the employment’s', () => {
		const input: Case = { customer: week('4:00'), mode: 'fillNorm' };
		expect(sendPeriod(input)).toMatchObject({ reported: hm('20:00'), sent: hm('-20:00') });
	});

	it('keeps absence beside internal time, komptid too', () => {
		const sick = DAYS.map((d) => absentFor(d, 240, 'semester'));
		expect(sendPeriod({ internal: week('4:00'), extra: sick, mode: 'fillNorm' })).toMatchObject({
			reported: hm('40:00'),
			sent: 0
		});
		// Komptid is reported but takes from the flex.
		const komptid = [absentFor('2026-11-16', 240, 'komptid')];
		const internalTime = ['4:00', '8:00', '8:00', '8:00', '8:00'];
		expect(sendPeriod({ internal: internalTime, extra: komptid, mode: 'fillNorm' })).toMatchObject({
			reported: hm('40:00'),
			open: hm('-4:00'),
			sent: hm('-4:00')
		});
	});

	it('counts an unlocked report as sent', () => {
		expect(sendPeriod({ internal: week('8:00'), status: 'unlocked' }).sent).toBe(0);
	});

	it('follows a change of scope and the employment’s last day within the period', () => {
		// 8 h to Wednesday, 4 h on Thursday, and the employment ends that day.
		const input: Case = {
			internal: ['8:00', '8:00', '8:00', '4:00'],
			employer: employment({
				terms: [
					{ from: '2026-11-16', scopePercent: 100, workdayMinutes: 480 },
					{ from: '2026-11-19', scopePercent: 50, workdayMinutes: 480 }
				],
				endDate: '2026-11-19'
			})
		};
		for (const mode of ['actualQuarter', 'fillNorm'] as const) {
			expect(sendPeriod({ ...input, mode })).toMatchObject({
				reported: hm('28:00'),
				open: 0,
				sent: 0
			});
		}
	});

	it('starts with the employment when the period begins before it', () => {
		const input: Case = {
			internal: [null, null, '8:00', '8:00', '8:00'],
			employer: employment({
				terms: [{ from: '2026-11-18', scopePercent: 100, workdayMinutes: 480 }]
			})
		};
		expect(sendPeriod(input)).toMatchObject({ open: 0, sent: 0 });
	});

	it('takes a period of two weeks as a whole, and only the days that have come', () => {
		const input: Case = { internal: week('8:00'), to: '2026-11-29' };
		// Seen on Monday in the second week, before any work that day.
		const early = sendPeriod(input);
		expect(early).toMatchObject({ open: 0, sent: 0 });
		// Seen after the second week, which had no time: its norm is still missing.
		const late = sendPeriod({ ...input, now: at('2026-11-30', '07:00') });
		expect(late).toMatchObject({ open: hm('-40:00'), sent: hm('-40:00') });
		expect(late.byWeek.get('2026-W47')).toBe(0);
	});
});
