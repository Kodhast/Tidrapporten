// The settings of a receiver on the top level (ADR 0024): the rows of its time report, and which
// time codes and absence types land on each row.
import { cleanMapping, INTERNAL_NAME } from './installningar.ts';
import { inScope, scopeAssignments } from './periodforslag.ts';
import type {
	AbsenceType,
	Assignment,
	Id,
	IsoDate,
	Receiver,
	ReceiverCode,
	ReceiverScope,
	SuggestionMode,
	TimeCode
} from './types.ts';

/** Something whose time can land on a row: a time code or an absence type. */
export interface RowSource {
	id: Id;
	name: string;
	/** The assignment's name for a code; null for an absence type. */
	assignment: string | null;
	/** The assignment's id for a code; null for an absence type. */
	assignmentId: Id | null;
	absence: boolean;
}

export const ABSENCE_GROUP = 'Frånvaro';

/** A source's name with where it comes from, as the rows list it: "Uppdrag A · Utveckling". */
export const sourceLabel = (source: RowSource): string =>
	source.assignment === null || source.assignment === INTERNAL_NAME
		? source.name
		: `${source.assignment} · ${source.name}`;

/**
 * What the receiver's rows can take: the codes of the assignments in its scope, in the
 * assignments' and the codes' order, and then the absence types. Archived assignments, codes and
 * absence types are left out.
 */
export const rowSources = (
	scope: ReceiverScope,
	assignments: readonly Assignment[],
	codes: Readonly<Record<Id, readonly TimeCode[]>>,
	absenceTypes: readonly AbsenceType[]
): RowSource[] => [
	...scopeAssignments(scope, assignments)
		.filter((a) => !a.archived)
		.flatMap((a) =>
			[...(codes[a.id] ?? [])]
				.filter((c) => !c.archived)
				.sort((x, y) => x.order - y.order)
				.map((c) => ({
					id: c.id,
					name: c.name,
					assignment: a.name,
					assignmentId: a.id,
					absence: false
				}))
		),
	...[...absenceTypes]
		.filter((t) => !t.archived)
		.sort((x, y) => x.order - y.order)
		.map((t) => ({ id: t.id, name: t.name, assignment: null, assignmentId: null, absence: true }))
];

/** The row a source lands on; undefined when it has none, or one the receiver no longer has. */
export const rowOf = (
	receiver: Pick<Receiver, 'rows' | 'mapping'>,
	sourceId: Id
): ReceiverCode | undefined => receiver.rows.find((row) => row.id === receiver.mapping[sourceId]);

/** The sources that land on a row, in the sources' order. */
export const sourcesOfRow = (
	receiver: Pick<Receiver, 'mapping'>,
	rowId: Id,
	sources: readonly RowSource[]
): RowSource[] => sources.filter((s) => receiver.mapping[s.id] === rowId);

/**
 * The sources without a row, whose time would be left out of the report: every time code, and at
 * the employer every absence type too. Other receivers get absence only when it is given a row.
 */
export const unmappedSources = (receiver: Receiver, sources: readonly RowSource[]): RowSource[] =>
	sources.filter(
		(s) => (!s.absence || receiver.scope.kind === 'employer') && rowOf(receiver, s.id) === undefined
	);

/**
 * The receiver with a row added or renamed, and with exactly `sourceIds` landing on it: a source
 * moved here leaves the row it had, and one taken away has no row.
 */
export const withRow = (
	receiver: Receiver,
	row: ReceiverCode,
	sourceIds: readonly Id[]
): Receiver => {
	const known = receiver.rows.some((r) => r.id === row.id);
	const mapping = Object.fromEntries(
		Object.entries(receiver.mapping).filter(([, rowId]) => rowId !== row.id)
	);
	for (const id of sourceIds) mapping[id] = row.id;
	return {
		...receiver,
		rows: known ? receiver.rows.map((r) => (r.id === row.id ? row : r)) : [...receiver.rows, row],
		mapping
	};
};

