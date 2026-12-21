// The move to receivers on the top level (ADR 0024): the receivers an account gets from the
// receivers it had below its assignments. Sent weekly reports and the old receivers stay as they are.
import { cleanMapping } from './installningar.ts';
import { newReceiver, withRowForCode } from './mottagare.ts';
import { mondayOf } from './rapportperiod.ts';
import { addDays, daysOfWeek } from './tid.ts';
import type {
	Assignment,
	Customer,
	Employer,
	Id,
	IsoDate,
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
	/** The weekly reports, for where each receiver's first period begins. */
	weeks: readonly LegacyReport[];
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
 * Where the party's first period begins: the Monday of this week, or the day after the last week
 * its old receivers were sent when that is this week or later, so that no day is reported twice.
 */
const firstFrom = (input: MoveInput, old: readonly LegacyReceiver[], today: IsoDate): IsoDate => {
	const monday = mondayOf(today);
	const sentUntil = input.weeks
		.filter(
			(w) =>
				w.status !== 'draft' &&
				old.some((r) => r.id === w.receiverId && r.assignmentId === w.assignmentId)
		)
		.map((w) => daysOfWeek(w.week)[6]!)
		.reduce<IsoDate | null>((last, day) => (last === null || day > last ? day : last), null);
	return sentUntil !== null && sentUntil >= monday ? addDays(sentUntil, 1) : monday;
};

/**
 * The receivers on the top level for an account that has none (ADR 0024). Every employer that is
 * not archived gets one, with the rows of its old receivers in the assignments' order; a time code
 * of its assignments that has no row gets one of its own, as a new code does, so that no time is
 * left out of the report. A customer gets one when it had an old receiver. Other old receivers
 * (of one assignment's time) are not moved. A receiver's id is its employer's or customer's, so
 * that a move made twice (two devices) cannot give two receivers for the same party.
 */
export const movedReceivers = (input: MoveInput, today: IsoDate, makeId: () => Id): Receiver[] => {
	const employers = inOrder(input.employers)
		.filter((e) => !e.archived)
		.map((employer, index) => {
			const old = receiversOf(input, { kind: 'employer', id: employer.id });
			const start: Receiver = {
				...newReceiver(
					employer.id,
					{ kind: 'employer', id: employer.id },
					employer.name,
					employer.suggestionMode,
					index,
					firstFrom(input, old, today)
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
				customer.id,
				{ kind: 'customer', id: customer.id },
				customer.name,
				old[0]!.suggestionMode,
				employers.length + index,
				firstFrom(input, old, today)
			),
			...merged(old)
		}));
	return [...employers, ...customers];
};

/**
 * The old receivers that are not moved: those of one assignment's time, and those of an employer
 * or a customer that got no receiver (archived, or no longer there).
 */
export const leftBehind = (
	legacy: readonly LegacyReceiver[],
	moved: readonly Receiver[]
): LegacyReceiver[] =>
	legacy.filter(
		(r) =>
			!r.archived && !moved.some((m) => m.scope.kind === r.party?.kind && m.scope.id === r.party.id)
	);

/**
 * The assignments whose time no moved receiver gets: those without an employer, or with one that
 * got no receiver.
 */
export const unreported = (
	assignments: readonly Assignment[],
	moved: readonly Receiver[]
): Assignment[] =>
	inOrder(assignments).filter(
		(a) =>
			!a.archived && !moved.some((m) => m.scope.kind === 'employer' && m.scope.id === a.employerId)
	);

/** The weekly reports that are unlocked: they are sent again before the account is moved. */
export const unlockedWeeks = (reports: readonly LegacyReport[]): LegacyReport[] =>
	reports.filter((r) => r.status === 'unlocked');

/** The most rows a receiver can have, as the rules say. */
export const MAX_ROWS = 100;
