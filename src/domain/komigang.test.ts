import { describe, expect, it } from 'vitest';
import {
	assignmentStepErrors,
	mondayOfDate,
	startDocuments,
	type StartAnswers
} from './komigang.ts';

const answers = (overrides: Partial<StartAnswers> = {}): StartAnswers => ({
	employerName: ' Exempelkonsult AB ',
	employmentScope: '100',
	suggestionMode: 'actualQuarter',
	customerName: 'Kund A',
	customerReceives: true,
	assignment: {
		name: 'Uppdrag A',
		scope: '80',
		workday: '8',
		openingFlex: '4,5',
		startDate: '2026-11-23'
	},
	codes: [
		{ name: 'Utveckling', billable: true },
		{ name: 'Intern tid', billable: false }
	],
	...overrides
});

const ids = () => {
	let n = 0;
	return () => `id${++n}`;
};

describe('the start at first use', () => {
	it('starts a new assignment on Monday of the week', () => {
		expect(mondayOfDate('2026-11-26')).toBe('2026-11-23'); // Thursday
		expect(mondayOfDate('2026-11-23')).toBe('2026-11-23');
		expect(mondayOfDate('2026-11-29')).toBe('2026-11-23'); // Sunday
		expect(mondayOfDate('2027-01-01')).toBe('2026-12-28'); // over the new year
	});

	it('makes the employer with its employment, the customer, the assignment and its codes', () => {
		const docs = startDocuments(answers(), '2026-11-26', ids())!;
		expect(docs.employer).toEqual({
			id: 'id1',
			name: 'Exempelkonsult AB',
			suggestionMode: 'actualQuarter',
			archived: false,
			order: 0,
			// The employment begins with the assignment and takes the opening balance (ADR 0021).
			terms: [{ from: '2026-11-23', scopePercent: 100, workdayMinutes: 480 }],
			endDate: null,
			openingFlex: 270
		});
		expect(docs.customer).toEqual({ id: 'id2', name: 'Kund A', archived: false, order: 0 });
		expect(docs.assignment).toMatchObject({
			id: 'id3',
			name: 'Uppdrag A',
			startDate: '2026-11-23',
			terms: [{ from: '2026-11-23', scopePercent: 80, workdayMinutes: 480 }],
			openingFlex: 0,
			employerId: 'id1',
			customerId: 'id2',
			internal: false,
			order: 0
		});
		expect(docs.codes.map((c) => [c.id, c.assignmentId, c.name, c.billable, c.order])).toEqual([
			['id4', 'id3', 'Utveckling', true, 0],
			['id5', 'id3', 'Intern tid', false, 1]
		]);
	});

	it('gives the employer an internal assignment with the default internal codes', () => {
		const { internal } = startDocuments(answers(), '2026-11-26', ids())!;
		expect(internal.assignment).toMatchObject({
			id: 'internt-id1',
			internal: true,
			employerId: 'id1',
			customerId: null,
			startDate: '2026-11-23'
		});
		expect(internal.codes.map((c) => [c.assignmentId, c.name, c.billable])).toEqual([
			['internt-id1', 'Internmöte', false],
			['internt-id1', 'Kompetensutveckling', false],
			['internt-id1', 'Administration', false]
		]);
	});

	it('makes the receivers on the top level, with a row for every code and for absence', () => {
		const docs = startDocuments(answers(), '2026-11-26', ids())!;
		const [first, second] = docs.receivers;
		expect(first).toMatchObject({
			name: 'Exempelkonsult AB',
			scope: { kind: 'employer', id: 'id1' },
			suggestionMode: 'actualQuarter',
			breakAtMonthEnd: true,
			// The Monday of the week the account is made in.
			firstFrom: '2026-11-23',
			order: 0
		});
		expect(first!.rows.map((r) => r.name)).toEqual([
			'Uppdrag A – Utveckling',
			'Uppdrag A – Intern tid',
			'Internmöte',
			'Kompetensutveckling',
			'Administration',
			'Frånvaro'
		]);
		const rowOf = (id: string) => first!.rows.find((r) => r.id === first!.mapping[id])?.name;
		expect(rowOf('id4')).toBe('Uppdrag A – Utveckling');
		expect(rowOf(docs.internal.codes[0]!.id)).toBe('Internmöte');
		expect(rowOf('semester')).toBe('Frånvaro');
		expect(rowOf('utbildning')).toBe('Frånvaro');
		expect(second).toMatchObject({
			name: 'Kund A',
			scope: { kind: 'customer', id: 'id2' },
			suggestionMode: 'fillNorm',
			breakAtMonthEnd: false,
			firstFrom: '2026-11-23',
			order: 1
		});
		expect(second!.rows.map((r) => r.name)).toEqual(['Utveckling', 'Intern tid']);
		expect(Object.keys(second!.mapping)).toEqual(['id4', 'id5']);
	});

	it('begins the reports with the week the assignment starts in, when that is earlier', () => {
		const earlier = answers({ assignment: { ...answers().assignment, startDate: '2026-11-04' } });
		// Today is Thursday 26 November; the assignment started on Wednesday 4 November.
		expect(startDocuments(earlier, '2026-11-26', ids())!.receivers[0]!.firstFrom).toBe(
			'2026-11-02'
		);
		const later = answers({ assignment: { ...answers().assignment, startDate: '2026-12-07' } });
		expect(startDocuments(later, '2026-11-26', ids())!.receivers[0]!.firstFrom).toBe('2026-11-23');
	});

	it('keeps the customer out of the receivers when it does not get the report', () => {
		const docs = startDocuments(answers({ customerReceives: false }), '2026-11-26', ids())!;
		expect(docs.customer?.name).toBe('Kund A');
		expect(docs.assignment.customerId).toBe(docs.customer!.id);
		expect(docs.receivers.map((r) => r.name)).toEqual(['Exempelkonsult AB']);
	});

	it('makes an assignment without a customer', () => {
		const docs = startDocuments(answers({ customerName: null }), '2026-11-26', ids())!;
		expect(docs.customer).toBeNull();
		expect(docs.assignment.customerId).toBeNull();
		expect(docs.receivers).toHaveLength(1);
	});

	it.each([
		['no employer name', { employerName: ' ' }],
		['an employment at 0 %', { employmentScope: '0' }],
		['an empty customer name', { customerName: '' }],
		['no codes', { codes: [] }],
		['no assignment name', { assignment: { ...answers().assignment, name: '' } }],
		['a scope over 100', { assignment: { ...answers().assignment, scope: '120' } }]
	])('makes nothing with %s', (_, overrides) => {
		expect(startDocuments(answers(overrides), '2026-11-26', ids())).toBeNull();
	});

	it('gives the assignment step its errors without asking for an employer', () => {
		expect(assignmentStepErrors(answers().assignment)).toBeNull();
		expect(assignmentStepErrors({ ...answers().assignment, scope: '101' })).toEqual({
			scope: 'Mellan 0 och 100 %'
		});
	});
});
