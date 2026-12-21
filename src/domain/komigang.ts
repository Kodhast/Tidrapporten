// The start at first use (issue 64): the answers of the four steps, and the documents they
// become – the employer with its employment and internal codes, the customer, the assignment,
// its codes and the receivers of the reports (ADR 0024).
import {
	assignmentAfter,
	DEFAULT_ABSENCE_TYPES,
	internalAssignment,
	newId,
	readAssignmentForm,
	type AssignmentForm,
	type AssignmentFormErrors
} from './installningar.ts';
import { newReceiver, withRow, withRowForCode } from './mottagare.ts';
import { mondayOf } from './rapportperiod.ts';
import type {
	Assignment,
	Customer,
	Employer,
	Id,
	IsoDate,
	Receiver,
	SuggestionMode,
	TimeCode
} from './types.ts';

export interface StartAnswers {
	employerName: string;
	/** The employment's scope in percent, as typed. */
	employmentScope: string;
	suggestionMode: SuggestionMode;
	/** null: an assignment without a customer. */
	customerName: string | null;
	customerReceives: boolean;
	/** The assignment's fields; employerId and customerId are set from the steps. */
	assignment: Omit<AssignmentForm, 'employerId' | 'customerId'>;
	codes: readonly { name: string; billable: boolean }[];
}

export interface StartDocuments {
	employer: Employer;
	customer: Customer | null;
	assignment: Assignment;
	codes: TimeCode[];
	/** The employer's built-in assignment for internal work and its codes (ADR 0024). */
	internal: { assignment: Assignment; codes: TimeCode[] };
	/** The receivers on the top level: the employer's, and the customer's when it gets a report. */
	receivers: Receiver[];
}

/** The internal time codes a new employer starts with; none of them is billable. */
// Not "Utbildning": that is a default absence type, and two codes of one name would be confusing.
export const DEFAULT_INTERNAL_CODES = [
	'Internmöte',
	'Kompetensutveckling',
	'Administration'
] as const;

/** The row the employer's report gets for absence at the start. */
export const ABSENCE_ROW = 'Frånvaro';

/** The employment's scope, or null when it is not a whole percent from 1 to 100. */
export const employmentScope = (text: string): number | null => {
	const scope = /^\d{1,3}$/.test(text.trim()) ? Number(text) : NaN;
	return scope >= 1 && scope <= 100 ? scope : null;
};

/** Monday of the week the date is in: where a new assignment starts by default. */
export const mondayOfDate = mondayOf;

/** The assignment step's errors, without the employer, which the first step gives. */
export const assignmentStepErrors = (
	assignment: StartAnswers['assignment']
): AssignmentFormErrors | null =>
	readAssignmentForm({ ...assignment, employerId: '', customerId: '' }).errors;

/**
 * The documents the answers become, or null while the answers are not complete: a name for the
 * employer and the customer, the employment's scope, a valid assignment and at least one code.
 * The account reports per receiver from the start (ADR 0024): the employment begins with the
 * assignment and takes the opening balance, since the flex is counted against it (ADR 0021); the
 * employer's report gets a row per time code, also the internal ones, and one for absence; the
 * customer's gets a row per code of the assignment.
 */
export const startDocuments = (
	answers: StartAnswers,
	today: IsoDate,
	makeId: () => Id = newId
): StartDocuments | null => {
	const employerName = answers.employerName.trim();
	const customerName = answers.customerName?.trim() ?? null;
	const scope = employmentScope(answers.employmentScope);
	if (!employerName || customerName === '' || scope === null || answers.codes.length === 0)
		return null;
	const employerId = makeId();
	const customer: Customer | null =
		customerName === null ? null : { id: makeId(), name: customerName, archived: false, order: 0 };
	const read = readAssignmentForm({
		...answers.assignment,
		employerId,
		customerId: customer?.id ?? ''
	});
	if (!read.values) return null;
	const own = assignmentAfter(null, read.values, today, makeId(), 0);
	const employer: Employer = {
		id: employerId,
		name: employerName,
		suggestionMode: answers.suggestionMode,
		archived: false,
		order: 0,
		terms: [
			{
				from: own.startDate,
				scopePercent: scope,
				workdayMinutes: own.terms[0]?.workdayMinutes ?? 480
			}
		],
		endDate: null,
		openingFlex: own.openingFlex
	};
	// The balance is the employment's; on the assignment too it would be shown twice.
	const assignment: Assignment = { ...own, openingFlex: 0 };
	const codes: TimeCode[] = answers.codes.map((c, order) => ({
		id: makeId(),
		assignmentId: assignment.id,
		name: c.name.trim(),
		billable: c.billable,
		archived: false,
		order
	}));
	const internal = internalAssignment(employer, 1)!;
	const internalCodes: TimeCode[] = DEFAULT_INTERNAL_CODES.map((name, order) => ({
		id: makeId(),
		assignmentId: internal.id,
		name,
		billable: false,
		archived: false,
		order
	}));
	// The reports begin with the week the assignment starts in, when that is earlier than this one,
	// so that the days the flex counts can also be reported.
	const firstFrom = mondayOf(assignment.startDate < today ? assignment.startDate : today);
	const withCodes = [
		...codes.map((code) => ({ code, of: assignment })),
		...internalCodes.map((code) => ({ code, of: internal }))
	].reduce(
		(receiver, { code, of }) => withRowForCode(receiver, code, of, makeId()),
		newReceiver(
			makeId(),
			{ kind: 'employer', id: employer.id },
			employer.name,
			employer.suggestionMode,
			0,
			firstFrom
		)
	);
	const receivers = [
		withRow(
			withCodes,
			{ id: makeId(), name: ABSENCE_ROW },
			DEFAULT_ABSENCE_TYPES.map((t) => t.id)
		)
	];
	if (customer && answers.customerReceives) {
		receivers.push(
			codes.reduce(
				(receiver, code) => withRow(receiver, { id: makeId(), name: code.name }, [code.id]),
				newReceiver(
					makeId(),
					{ kind: 'customer', id: customer.id },
					customer.name,
					'fillNorm',
					1,
					firstFrom
				)
			)
		);
	}
	return {
		employer,
		customer,
		assignment,
		codes,
		internal: { assignment: internal, codes: internalCodes },
		receivers
	};
};
