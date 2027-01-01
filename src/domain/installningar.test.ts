import { describe, expect, it } from 'vitest';
import { freeDaysByDate } from './helgdagar.ts';
import {
	assignmentAfter,
	assignmentChangeIsLogged,
	employmentChangeIsLogged,
	assignmentForm,
	internalAssignment,
	internalFollowing,
	internalOf,
	cleanMapping,
	DEFAULT_ABSENCE_TYPES,
	endError,
	evesOf,
	formatHours,
	freeDayErrors,
	genitive,
	plural,
	receiversForNewAssignment,
	isEve,
	isIsoDate,
	lastDayWithTime,
	longDate,
	nameError,
	newId,
	nextNumber,
	parseHours,
	readAssignmentForm,
	suggestedEnd,
	termsAfter,
	unmappedCodes,
	type AssignmentValues
} from './installningar.ts';
import { absentAllDay, assignment, at, code, employer, work } from './testdata.ts';

describe('the default absence types', () => {
	it('are the interview’s six, counted as ADR 0012 says, with fixed ids', () => {
		expect(DEFAULT_ABSENCE_TYPES.map((t) => [t.id, t.name, t.counting])).toEqual([
			['semester', 'Semester', 'fillsNorm'],
			['sjukdom', 'Sjukdom', 'fillsNorm'],
			['tjanstledighet', 'Tjänstledighet', 'fillsNorm'],
			['banktid', 'Bänktid', 'fillsNorm'],
			['komptid', 'Komptid', 'flexWithdrawal'],
			['utbildning', 'Utbildning', 'worked']
		]);
		// The rules only allow ids of letters, digits and dashes.
		for (const t of DEFAULT_ABSENCE_TYPES) expect(t.id).toMatch(/^[A-Za-z0-9-]+$/);
	});
});

describe('parseHours and formatHours', () => {
	it.each([
		['8', 480],
		['7,5', 450],
		['7.5', 450],
		['7:30', 450],
		['2,25', 135],
		[' 0 ', 0],
		['10,1', 606]
	])('reads %s as %i minutes', (text, minutes) => {
		expect(parseHours(text)).toBe(minutes);
	});

	it.each([
		['+4', 240],
		['-2,25', -135],
		['−1:15', -75],
		['4,5', 270]
	])('reads the signed balance %s as %i minutes', (text, minutes) => {
		expect(parseHours(text, true)).toBe(minutes);
	});

	it.each(['', 'åtta', '7,555', '7:60', '-3', '1e3'])(
		'refuses %j without a sign allowed',
		(text) => {
			expect(parseHours(text)).toBeNull();
		}
	);

	it.each([
		[480, false, '8'],
		[450, false, '7,5'],
		[135, false, '2,25'],
		[270, true, '+4,5'],
		[-240, true, '-4'],
		[0, true, '0']
	])('writes %i minutes as %s', (minutes, signed, text) => {
		expect(formatHours(minutes, signed)).toBe(text);
		expect(parseHours(text, signed)).toBe(minutes);
	});
});