/** The receiver without the row; what landed on it has no row. */
export const withoutRow = (receiver: Receiver, rowId: Id): Receiver => {
	const rows = receiver.rows.filter((r) => r.id !== rowId);
	return { ...receiver, rows, mapping: cleanMapping(receiver.mapping, rows) };
};

/** The receiver with the source on the row, or on none (`rowId` null). */
export const withSourceOn = (receiver: Receiver, sourceId: Id, rowId: Id | null): Receiver => {
	const mapping = { ...receiver.mapping };
	if (rowId === null) delete mapping[sourceId];
	else mapping[sourceId] = rowId;
	return { ...receiver, mapping };
};

/** The receiver with its rows in the order of `rowIds`. */
export const withRowOrder = (receiver: Receiver, rowIds: readonly Id[]): Receiver => ({
	...receiver,
	rows: rowIds.flatMap((id) => receiver.rows.filter((r) => r.id === id))
});

/**
 * The receiver with a row of its own for a new time code, so that its time is reported from the
 * start: named by the assignment and the code, or by the code alone for an internal one. A code
 * that already has a row keeps it.
 */
export const withRowForCode = (
	receiver: Receiver,
	code: Pick<TimeCode, 'id' | 'name'>,
	assignment: Pick<Assignment, 'name' | 'internal'>,
	rowId: Id
): Receiver =>
	rowOf(receiver, code.id)
		? receiver
		: withRow(
				receiver,
				{
					id: rowId,
					name: (assignment.internal ? code.name : `${assignment.name} – ${code.name}`).slice(
						0,
						100
					)
				},
				[code.id]
			);

/**
 * The receiver after a code is saved in the settings: on the row chosen for it (`choice`; '' is
 * no row, undefined is untouched), and a new code that got no row at the employer gets one of its
 * own. Other receivers report a code only when a row is chosen.
 */
export const withCodePlaced = (
	receiver: Receiver,
	code: Pick<TimeCode, 'id' | 'name'>,
	assignment: Pick<Assignment, 'name' | 'internal'>,
	choice: Id | '' | undefined,
	isNew: boolean,
	rowId: Id
): Receiver => {
	const placed = choice === undefined ? receiver : withSourceOn(receiver, code.id, choice || null);
	return isNew && receiver.scope.kind === 'employer'
		? withRowForCode(placed, code, assignment, rowId)
		: placed;
};

/** The receivers that get the assignment's time, the employer's first, then in their order. */
export const receiversOfAssignment = (
	receivers: readonly Receiver[],
	assignment: Pick<Assignment, 'id' | 'employerId' | 'customerId'>
): Receiver[] =>
	receivers
		.filter((r) => !r.archived && inScope(r.scope, assignment))
		.sort(
			(a, b) =>
				Number(b.scope.kind === 'employer') - Number(a.scope.kind === 'employer') ||
				a.order - b.order
		);

/** The receiver of the scope: the one that is not archived, else an archived one to restore. */
export const receiverOf = (
	receivers: readonly Receiver[],
	scope: ReceiverScope
): Receiver | undefined => {
	const own = receivers.filter((r) => r.scope.kind === scope.kind && r.scope.id === scope.id);
	return own.find((r) => !r.archived) ?? own[0];
};

/**
 * A new receiver without rows. The employer's report breaks at the end of the month by default,
 * the others' do not (ADR 0024). Its first period begins on `firstFrom`: the Monday of the week
 * it is made in, unless something is reported for that week already.
 */
export const newReceiver = (
	id: Id,
	scope: ReceiverScope,
	name: string,
	suggestionMode: SuggestionMode,
	order: number,
	firstFrom: IsoDate
): Receiver => ({
	id,
	name,
	scope,
	suggestionMode,
	rows: [],
	mapping: {},
	breakAtMonthEnd: scope.kind === 'employer',
	firstFrom,
	archived: false,
	order
});

/** Whether the account has receivers on the top level: its settings and reports are per receiver. */
export const usesReceivers = (receivers: readonly Receiver[]): boolean =>
	receivers.some((r) => !r.archived);
