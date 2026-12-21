// The move to receivers on the top level (ADR 0024): the receivers an account gets from the
// receivers it had below its assignments. Sent weekly reports and the old receivers stay as they are.
import { cleanMapping } from './installningar.ts';
import { newReceiver, withRowForCode } from './mottagare.ts';
import type {
	Assignment,
	Customer,
	Employer,
	Id,
	LegacyReceiver,
	LegacyReport,
	Receiver,
	ReceiverParty,
	TimeCode
} from './types.ts';

export interface MoveInput {
	employers: readonly Employer[];
	customers: readonly Customer[];
	assignments: readonly Assignment[];
	/** The receivers below the assignments, each with its `assignmentId`. */
	legacy: readonly LegacyReceiver[];
	codes: Readonly<Record<Id, readonly TimeCode[]>>;
}

const inOrder = <T extends { order: number; id: Id }>(items: readonly T[]): T[] =>
	[...items].sort((a, b) => a.order - b.order || a.id.localeCompare(b.id));

/**
 * The party's old receivers that are not archived, in the assignments' order: one per assignment
 * the party got a report for.
 */
const receiversOf = (input: MoveInput, party: ReceiverParty): LegacyReceiver[] => {
	const order = new Map(inOrder(input.assignments).map((a, index) => [a.id, index]));
	return input.legacy
		.filter(
			(r) =>
				!r.archived &&
				r.party?.kind === party.kind &&
				r.party.id === party.id &&
				order.has(r.assignmentId)
		)
		.sort(
			(a, b) =>
				order.get(a.assignmentId)! - order.get(b.assignmentId)! ||
				a.position - b.position ||
				a.id.localeCompare(b.id)
		);
};

/** The rows of the old receivers one after another, and what landed on them; the first one wins. */
const merged = (receivers: readonly LegacyReceiver[]): Pick<Receiver, 'rows' | 'mapping'> => {
	const rows: Receiver['rows'] = [];
	const mapping: Record<Id, Id> = {};
	for (const receiver of receivers) {
		for (const row of receiver.codes) {
			if (!rows.some((r) => r.id === row.id)) rows.push(row);
		}
		for (const [source, row] of Object.entries(receiver.mapping)) mapping[source] ??= row;
	}
	return { rows, mapping: cleanMapping(mapping, rows) };
};

/**
 * The receivers on the top level for an account that has none (ADR 0024). Every employer that is
 * not archived gets one, with the rows of its old receivers in the assignments' order; a time code
 * of its assignments that has no row gets one of its own, as a new code does, so that no time is
 * left out of the report. A customer gets one when it had an old receiver. Other old receivers
 * (of one assignment's time) are not moved.
 */
export const movedReceivers = (input: MoveInput, makeId: () => Id): Receiver[] => {
	const employers = inOrder(input.employers)
		.filter((e) => !e.archived)
		.map((employer, index) => {
			const old = receiversOf(input, { kind: 'employer', id: employer.id });
			const start: Receiver = {
				...newReceiver(
					makeId(),
					{ kind: 'employer', id: employer.id },
					employer.name,
					employer.suggestionMode,
					index
				),
				...merged(old)
			};
			return inOrder(input.assignments)
				.filter((a) => a.employerId === employer.id && !a.archived)
				.reduce(
					(receiver, assignment) =>
						inOrder(input.codes[assignment.id] ?? [])
							.filter((c) => !c.archived)
							.reduce((r, code) => withRowForCode(r, code, assignment, makeId()), receiver),
					start
				);
		});
	const customers = inOrder(input.customers)
		.filter((c) => !c.archived)
		.flatMap((customer) => {
			const old = receiversOf(input, { kind: 'customer', id: customer.id });
			return old.length === 0 ? [] : [{ customer, old }];
		})
		.map(({ customer, old }, index): Receiver => ({
			...newReceiver(
				makeId(),
				{ kind: 'customer', id: customer.id },
				customer.name,
				old[0]!.suggestionMode,
				employers.length + index
			),
			...merged(old)
		}));
	return [...employers, ...customers];
};

/** The old receivers that are not moved: those that are neither the employer's nor a customer's. */
export const leftBehind = (legacy: readonly LegacyReceiver[]): LegacyReceiver[] =>
	legacy.filter((r) => !r.archived && r.party === null);

/** The weekly reports that are unlocked: they are sent again before the account is moved. */
export const unlockedWeeks = (reports: readonly LegacyReport[]): LegacyReport[] =>
	reports.filter((r) => r.status === 'unlocked');