describe('names, ids and dates', () => {
	it('wants a name of 1–100 characters', () => {
		expect(nameError('  ')).toBe('Skriv ett namn');
		expect(nameError('x'.repeat(101))).toBe('Högst 100 tecken');
		expect(nameError(' Utveckling ')).toBeNull();
	});

	it('makes ids the rules accept, different each time', () => {
		const a = newId();
		expect(a).toMatch(/^[A-Za-z0-9]{20}$/);
		expect(newId()).not.toBe(a);
	});

	it('knows a real calendar day', () => {
		expect(isIsoDate('2027-02-28')).toBe(true);
		expect(isIsoDate('2027-02-29')).toBe(false);
		expect(isIsoDate('2028-02-29')).toBe(true);
		expect(isIsoDate('2027-13-01')).toBe(false);
	});

	it('writes a long Swedish date', () => {
		expect(longDate('2027-05-07')).toBe('Fredag 7 maj 2027');
	});

	it('makes the genitive the Swedish way', () => {
		expect(genitive('Kund A')).toBe('Kund A:s');
		expect(genitive('Arbetsgivaren')).toBe('Arbetsgivarens');
		expect(genitive('Konsultbolaget AB')).toBe('Konsultbolaget AB:s');
		expect(genitive('Mellanhands')).toBe('Mellanhands');
	});

	it('counts with the singular for one only', () => {
		expect(plural(1, 'kod', 'koder')).toBe('1 kod');
		expect(plural(0, 'kod', 'koder')).toBe('0 koder');
		expect(plural(3, 'omappad', 'omappade')).toBe('3 omappade');
	});

	it('takes the next number after the largest', () => {
		expect(nextNumber([])).toBe(0);
		expect(nextNumber([], 1)).toBe(1);
		expect(nextNumber([2, 0, 5])).toBe(6);
	});
});

const valid = {
	name: ' Exempeluppdraget ',
	scope: '80',
	workday: '8',
	openingFlex: '+4,5',
	startDate: '2026-11-02',
	employerId: 'g1',
	customerId: ''
};

describe('readAssignmentForm', () => {
	it('reads a valid form into minutes', () => {
		expect(readAssignmentForm(valid)).toEqual({
			values: {
				name: 'Exempeluppdraget',
				scopePercent: 80,
				workdayMinutes: 480,
				openingFlex: 270,
				startDate: '2026-11-02',
				employerId: 'g1',
				customerId: null
			},
			errors: null
		});
	});

	it('reads an empty opening balance as 0', () => {
		expect(readAssignmentForm({ ...valid, openingFlex: '' }).values?.openingFlex).toBe(0);
	});

	it('names every field that is wrong', () => {
		expect(
			readAssignmentForm({
				name: '',
				scope: '-1',
				workday: '25',
				openingFlex: 'mycket',
				startDate: '',
				employerId: '',
				customerId: ''
			}).errors
		).toEqual({
			name: 'Skriv ett namn',
			scope: 'Mellan 0 och 100 %',
			workday: 'Mellan 0 och 24 h',
			openingFlex: 'Till exempel 4, -2,5 eller 1:30',
			startDate: 'Välj ett datum'
		});
		expect(readAssignmentForm({ ...valid, scope: '101' }).errors).toEqual({
			scope: 'Mellan 0 och 100 %'
		});
		expect(readAssignmentForm({ ...valid, scope: '50,5' }).errors).toEqual({
			scope: 'Mellan 0 och 100 %'
		});
	});
});

describe('readAssignmentForm: the end and the day changed terms apply from (#79)', () => {
	it('reads an end, and an empty end as until further notice', () => {
		expect(readAssignmentForm({ ...valid, endDate: '2027-06-30' }).values?.endDate).toBe(
			'2027-06-30'
		);
		expect(readAssignmentForm({ ...valid, endDate: '' }).values?.endDate).toBeNull();
	});

	it('leaves the end out when the form has none, so that it is kept', () => {
		expect(readAssignmentForm(valid).values).not.toHaveProperty('endDate');
	});

	it('allows the end on the start day but not before it', () => {
		expect(readAssignmentForm({ ...valid, endDate: '2026-11-02' }).errors).toBeNull();
		expect(readAssignmentForm({ ...valid, endDate: '2026-11-01' }).errors).toEqual({
			endDate: 'Tidigast startdatum'
		});
	});

	it('needs a date for the day changed terms apply from', () => {
		expect(readAssignmentForm({ ...valid, termsFrom: '2026-10-05' }).values?.termsFrom).toBe(
			'2026-10-05'
		);
		expect(readAssignmentForm({ ...valid, termsFrom: '' }).errors).toEqual({
			termsFrom: 'Välj ett datum'
		});
	});
});

