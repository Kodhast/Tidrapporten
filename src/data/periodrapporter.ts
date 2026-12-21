// The receivers on the top level and their reports per period (ADR 0024): following them, saving
// a draft, sending and unlocking. A draft is a plain write, so a changed cell is kept offline and
// synced later. Sending and unlocking run as a transaction, which fails offline instead of being
// queued, checks that the period shares no day with another sent one and logs every locked change.
import {
	collection,
	deleteDoc,
	onSnapshot,
	query,
	runTransaction,
	setDoc,
	updateDoc,
	where,
	type Firestore,
	type Transaction
} from 'firebase/firestore';
import { periodReportId } from '../domain/periodforslag.ts';
import { isClosed, overlapCandidates, overlappingClosed } from '../domain/rapportperiod.ts';
import type { Id, IsoDate, Receiver, Report } from '../domain/types.ts';
import { receiverCodec, reportCodec } from './dokument.ts';
import { createMeta, updateMeta } from './kodning.ts';
import { latestReason } from './reports.ts';
import {
	LockedChangeError,
	allowedReportChange,
	userDoc,
	userPath,
	writeReport
} from './skrivning.ts';

export const scopedReceiversPath = 'receivers';

/**
 * Saves a receiver: creates it, or updates it so that createdAt stays. A transaction, as every
 * setting, so it fails offline. The scope of a stored receiver never changes (the rules refuse it).
 * Fails with ReceiverChangedError when the receiver is no longer as `before`.
 */
export const saveScopedReceiver = (
	db: Firestore,
	uid: Id,
	before: Receiver | null,
	after: Receiver
): Promise<void> =>
	runTransaction(db, async (tx) => (await readScopedReceiver(db, uid, tx, { before, after }))());

/** A receiver as it was (null for a new one) and as it is to be saved. */
export interface ReceiverChange {
	before: Receiver | null;
	after: Receiver;
}

/** Thrown when a receiver was changed elsewhere after the view that saves it read it. */
export class ReceiverChangedError extends Error {}

/** JSON with the keys of every map in order, so that two equal values give the same text. */
const stable = (value: unknown): string =>
	JSON.stringify(value, (_, v: unknown) =>
		v && typeof v === 'object' && !Array.isArray(v)
			? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1)))
			: v
	);

/**
 * Reads a receiver in a transaction and gives the write of the change, so that it can be saved
 * with what its rows are for: a transaction reads everything before it writes. The whole receiver
 * is written, so a receiver that is no longer as the view saw it (`before`; another device
 * changed its rows meanwhile) is not written over: ReceiverChangedError is thrown, and the view
 * shows the new rows when the save has failed.
 */
export const readScopedReceiver = async (
	db: Firestore,
	uid: Id,
	tx: Transaction,
	{ before, after }: ReceiverChange
): Promise<() => void> => {
	const ref = userDoc(db, uid, userPath(scopedReceiversPath, after.id));
	const snapshot = await tx.get(ref);
	const stored = snapshot.exists() ? receiverCodec.fromData(after.id, snapshot.data()) : null;
	if (stable(stored) !== stable(before)) {
		throw new ReceiverChangedError(`Receiver ${after.id} was changed elsewhere`);
	}
	const data = receiverCodec.toData(after);
	return () => {
		if (stored) tx.update(ref, { ...data, ...updateMeta() });
		else tx.set(ref, { ...data, ...createMeta() });
	};
};

/**
 * Follows the reports per period that end on `from` or later. The reports per week from before
 * ADR 0024 have no end and are left out.
 */
export const watchPeriodReports = (
	db: Firestore,
	uid: Id,
	from: IsoDate,
	onChange: (reports: Report[]) => void,
	onError?: () => void
) =>
	onSnapshot(
		query(collection(db, 'users', uid, 'reports'), where('to', '>=', from)),
		(snapshot) => onChange(snapshot.docs.map((d) => reportCodec.fromData(d.id, d.data()))),
		onError
	);

