// Reading and writing the settings (issue 17): assignments with their codes and receivers,
// absence types and free days. Every write is a transaction, which needs the server and fails
// offline instead of being queued (ADR 0012), and the changes that alter the flex of weeks
// already counted write a new changeLog entry in the same transaction (ADR 0016).
import {
	collection,
	doc,
	onSnapshot,
	runTransaction,
	type DocumentData,
	type Firestore,
	type Transaction
} from 'firebase/firestore';
import {
	assignmentChangeIsLogged,
	DEFAULT_ABSENCE_TYPES,
	employmentChangeIsLogged,
	internalFollowing
} from '../domain/installningar.ts';
import type {
	AbsenceType,
	Assignment,
	ChangeAction,
	Customer,
	Employer,
	FreeDay,
	Id,
	LegacyReceiver,
	Receiver,
	TimeCode
} from '../domain/types.ts';
import {
	absenceTypeCodec,
	assignmentCodec,
	codeCodec,
	customerCodec,
	employerCodec,
	freeDayCodec,
	legacyReceiverCodec,
	receiverCodec,
	type Codec
} from './dokument.ts';
import { createMeta, updateMeta } from './kodning.ts';
import { readScopedReceiver, scopedReceiversPath, type ReceiverChange } from './periodrapporter.ts';
import { logData, userDoc, userPath } from './skrivning.ts';

/** Follows a collection below the user; `parentId` is the assignment for codes and receivers. */
export const watchCollection = <T>(
	db: Firestore,
	uid: Id,
	path: string,
	codec: Codec<T>,
	onChange: (values: T[]) => void,
	parentId?: Id,
	onError?: () => void
) =>
	onSnapshot(
		collection(db, 'users', uid, path),
		(snapshot) => onChange(snapshot.docs.map((d) => codec.fromData(d.id, d.data(), parentId))),
		onError
	);

export const assignmentsPath = 'assignments';
export const codesPath = (assignmentId: Id) => userPath('assignments', assignmentId, 'codes');
export const receiversPath = (assignmentId: Id) =>
	userPath('assignments', assignmentId, 'receivers');
export const absenceTypesPath = 'absenceTypes';
export const employersPath = 'employers';
export const customersPath = 'customers';
export const freeDaysPath = 'freeDays';
export const sickLeavesPath = 'sickLeaves';

/**
 * Writes one document in the transaction: creates it, or updates it so that createdAt stays.
 * With `logged` a new changeLog entry with the document before and after goes along, and the
 * document's lastChangeId names it (ADR 0016); the reason is empty.
 */
const write = (
	db: Firestore,
	uid: Id,
	tx: Transaction,
	path: string,
	before: DocumentData | null,
	after: DocumentData,
	logged: boolean
) => {
	const ref = userDoc(db, uid, path);
	let data = after;
	if (logged) {
		const logRef = doc(collection(db, 'users', uid, 'changeLog'));
		data = { ...after, lastChangeId: logRef.id };
		tx.set(
			logRef,
			logData({
				path,
				action: before ? 'update' : 'create',
				week: null,
				before,
				after: data,
				reason: ''
			})
		);
	}
	if (before) tx.update(ref, { ...data, ...updateMeta() });
	else tx.set(ref, { ...data, ...createMeta() });
};

export interface CodeChange {
	before: TimeCode | null;
	after: TimeCode;
}

/** Reads the receivers of the changes in a transaction; gives the write of them all. */
const readScopedReceivers = async (
	db: Firestore,
	uid: Id,
	tx: Transaction,
	changes: readonly ReceiverChange[]
): Promise<() => void> => {
	const writes = await Promise.all(changes.map((c) => readScopedReceiver(db, uid, tx, c)));
	return () => writes.forEach((write) => write());
};

/**
 * Saves an assignment and its codes together, the rows the codes land on at the receivers on the
 * top level (ADR 0024), and the receivers a new assignment starts with
 * (ADR 0019). A change of the start, end, opening balance or terms is logged (ADR 0016), and so
 * is each new receiver, which may take position 1; a new assignment and the codes are not.
 */