describe('readAssignmentForm: the employer (ADR 0019)', () => {
	it('requires an employer for a new assignment', () => {
		expect(readAssignmentForm({ ...valid, employerId: '' }, true).errors).toEqual({
			employerId: 'Välj arbetsgivare'
		});
	});

	it('lets an assignment from before ADR 0019 stay without one', () => {
		expect(readAssignmentForm({ ...valid, employerId: '' }).values).toMatchObject({
			employerId: null,
			customerId: null
		});
	});
});

describe('receiversForNewAssignment (ADR 0019)', () => {
	const employer = {
		id: 'g1',
		name: 'Exempelkonsult AB',
		suggestionMode: 'actualQuarter' as const,
		archived: false,
		order: 0,
		terms: [],
		endDate: null,
		openingFlex: 0
	};
	const customer = { id: 'k1', name: 'Kund A', archived: false, order: 0 };
	const codes = [
		code('c2', { name: 'Möten', order: 1 }),
		code('c1', { name: 'Utveckling', order: 0 }),
		code('c3', { name: 'Gammal', order: 2, archived: true })
	];
	let n = 0;
	const makeId = () => `id${++n}`;

	it('puts the employer first and the customer second, each with the codes mapped one to one', () => {
		n = 0;
		expect(receiversForNewAssignment('a1', codes, employer, customer, makeId)).toEqual([
			{
				id: 'id3',
				assignmentId: 'a1',
				name: 'Exempelkonsult AB',
				position: 1,
				suggestionMode: 'actualQuarter',
				codes: [
					{ id: 'id1', name: 'Utveckling' },
					{ id: 'id2', name: 'Möten' }
				],
				mapping: { c1: 'id1', c2: 'id2' },
				archived: false,
				party: { kind: 'employer', id: 'g1' }
			},
			{
				id: 'id6',
				assignmentId: 'a1',
				name: 'Kund A',
				position: 2,
				suggestionMode: 'fillNorm',
				codes: [
					{ id: 'id4', name: 'Utveckling' },
					{ id: 'id5', name: 'Möten' }
				],
				mapping: { c1: 'id4', c2: 'id5' },
				archived: false,
				party: { kind: 'customer', id: 'k1' }
			}
		]);
	});

	it('gives only the employer when the customer does not get the report', () => {
		const receivers = receiversForNewAssignment('a1', [], employer, null, makeId);
		expect(receivers.map((r) => [r.name, r.position, r.codes, r.mapping])).toEqual([
			['Exempelkonsult AB', 1, [], {}]
		]);
	});
});

describe('assignmentForm', () => {
	it('starts a new assignment at 100 %, 8 h, no balance, today', () => {
		expect(assignmentForm(null, '2026-11-26')).toEqual({
			name: '',
			scope: '100',
			workday: '8',
			openingFlex: '0',
			startDate: '2026-11-26',
			employerId: '',
			customerId: '',
			endDate: '',
			termsFrom: '2026-11-26'
		});
		expect(assignmentForm(null, '2026-11-26', 'g1').employerId).toBe('g1');
	});

	it('shows the terms in force today', () => {
		const a = assignment({
			openingFlex: -90,
			terms: [
				{ from: '2026-01-01', scopePercent: 100, workdayMinutes: 480 },
				{ from: '2026-09-01', scopePercent: 80, workdayMinutes: 450 }
			]
		});
		expect(assignmentForm(a, '2026-11-26')).toMatchObject({
			scope: '80',
			workday: '7,5',
			openingFlex: '-1,5'
		});
		expect(assignmentForm(a, '2026-06-01')).toMatchObject({ scope: '100', workday: '8' });
	});

	it('shows the end, empty when it runs until further notice, and changes from today', () => {
		expect(assignmentForm(assignment({ endDate: '2027-06-30' }), '2026-11-26')).toMatchObject({
			endDate: '2027-06-30',
			termsFrom: '2026-11-26'
		});
		expect(assignmentForm(assignment({ endDate: null }), '2026-11-26').endDate).toBe('');
	});

	it('shows the first terms before the assignment starts', () => {
		const a = assignment({
			startDate: '2027-01-01',
			terms: [{ from: '2027-01-01', scopePercent: 60, workdayMinutes: 480 }]
		});
		expect(assignmentForm(a, '2026-11-26').scope).toBe('60');
	});
});

