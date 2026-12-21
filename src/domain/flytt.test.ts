import { describe, expect, it } from 'vitest';
import { leftBehind, movedReceivers, unlockedWeeks, unreported } from './flytt.ts';
import { assignment, code, customer, employer, receiver, report } from './testdata.ts';
import type { LegacyReport } from './types.ts';

// Made-up account: one employer with two assignments, the second for a customer that gets a
// report of its own, and a third receiver of the first assignment's time.
const a1 = assignment({
	id: 'a1',
	name: 'Uppdrag A',
	employerId: 'g1',
	customerId: 'k1',
	order: 0
});
const a2 = assignment({
	id: 'a2',
	name: 'Uppdrag B',
	employerId: 'g1',
	customerId: 'k2',
	order: 1
});
const ids = () => {
	let next = 0;
	return () => `ny${++next}`;
};
const employerParty = { kind: 'employer', id: 'g1' } as const;

const input = {
	employers: [employer()],
	customers: [customer(), customer({ id: 'k2', name: 'Kund B', order: 1 })],
	assignments: [a2, a1],
	legacy: [
		receiver({
			id: 'r1',
			assignmentId: 'a2',
			party: employerParty,
			codes: [{ id: 'R-b', name: 'Kund B' }],
			mapping: { c3: 'R-b', semester: 'R-b' }
		}),
		receiver({
			id: 'r1',
			assignmentId: 'a1',
			party: employerParty,
			codes: [
				{ id: 'R-a', name: 'Kund A' },
				{ id: 'R-ledigt', name: 'Frånvaro' }
			],
			mapping: { c1: 'R-a', semester: 'R-ledigt', borta: 'R-finns-inte' }
		}),
		receiver({
			id: 'r2',
			assignmentId: 'a1',
			position: 2,
			suggestionMode: 'actualQuarter',
			party: { kind: 'customer', id: 'k1' },
			codes: [{ id: 'R-k', name: 'Timmar' }],
			mapping: { c1: 'R-k', c2: 'R-k' }
		}),
		receiver({ id: 'r3', assignmentId: 'a1', position: 3, name: 'Mellanhand' }),
		receiver({
			id: 'r4',
			assignmentId: 'a2',
			party: { kind: 'customer', id: 'k2' },
			archived: true
		})
	],
	codes: {
		a1: [code('c1'), code('c2', { name: 'Möten', order: 1 })],
		a2: [code('c3', { assignmentId: 'a2' }), code('c4', { assignmentId: 'a2', archived: true })]
	},
	weeks: [] as LegacyReport[]
};
// Wednesday in week 51 of 2026, which begins on 14 December.
const TODAY = '2026-12-16';

describe('movedReceivers', () => {
	const moved = movedReceivers(input, TODAY, ids());

	it('joins the employer’s receivers of two assignments into one, rows in the assignments’ order', () => {
		expect(moved[0]).toEqual({
			id: 'g1',
			name: 'Exempelkonsult AB',
			scope: employerParty,
			suggestionMode: 'fillNorm',
			rows: [
				{ id: 'R-a', name: 'Kund A' },
				{ id: 'R-ledigt', name: 'Frånvaro' },
				{ id: 'R-b', name: 'Kund B' },
				// c2 had no row at the employer and gets one of its own.
				{ id: 'ny2', name: 'Uppdrag A – Möten' }
			],
			// The first assignment's row for semester wins, and what pointed at no row is dropped.
			mapping: { c1: 'R-a', semester: 'R-ledigt', c3: 'R-b', c2: 'ny2' },
			breakAtMonthEnd: true,
			firstFrom: '2026-12-14',
			archived: false,
			order: 0
		});
	});

	it('gives the customer that had a receiver one, and leaves the others', () => {
		expect(moved.slice(1)).toEqual([
			{
				id: 'k1',
				name: 'Kund A',
				scope: { kind: 'customer', id: 'k1' },
				suggestionMode: 'actualQuarter',
				rows: [{ id: 'R-k', name: 'Timmar' }],
				mapping: { c1: 'R-k', c2: 'R-k' },
				breakAtMonthEnd: false,
				firstFrom: '2026-12-14',
				archived: false,
				order: 1
			}
		]);
	});

	it('gives an employer without old receivers a row per time code', () => {
		const [only] = movedReceivers({ ...input, legacy: [] }, TODAY, ids());
		expect(only!.rows.map((r) => r.name)).toEqual([
			'Uppdrag A – Kod c1',
			'Uppdrag A – Möten',
			'Uppdrag B – Kod c3'
		]);
	});

	it('leaves an archived employer without a receiver', () => {
		expect(
			movedReceivers({ ...input, employers: [employer({ archived: true })] }, TODAY, ids())
		).toEqual([expect.objectContaining({ scope: { kind: 'customer', id: 'k1' }, order: 0 })]);
	});
});

describe('where the first period begins', () => {
	const first = (weeks: LegacyReport[]) =>
		movedReceivers({ ...input, weeks }, TODAY, ids()).map((r) => r.firstFrom);

	it('is the Monday of the week of the move, also after older sent weeks', () => {
		expect(first([report('2026-W50', 'sent', [480])])).toEqual(['2026-12-14', '2026-12-14']);
	});

	it('is the Monday after, for the party whose week of the move is sent already', () => {
		// r1 of a1 is the employer's old receiver; the customer's (r2) has sent nothing.
		expect(first([report('2026-W51', 'sent', [480])])).toEqual(['2026-12-21', '2026-12-14']);
		expect(first([report('2026-W51', 'draft', [480])])).toEqual(['2026-12-14', '2026-12-14']);
	});
});

describe('what the move leaves', () => {
	it('names the receivers that are not moved and the weeks that are unlocked', () => {
		const moved = movedReceivers(input, TODAY, ids());
		expect(leftBehind(input.legacy, moved).map((r) => r.name)).toEqual(['Mellanhand']);
		const weeks = [report('2026-W47', 'sent', [480]), report('2026-W48', 'unlocked', [480])];
		expect(unlockedWeeks(weeks).map((r) => r.week)).toEqual(['2026-W48']);
	});

	it('names the receivers of an archived employer and the assignments no receiver gets', () => {
		const archived = { ...input, employers: [employer({ archived: true })] };
		const moved = movedReceivers(archived, TODAY, ids());
		expect(leftBehind(archived.legacy, moved).map((r) => `${r.assignmentId} ${r.name}`)).toEqual([
			'a2 Mottagare ett',
			'a1 Mottagare ett',
			'a1 Mellanhand'
		]);
		expect(unreported(archived.assignments, moved).map((a) => a.name)).toEqual([
			'Uppdrag A',
			'Uppdrag B'
		]);
		expect(unreported(input.assignments, movedReceivers(input, TODAY, ids()))).toEqual([]);
	});
});