export const saveAssignment = (
	db: Firestore,
	uid: Id,
	before: Assignment | null,
	after: Assignment,
	codes: readonly CodeChange[] = [],
	receivers: readonly LegacyReceiver[] = [],
	scoped: readonly ReceiverChange[] = []
): Promise<void> =>
	runTransaction(db, async (tx) => {
		// The rows the codes land on at the receivers on the top level (ADR 0024).
		const writeRows = await readScopedReceivers(db, uid, tx, scoped);
		writeAssignment(db, uid, tx, before, after, codes, receivers);
		writeRows();
	});

/**
 * Saves one of an employer's internal codes (ADR 0024). The internal assignment is created with
 * the first code; whether it exists is read in the transaction, so that a device that has not
 * seen another device create it does not try to create it again.
 */
export const saveInternalCode = (
	db: Firestore,
	uid: Id,
	internal: Assignment,
	change: CodeChange,
	scoped: readonly ReceiverChange[] = []
): Promise<void> =>
	runTransaction(db, async (tx) => {
		const path = userPath(assignmentsPath, internal.id);
		const [writeRows, existing] = await Promise.all([
			readScopedReceivers(db, uid, tx, scoped),
			tx.get(userDoc(db, uid, path))
		]);
		if (!existing.exists()) {
			write(db, uid, tx, path, null, assignmentCodec.toData(internal), false);
		}
		const after = { ...change.after, assignmentId: internal.id };
		write(
			db,
			uid,
			tx,
			userPath(codesPath(internal.id), after.id),
			change.before && codeCodec.toData(change.before),
			codeCodec.toData(after),
			false
		);
		writeRows();
	});

/**
 * The start at first use (issue 64): the employer, its internal assignment and codes, the
 * customer, a new assignment, its codes and the receivers of the reports (ADR 0024), in one
 * transaction, so that nothing is saved unless everything is.
 */
export const saveFirstAssignment = (
	db: Firestore,
	uid: Id,
	docs: {
		employer: Employer;
		customer: Customer | null;
		assignment: Assignment;
		codes: readonly TimeCode[];
		internal: { assignment: Assignment; codes: readonly TimeCode[] };
		receivers: readonly Receiver[];
	}
): Promise<void> =>
	runTransaction(db, async (tx) => {
		const { employer, customer, assignment, internal } = docs;
		write(
			db,
			uid,
			tx,
			userPath(employersPath, employer.id),
			null,
			employerCodec.toData(employer),
			false
		);
		if (customer) {
			write(
				db,
				uid,
				tx,
				userPath(customersPath, customer.id),
				null,
				customerCodec.toData(customer),
				false
			);
		}
		for (const [one, codes] of [
			[assignment, docs.codes],
			[internal.assignment, internal.codes]
		] as const) {
			writeAssignment(
				db,
				uid,
				tx,
				null,
				one,
				codes.map((after) => ({ before: null, after })),
				[]
			);
		}
		for (const receiver of docs.receivers) {
			write(
				db,
				uid,
				tx,
				userPath(scopedReceiversPath, receiver.id),
				null,
				receiverCodec.toData(receiver),
				false
			);
		}
	});

const writeAssignment = (
	db: Firestore,
	uid: Id,
	tx: Transaction,
	before: Assignment | null,
	after: Assignment,
	codes: readonly CodeChange[],
	receivers: readonly LegacyReceiver[]
) => {
	write(
		db,
		uid,
		tx,
		userPath(assignmentsPath, after.id),
		before && assignmentCodec.toData(before),
		assignmentCodec.toData(after),
		assignmentChangeIsLogged(before, after)
	);
	for (const code of codes) {
		write(
			db,
			uid,
			tx,
			userPath(codesPath(after.id), code.after.id),
			code.before && codeCodec.toData(code.before),
			codeCodec.toData(code.after),
			false
		);
	}
	for (const receiver of receivers) {
		write(
			db,
			uid,
			tx,
			userPath(receiversPath(after.id), receiver.id),
			null,
			legacyReceiverCodec.toData(receiver),
			true
		);
	}
};

/**
 * Saves an employer (ADR 0019). Its name is copied to receivers, so a new name is not logged; a
 * change of the employment's periods, end or opening balance alters its flex and is (ADR 0021).
 * Its internal assignment (ADR 0024) follows the employment's start, end and archiving in the
 * same transaction, and `scoped` is the receiver a new employer gets in an account that has
 * receivers on the top level.
 */