const values = (overrides: Partial<AssignmentValues> = {}): AssignmentValues => ({
	name: 'Exempeluppdraget',
	scopePercent: 100,
	workdayMinutes: 480,
	openingFlex: 0,
	startDate: '2026-01-01',
	employerId: null,
	customerId: null,
	...overrides
});

describe('termsAfter: a changed scope applies from today (ADR 0012)', () => {
	const start = [{ from: '2026-01-01', scopePercent: 100, workdayMinutes: 480 }];

	it('gives a new assignment one set of terms from its start', () => {
		expect(termsAfter([], values({ startDate: '2026-12-01' }), '2026-11-26')).toEqual([
			{ from: '2026-12-01', scopePercent: 100, workdayMinutes: 480 }
		]);
	});

	it('keeps the terms when scope and workday are the same', () => {
		expect(termsAfter(start, values(), '2026-11-26')).toEqual(start);
	});

	it('adds terms from today when the scope changes, so the days before keep their norm', () => {
		expect(termsAfter(start, values({ scopePercent: 80 }), '2026-11-26')).toEqual([
			...start,
			{ from: '2026-11-26', scopePercent: 80, workdayMinutes: 480 }
		]);
	});

	it('replaces terms from today when changed twice the same day', () => {
		const twice = termsAfter(
			[...start, { from: '2026-11-26', scopePercent: 80, workdayMinutes: 480 }],
			values({ scopePercent: 60 }),
			'2026-11-26'
		);
		expect(twice).toEqual([
			...start,
			{ from: '2026-11-26', scopePercent: 60, workdayMinutes: 480 }
		]);
	});

	it('changes the only terms when the assignment has not started yet', () => {
		expect(
			termsAfter(
				[{ from: '2027-01-01', scopePercent: 100, workdayMinutes: 480 }],
				values({ startDate: '2027-01-01', workdayMinutes: 450 }),
				'2026-11-26'
			)
		).toEqual([{ from: '2027-01-01', scopePercent: 100, workdayMinutes: 450 }]);
	});

	it('moves the first terms with the start date and drops terms before it', () => {
		const terms = [
			{ from: '2026-01-01', scopePercent: 100, workdayMinutes: 480 },
			{ from: '2026-06-01', scopePercent: 80, workdayMinutes: 480 },
			{ from: '2026-09-01', scopePercent: 50, workdayMinutes: 480 }
		];
		expect(
			termsAfter(terms, values({ startDate: '2026-07-01', scopePercent: 50 }), '2026-11-26')
		).toEqual([
			{ from: '2026-07-01', scopePercent: 80, workdayMinutes: 480 },
			{ from: '2026-09-01', scopePercent: 50, workdayMinutes: 480 }
		]);
	});
});

