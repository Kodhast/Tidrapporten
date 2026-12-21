import { describe, expect, it } from 'vitest';
import {
	newReceiver,
	receiverOf,
	receiversOfAssignment,
	rowOf,
	rowSources,
	sourceLabel,
	sourcesOfRow,
	unmappedSources,
	usesReceivers,
	withCodePlaced,
	withoutRow,
	withRow,
	withRowForCode,
	withRowOrder,
	withSourceOn
} from './mottagare.ts';
import { absenceTypes, assignment, code, scopedReceiver } from './testdata.ts';

// Made-up data: one employer (g1) with an assignment at Kund A (a1), one at Kund B (a2) and the
// internal assignment (i-g1).
const a1 = assignment({ id: 'a1', name: 'Uppdrag A', employerId: 'g1', customerId: 'k1' });
const a2 = assignment({
	id: 'a2',
	name: 'Uppdrag B',
	employerId: 'g1',
	customerId: 'k2',
	order: 1
});
const internal = assignment({
	id: 'internt-g1',
	name: 'Internt',
	employerId: 'g1',
	internal: true,
	order: 2
});
const other = assignment({ id: 'a9', name: 'Annat', employerId: 'g2', customerId: 'k1', order: 3 });
const codes = {
	a1: [code('c2', { name: 'Möten', order: 1 }), code('c1', { name: 'Utveckling', order: 0 })],
	a2: [code('c3', { name: 'Test' }), code('c4', { name: 'Gammal', archived: true, order: 1 })],
	'internt-g1': [code('i1', { name: 'Internmöte' })],
	a9: [code('c9', { name: 'Annat arbete' })]
};
const employer = scopedReceiver();
const sources = rowSources(employer.scope, [other, internal, a2, a1], codes, absenceTypes);

describe('rowSources', () => {
	it('gives the employer the codes of its assignments in order, then the absence types', () => {
		expect(sources.filter((s) => !s.absence).map(sourceLabel)).toEqual([
			'Uppdrag A · Utveckling',
			'Uppdrag A · Möten',
			'Uppdrag B · Test',
			'Internmöte'
		]);
		expect(sources.filter((s) => s.absence).map((s) => s.id)).toEqual(
			absenceTypes.filter((t) => !t.archived).map((t) => t.id)
		);
	});

	it('gives a customer only the codes of its own assignments, also via another employer', () => {
		const forCustomer = rowSources(
			{ kind: 'customer', id: 'k1' },
			[a1, a2, internal, other],
			codes,
			[]
		);
		expect(forCustomer.map(sourceLabel)).toEqual([
			'Uppdrag A · Utveckling',
			'Uppdrag A · Möten',
			'Annat · Annat arbete'
		]);
	});

	it('leaves out an archived assignment', () => {
		expect(rowSources(employer.scope, [{ ...a1, archived: true }], codes, [])).toEqual([]);
	});
});

describe('rows and what lands on them', () => {
	it('finds the row of a source, and none for a row the receiver no longer has', () => {
		expect(rowOf(employer, 'c1')?.name).toBe('Arbete');
		expect(rowOf(employer, 'c3')).toBeUndefined();
		expect(rowOf({ ...employer, mapping: { c1: 'gone' } }, 'c1')).toBeUndefined();
		expect(sourcesOfRow(employer, 'R-arbete', sources).map((s) => s.id)).toEqual(['c1', 'c2']);
	});

	it('warns for every code and absence type without a row at the employer', () => {
		expect(unmappedSources(employer, sources).map((s) => s.id)).toEqual(['c3']);
		const noAbsence = { ...employer, mapping: { c1: 'R-arbete' } };
		expect(unmappedSources(noAbsence, sources).map((s) => s.id)).toEqual([
			'c2',
			'c3',
			'i1',
			'semester',
			'komptid',
			'utbildning'
		]);
	});

	it('does not ask a customer for rows for absence', () => {
		const customer = scopedReceiver({ scope: { kind: 'customer', id: 'k1' }, mapping: {} });
		const own = rowSources(customer.scope, [a1], codes, absenceTypes);
		expect(unmappedSources(customer, own).map((s) => s.id)).toEqual(['c1', 'c2']);
	});

	it('adds a row with its sources, which leave the row they had', () => {
		const after = withRow(employer, { id: 'R-ny', name: 'Kund B' }, ['c3', 'c2']);
		expect(after.rows.map((r) => r.id)).toEqual(['R-arbete', 'R-internt', 'R-ledigt', 'R-ny']);
		expect(after.mapping).toMatchObject({ c1: 'R-arbete', c2: 'R-ny', c3: 'R-ny' });
		expect(employer.mapping.c2).toBe('R-arbete');
	});

	it('renames a row and takes away a source that is no longer chosen', () => {
		const after = withRow(employer, { id: 'R-arbete', name: 'Kund A – arbete' }, ['c1']);
		expect(after.rows[0]).toEqual({ id: 'R-arbete', name: 'Kund A – arbete' });
		expect(after.rows).toHaveLength(3);
		expect(after.mapping.c1).toBe('R-arbete');
		expect('c2' in after.mapping).toBe(false);
	});

	it('removes a row with what landed on it', () => {
		const after = withoutRow(employer, 'R-arbete');
		expect(after.rows.map((r) => r.id)).toEqual(['R-internt', 'R-ledigt']);
		expect(Object.keys(after.mapping).sort()).toEqual(['i1', 'komptid', 'semester', 'utbildning']);
	});

	it('moves one source to a row or to none, and orders the rows', () => {
		expect(withSourceOn(employer, 'c3', 'R-arbete').mapping.c3).toBe('R-arbete');
		expect('c1' in withSourceOn(employer, 'c1', null).mapping).toBe(false);
		expect(
			withRowOrder(employer, ['R-ledigt', 'R-arbete', 'R-internt']).rows.map((r) => r.id)
		).toEqual(['R-ledigt', 'R-arbete', 'R-internt']);
	});
});