const reportRef = (db: Firestore, uid: Id, id: Id) => userDoc(db, uid, userPath('reports', id));

/**
 * Saves a draft: the period's end, the mode and the cells changed by hand. `stored` says whether
 * the device has seen the draft stored, so that createdAt stays; the rules refuse a draft written
 * over a report another device has sent meanwhile.
 */
export const saveDraft = (
	db: Firestore,
	uid: Id,
	draft: Report,
	stored: boolean
): Promise<void> => {
	if (draft.status !== 'draft') throw new Error('Only a draft is saved as a draft');
	const ref = reportRef(db, uid, draft.id);
	const data = reportCodec.toData(draft);
	const update = () => updateDoc(ref, { ...data, ...updateMeta() });
	if (stored) return update();
	// Another device may have stored the draft before this one saw it: the rules then refuse the
	// write as a create, since createdAt must stay, and it is written again as a change.
	return setDoc(ref, { ...data, ...createMeta() }).catch((error: unknown) => {
		if ((error as { code?: string }).code !== 'permission-denied') throw error;
		return update();
	});
};

/** Deletes a draft, so that the period follows the suggestion again; the rules refuse a sent report. */
export const deleteDraft = (db: Firestore, uid: Id, id: Id): Promise<void> =>
	deleteDoc(reportRef(db, uid, id));

/** Thrown when the period shares a day with another report the receiver has been sent. */
export class PeriodTakenError extends Error {}

/**
 * Saves a report in a transaction: sends it, unlocks it or changes an unlocked one. A locked change
 * (unlock, change of an unlocked report, sending it again) needs a reason and writes a new log
 * entry that the report's `lastChangeId` points to. A report that is sent must not share a day
 * with another sent or unlocked report to the same receiver: the reports that could are read in
 * the transaction, and PeriodTakenError is thrown when one does.
 */
export const savePeriodReport = (
	db: Firestore,
	uid: Id,
	after: Report,
	reason = ''
): Promise<Report> =>
	runTransaction(db, async (tx) => {
		const id = periodReportId(after.receiverId, after.from);
		const ref = reportRef(db, uid, id);
		const snap = await tx.get(ref);
		const before = snap.exists() ? reportCodec.fromData(id, snap.data()) : null;
		const change = allowedReportChange(id, before, after, reason);
		// A closed report keeps its period (the rules say the same).
		if (before && isClosed(before) && before.to !== after.to) {
			throw new LockedChangeError('A sent period keeps its end');
		}
		if (after.status === 'sent') {
			// A document with such an id is a report per period: the rules bind the id to the format.
			const others = (
				await Promise.all(
					overlapCandidates(after).map((from) =>
						tx.get(reportRef(db, uid, periodReportId(after.receiverId, from)))
					)
				)
			).flatMap((other) => (other.exists() ? [reportCodec.fromData(other.id, other.data())] : []));
			if (overlappingClosed(others, after.receiverId, after).length > 0)
				throw new PeriodTakenError(`The period of ${id} is already sent in part`);
		}
		return writeReport(db, uid, tx, reportCodec, before, { ...after, id }, change, reason, {
			week: null,
			from: after.from,
			to: after.to
		});
	});

/**
 * Marks a report as sent, which locks its days. `before` is the stored report: sending an
 * unlocked one again is a locked change, logged with the unlock's reason.
 */
export const sendPeriodReport = async (
	db: Firestore,
	uid: Id,
	report: Report,
	before: Report | null
): Promise<Report> => {
	const reason =
		before?.status === 'unlocked' ? await latestReason(db, uid, before.lastChangeId) : '';
	return savePeriodReport(db, uid, { ...report, status: 'sent' }, reason);
};

/** Unlocks a sent report with a reason; the log entry goes in the same transaction. */
export const unlockPeriodReport = (
	db: Firestore,
	uid: Id,
	report: Report,
	reason: string
): Promise<Report> => savePeriodReport(db, uid, { ...report, status: 'unlocked' }, reason);