describe('termsAfter: from a day the owner chooses (#79)', () => {
	const start = [{ from: '2026-01-01', scopePercent: 100, workdayMinutes: 480 }];

	it('applies a corrected scope from a day in the past, keeping the days before', () => {
		// 100 % since 1 January; it was really 80 % from 5 October.
		expect(termsAfter(start, values({ scopePercent: 80 }), '2026-10-05')).toEqual([
			...start,
			{ from: '2026-10-05', scopePercent: 80, workdayMinutes: 480 }
		]);
	});

	it('replaces later terms from that day on', () => {
		const terms = [...start, { from: '2026-11-02', scopePercent: 50, workdayMinutes: 480 }];
		expect(termsAfter(terms, values({ scopePercent: 80 }), '2026-10-05')).toEqual([
			...start,
			{ from: '2026-10-05', scopePercent: 80, workdayMinutes: 480 }
		]);
	});

	it('applies from a day in the future and keeps today’s terms until then', () => {
		expect(termsAfter(start, values({ workdayMinutes: 450 }), '2027-01-04')).toEqual([
			...start,
			{ from: '2027-01-04', scopePercent: 100, workdayMinutes: 450 }
		]);
	});

	it('changes the first terms when the day is the start or before it', () => {
		expect(termsAfter(start, values({ scopePercent: 60 }), '2025-12-01')).toEqual([
			{ from: '2026-01-01', scopePercent: 60, workdayMinutes: 480 }
		]);
	});

	it('holds the day at the end of an ended assignment', () => {
		expect(
			termsAfter(start, values({ scopePercent: 60, endDate: '2026-06-30' }), '2026-11-26')
		).toEqual([...start, { from: '2026-06-30', scopePercent: 60, workdayMinutes: 480 }]);
	});

	it('changes nothing when the terms on that day are the same', () => {
		const terms = [...start, { from: '2026-11-02', scopePercent: 50, workdayMinutes: 480 }];
		expect(termsAfter(terms, values({ scopePercent: 50 }), '2026-11-16')).toEqual(terms);
	});
});

describe('assignmentAfter and the log', () => {
	it('makes a new assignment with the given id and order', () => {
		expect(
			assignmentAfter(
				null,
				values({ openingFlex: 270, employerId: 'g1', customerId: 'k1' }),
				'2026-11-26',
				'ny1',
				3
			)
		).toEqual({
			id: 'ny1',
			name: 'Exempeluppdraget',
			startDate: '2026-01-01',
			endDate: null,
			terms: [{ from: '2026-01-01', scopePercent: 100, workdayMinutes: 480 }],
			openingFlex: 270,
			standardDay: [],
			archived: false,
			order: 3,
			employerId: 'g1',
			customerId: 'k1',
			internal: false
		});
	});

	it('keeps an internal assignment internal', () => {
		const internal = assignment({ employerId: 'g1', internal: true });
		expect(
			assignmentAfter(internal, values({ employerId: 'g1' }), '2026-11-26', 'x', 9)
		).toMatchObject({
			internal: true
		});
	});

	it('logs a change of the employment, not of the name or the suggestions (ADR 0021)', () => {
		const before = employer();
		expect(employmentChangeIsLogged(null, before)).toBe(false);
		expect(employmentChangeIsLogged(before, { ...before, name: 'Nytt namn' })).toBe(false);
		expect(employmentChangeIsLogged(before, { ...before, suggestionMode: 'actualQuarter' })).toBe(
			false
		);
		const terms = [{ from: '2026-01-05', scopePercent: 80, workdayMinutes: 480 }];
		expect(employmentChangeIsLogged(before, { ...before, terms })).toBe(true);
		expect(employmentChangeIsLogged(before, { ...before, endDate: '2026-12-31' })).toBe(true);
		expect(employmentChangeIsLogged(before, { ...before, openingFlex: -30 })).toBe(true);
	});

	it('keeps id, order, end, standard day and archive of an existing one', () => {
		const before = assignment({ order: 2, archived: true, endDate: '2027-06-30' });
		const after = assignmentAfter(before, values({ name: 'Nytt namn' }), '2026-11-26', 'x', 9);
		expect(after).toEqual({ ...before, name: 'Nytt namn' });
		expect(assignmentChangeIsLogged(before, after)).toBe(false);
	});

	it('sets and clears the end, and applies changed terms from termsFrom (#79)', () => {
		const before = assignment({ endDate: null });
		const ended = assignmentAfter(
			before,
			values({ endDate: '2027-06-30', scopePercent: 80, termsFrom: '2026-10-05' }),
			'2026-11-26',
			'x',
			9
		);
		expect(ended.endDate).toBe('2027-06-30');
		expect(ended.terms.at(-1)).toEqual({
			from: '2026-10-05',
			scopePercent: 80,
			workdayMinutes: 480
		});
		expect(assignmentChangeIsLogged(before, ended)).toBe(true);
		const open = assignmentAfter(
			ended,
			values({ endDate: null, scopePercent: 80 }),
			'2026-11-26',
			'x',
			9
		);
		expect(open.endDate).toBeNull();
	});

	it.each([
		['openingFlex', { openingFlex: 60 }],
		['startDate', { startDate: '2026-02-01' }],
		['endDate', { endDate: '2026-12-31' }],
		['terms', { terms: [{ from: '2026-01-01', scopePercent: 50, workdayMinutes: 480 }] }]
	])('logs a changed %s (ADR 0016)', (_field, change) => {
		const before = assignment();
		expect(assignmentChangeIsLogged(before, { ...before, ...change })).toBe(true);
	});

	it('does not log a new assignment', () => {
		expect(assignmentChangeIsLogged(null, assignment())).toBe(false);
	});
});