describe('a code saved in the settings', () => {
	const added = { id: 'c5', name: 'Arkitektur' };

	it('gets a row of its own at the employer when it is new and no row was chosen', () => {
		const after = withCodePlaced(employer, added, a1, '', true, 'R-c5');
		expect(after.rows.at(-1)).toEqual({ id: 'R-c5', name: 'Uppdrag A – Arkitektur' });
		expect(after.mapping.c5).toBe('R-c5');
		// An internal code's row has the code's name alone.
		expect(withRowForCode(employer, added, internal, 'R-c5').rows.at(-1)?.name).toBe('Arkitektur');
	});

	it('lands on the row chosen for it, without a new row', () => {
		const after = withCodePlaced(employer, added, a1, 'R-arbete', true, 'R-c5');
		expect(after.rows).toHaveLength(3);
		expect(after.mapping.c5).toBe('R-arbete');
	});

	it('is not given a row at a customer unless one is chosen', () => {
		const customer = scopedReceiver({ id: 'm2', scope: { kind: 'customer', id: 'k1' } });
		expect(withCodePlaced(customer, added, a1, undefined, true, 'R-c5')).toBe(customer);
		expect(withCodePlaced(customer, added, a1, 'R-arbete', true, 'R-c5').mapping.c5).toBe(
			'R-arbete'
		);
	});

	it('keeps, moves or loses its row when it is changed', () => {
		expect(withCodePlaced(employer, { id: 'c1', name: 'Utv' }, a1, undefined, false, 'x')).toBe(
			employer
		);
		expect(
			withCodePlaced(employer, { id: 'c1', name: 'Utv' }, a1, 'R-internt', false, 'x').mapping.c1
		).toBe('R-internt');
		const none = withCodePlaced(employer, { id: 'c1', name: 'Utv' }, a1, '', false, 'x');
		expect('c1' in none.mapping).toBe(false);
		expect(none.rows).toHaveLength(3);
	});
});

describe('the receivers of the account', () => {
	const customer = scopedReceiver({
		id: 'm2',
		name: 'Kund A',
		scope: { kind: 'customer', id: 'k1' }
	});
	const archived = scopedReceiver({
		id: 'm3',
		name: 'Kund B',
		scope: { kind: 'customer', id: 'k2' },
		archived: true,
		order: 1
	});

	it('lists who gets an assignment, the employer first and no archived one', () => {
		expect(receiversOfAssignment([customer, archived, employer], a1).map((r) => r.id)).toEqual([
			'm1',
			'm2'
		]);
		expect(receiversOfAssignment([customer, archived, employer], a2).map((r) => r.id)).toEqual([
			'm1'
		]);
	});

	it('finds the receiver of a scope, an archived one only when there is no other', () => {
		expect(receiverOf([employer, archived], { kind: 'customer', id: 'k2' })).toBe(archived);
		const again = { ...archived, id: 'm4', archived: false };
		expect(receiverOf([archived, again], { kind: 'customer', id: 'k2' })).toBe(again);
		expect(receiverOf([employer], { kind: 'customer', id: 'k1' })).toBeUndefined();
	});

	it('makes a new receiver without rows: the employer breaks at the end of the month', () => {
		expect(
			newReceiver(
				'm9',
				{ kind: 'employer', id: 'g1' },
				'Exempelkonsult AB',
				'fillNorm',
				0,
				'2026-12-14'
			)
		).toEqual({
			id: 'm9',
			name: 'Exempelkonsult AB',
			scope: { kind: 'employer', id: 'g1' },
			suggestionMode: 'fillNorm',
			rows: [],
			mapping: {},
			breakAtMonthEnd: true,
			firstFrom: '2026-12-14',
			archived: false,
			order: 0
		});
		expect(
			newReceiver('m8', { kind: 'customer', id: 'k1' }, 'Kund A', 'fillNorm', 1, '2026-12-14')
				.breakAtMonthEnd
		).toBe(false);
	});

	it('counts the account as using receivers when one is not archived', () => {
		expect(usesReceivers([])).toBe(false);
		expect(usesReceivers([archived])).toBe(false);
		expect(usesReceivers([archived, employer])).toBe(true);
	});
});