export const saveEmployer = (
	db: Firestore,
	uid: Id,
	before: Employer | null,
	after: Employer,
	internal: Assignment | null = null,
	scoped: readonly ReceiverChange[] = []
): Promise<void> =>
	runTransaction(db, async (tx) => {
		const writeReceivers = await readScopedReceivers(db, uid, tx, scoped);
		writeReceivers();
		if (internal) {
			const following = internalFollowing(internal, after);
			if (JSON.stringify(following) !== JSON.stringify(internal)) {
				writeAssignment(db, uid, tx, internal, following, [], []);
			}
		}
		write(
			db,
			uid,
			tx,
			userPath(employersPath, after.id),
			before && employerCodec.toData(before),
			employerCodec.toData(after),
			employmentChangeIsLogged(before, after)
		);
	});

/** Saves a customer (ADR 0019), like an employer. */
export const saveCustomer = (
	db: Firestore,
	uid: Id,
	before: Customer | null,
	after: Customer
): Promise<void> =>
	runTransaction(db, async (tx) => {
		write(
			db,
			uid,
			tx,
			userPath(customersPath, after.id),
			before && customerCodec.toData(before),
			customerCodec.toData(after),
			false
		);
	});

/** Saves a receiver. A new one, or a moved one, may change who counts for flex: logged. */
export const saveReceiver = (
	db: Firestore,
	uid: Id,
	before: LegacyReceiver | null,
	after: LegacyReceiver
): Promise<void> =>
	runTransaction(db, async (tx) => {
		write(
			db,
			uid,
			tx,
			userPath(receiversPath(after.assignmentId), after.id),
			before && legacyReceiverCodec.toData(before),
			legacyReceiverCodec.toData(after),
			before === null || before.position !== after.position
		);
	});

/** Saves an absence type; a changed counting is logged. */
export const saveAbsenceType = (
	db: Firestore,
	uid: Id,
	before: AbsenceType | null,
	after: AbsenceType
): Promise<void> =>
	runTransaction(db, async (tx) => {
		write(
			db,
			uid,
			tx,
			userPath(absenceTypesPath, after.id),
			before && absenceTypeCodec.toData(before),
			absenceTypeCodec.toData(after),
			before !== null && before.counting !== after.counting
		);
	});

/**
 * Creates, changes or removes (`after` null) a free day; every change is logged. A changed date
 * is a removal and a new day. The rules cannot tie a removal to a log entry, so the app writes
 * that entry itself (ADR 0016).
 */
export const saveFreeDay = (
	db: Firestore,
	uid: Id,
	before: FreeDay | null,
	after: FreeDay | null
): Promise<void> =>
	runTransaction(db, async (tx) => {
		const moved = before !== null && after !== null && before.date !== after.date;
		if (before && (after === null || moved)) {
			const path = userPath(freeDaysPath, before.date);
			tx.delete(userDoc(db, uid, path));
			tx.set(
				doc(collection(db, 'users', uid, 'changeLog')),
				logData({
					path,
					action: 'delete' satisfies ChangeAction,
					week: null,
					before: freeDayCodec.toData(before),
					after: null,
					reason: ''
				})
			);
		}
		if (after) {
			write(
				db,
				uid,
				tx,
				userPath(freeDaysPath, after.date),
				moved || !before ? null : freeDayCodec.toData(before),
				freeDayCodec.toData(after),
				true
			);
		}
	});

/**
 * Creates the default absence types in an account that has none of them, by their fixed ids, so
 * that the first sign-in on two devices gives one set. With any of them left nothing is written:
 * a missing one is one the owner deleted (issue 219).
 */
export const ensureDefaultAbsenceTypes = (db: Firestore, uid: Id): Promise<number> =>
	runTransaction(db, async (tx) => {
		const refs = DEFAULT_ABSENCE_TYPES.map((t) =>
			userDoc(db, uid, userPath(absenceTypesPath, t.id))
		);
		const snapshots = await Promise.all(refs.map((ref) => tx.get(ref)));
		if (snapshots.some((snapshot) => snapshot.exists())) return 0;
		refs.forEach((ref, i) =>
			tx.set(ref, { ...absenceTypeCodec.toData(DEFAULT_ABSENCE_TYPES[i]!), ...createMeta() })
		);
		return refs.length;
	});