describe('the mapping check', () => {
	const codes = [code('c1', { name: 'Utveckling' }), code('c2'), code('c3', { archived: true })];
	const receiver = {
		codes: [
			{ id: 'r1', name: '1001 Utveckling' },
			{ id: 'r2', name: '1002 Möten' }
		],
		mapping: { c1: 'r1', c2: 'borta' }
	};

	it('finds the codes in use without a code the receiver has', () => {
		expect(unmappedCodes(codes, receiver).map((c) => c.id)).toEqual(['c2']);
		expect(unmappedCodes(codes, { ...receiver, mapping: { c1: 'r1', c2: 'r2' } })).toEqual([]);
	});

	it('drops targets the receiver no longer has', () => {
		expect(cleanMapping({ c1: 'r1', c2: 'borta', semester: 'r2' }, receiver.codes)).toEqual({
			c1: 'r1',
			semester: 'r2'
		});
	});
});

describe('eves and free days', () => {
	it('lists the year’s three eves, free unless made a workday', () => {
		const freeDays = freeDaysByDate([{ date: '2027-12-24', free: false, name: 'Julafton' }]);
		expect(evesOf(2027, freeDays)).toEqual([
			{ date: '2027-06-25', name: 'Midsommarafton', free: true },
			{ date: '2027-12-24', name: 'Julafton', free: false },
			{ date: '2027-12-31', name: 'Nyårsafton', free: true }
		]);
		expect(isEve('2027-06-25')).toBe(true);
		expect(isEve('2027-06-26')).toBe(false);
	});

	it('wants a free day on a real date that is not an eve or taken', () => {
		const taken = new Set(['2027-05-07']);
		expect(freeDayErrors('2027-05-14', 'Klämdag', taken)).toEqual({});
		expect(freeDayErrors('', '', taken)).toEqual({ date: 'Välj ett datum' });
		expect(freeDayErrors('2027-12-24', '', taken)).toEqual({ date: 'Aftnarna ställs in ovan' });
		expect(freeDayErrors('2027-05-07', '', taken)).toEqual({ date: 'Den dagen finns redan' });
		expect(freeDayErrors('2027-05-14', 'x'.repeat(101), taken)).toEqual({
			name: 'Högst 100 tecken'
		});
	});
});

describe('the employer’s internal assignment (ADR 0024)', () => {
	const employed = employer({
		id: 'g1',
		terms: [
			{ from: '2026-03-01', scopePercent: 80, workdayMinutes: 450 },
			{ from: '2026-09-01', scopePercent: 100, workdayMinutes: 450 }
		]
	});

	it('is made without customer, at 0 % from the employment’s start, with an id from the employer’s', () => {
		expect(internalAssignment(employed, 4)).toEqual({
			id: 'internt-g1',
			name: 'Internt',
			startDate: '2026-03-01',
			endDate: null,
			terms: [{ from: '2026-03-01', scopePercent: 0, workdayMinutes: 450 }],
			openingFlex: 0,
			standardDay: [],
			archived: false,
			order: 4,
			employerId: 'g1',
			customerId: null,
			internal: true
		});
	});

	it('is not made for an employer without an employment to count the time against', () => {
		expect(internalAssignment(employer({ terms: [] }), 0)).toBeNull();
	});

	it('follows the employment’s start, end and archiving, and stays put without periods', () => {
		const internal = internalAssignment(employed, 4)!;
		const moved = employer({
			id: 'g1',
			terms: [{ from: '2026-02-01', scopePercent: 100, workdayMinutes: 480 }],
			endDate: '2026-12-31',
			archived: true
		});
		expect(internalFollowing(internal, moved)).toEqual({
			...internal,
			startDate: '2026-02-01',
			endDate: '2026-12-31',
			terms: [{ from: '2026-02-01', scopePercent: 0, workdayMinutes: 480 }],
			archived: true
		});
		expect(internalFollowing(internal, employed)).toEqual(internal);
		expect(internalFollowing(internal, employer({ terms: [], archived: true }))).toEqual({
			...internal,
			archived: true
		});
	});

	it('is found by its employer, and an assignment without customer is not it', () => {
		const internal = internalAssignment(employed, 4)!;
		const bench = assignment({ id: 'a7', employerId: 'g1' });
		expect(internalOf([bench, internal], 'g1')).toBe(internal);
		expect(internalOf([bench, internal], 'g2')).toBeUndefined();
		expect(internalOf([bench], 'g1')).toBeUndefined();
	});
});

describe('the end of an archived assignment (issue 217)', () => {
	const a = assignment({
		terms: [
			{ from: '2026-01-01', scopePercent: 100, workdayMinutes: 480 },
			{ from: '2026-09-01', scopePercent: 50, workdayMinutes: 480 }
		]
	});

	it('finds the last day with time: an interval over midnight, absence and the running timer', () => {
		const today = '2026-12-31';
		const until = (end: number) => ({
			...work('2026-12-17', '22:00', '23:00'),
			time: { kind: 'interval' as const, start: at('2026-12-17', '22:00'), end }
		});
		// Midnight itself belongs to the day before.
		const entries = [until(at('2026-12-18', '00:00')), absentAllDay('2026-12-15', 'semester')];
		expect(lastDayWithTime('a1', entries, null, today)).toBe('2026-12-17');
		expect(lastDayWithTime('a1', [until(at('2026-12-18', '01:00'))], null, today)).toBe(
			'2026-12-18'
		);
		expect(lastDayWithTime('a1', [absentAllDay('2026-12-23', 'semester')], null, today)).toBe(
			'2026-12-23'
		);
		expect(lastDayWithTime('a1', entries, { assignmentId: 'a1' }, today)).toBe(today);
		expect(lastDayWithTime('a1', entries, { assignmentId: 'a2' }, today)).toBe('2026-12-17');
		expect(lastDayWithTime('a2', entries, null, today)).toBeNull();
	});

	it('suggests it, else today, never before the last period starts', () => {
		expect(suggestedEnd(a, '2026-12-18', '2026-12-31')).toEqual({
			date: '2026-12-18',
			from: 'time'
		});
		expect(suggestedEnd(a, null, '2026-12-31')).toEqual({ date: '2026-12-31', from: 'today' });
		expect(suggestedEnd(a, '2026-08-14', '2026-12-31')).toEqual({
			date: '2026-09-01',
			from: 'period'
		});
		const later = assignment({
			startDate: '2027-02-01',
			terms: [{ from: '2027-02-01', scopePercent: 100, workdayMinutes: 480 }]
		});
		expect(suggestedEnd(later, null, '2026-12-31')).toEqual({ date: '2027-02-01', from: 'period' });
	});

	it('refuses a day before the last period and what is no day', () => {
		expect(endError(a, '2026-08-31')).toBe('Tidigast 1 september 2026, då sista perioden börjar.');
		expect(endError(a, '')).toBe('Välj ett datum');
		expect(endError(a, '2026-09-01')).toBeNull();
	});
});
