// Writes that must follow the locking rules (ADR 0012): reports with a log entry in the same
// transaction, entries with a log entry when their week is sent, and the timer.
import {
	collection,
	deleteDoc,
	doc,
	runTransaction,
	serverTimestamp,
	setDoc,
	writeBatch,
	type DocumentData,
	type DocumentReference,
	type Transaction,
	type WriteBatch,
	type Firestore
} from 'firebase/firestore';
import { entryChange, reportChange } from '../domain/lasning.ts';
import { dateOf } from '../domain/tid.ts';
import {
	openPauseFrom,
	stopsWithoutEntry,
	timerEnd,
	timerEntry,
	type Pause
} from '../domain/timer.ts';
import type {
	ChangeAction,
	Entry,
	Id,
	IsoDate,
	IsoWeek,
	PauseKind,
	Report,
	Timer,
	UtcMillis
} from '../domain/types.ts';
import { entryCodec, reportCodec, timerCodec } from './dokument.ts';
import { createMeta, updateMeta } from './kodning.ts';

/** The document path below the user, as the log stores it: `reports/a1_r1_2026-W48`. */
export const userPath = (...segments: string[]): string => segments.join('/');

export const userDoc = (db: Firestore, uid: Id, path: string) => doc(db, 'users', uid, path);

export class LockedChangeError extends Error {}

export interface LogInput {
	path: string;
	action: ChangeAction;
	week: IsoWeek | null;
	before: DocumentData | null;
	after: DocumentData | null;
	reason: string;
}

/** A new changeLog document; the rules require `at` to be the server time and `by` to be app. */
export const logData = (input: LogInput): DocumentData => ({
	...input,
	at: serverTimestamp(),
	by: 'app',
	...createMeta()
});

/** The stored report; when it is sent, the rules require the snapshot's time to be the server's. */
const reportData = (report: Report, action: ChangeAction): DocumentData => {
	const data = reportCodec.toData(report);
	return action === 'send'
		? { ...data, snapshot: { ...data.snapshot, sentAt: serverTimestamp() } }
		: data;
};

/**
 * Saves a report: creates it, changes it, sends it, unlocks it or deletes a draft (`after`
 * null). Runs as a transaction, so it fails offline instead of being queued. A locked change
 * (unlock, change of an unlocked report, sending it again) needs a reason and writes a new log
 * entry that the report's `lastChangeId` points to; the rules refuse it otherwise.
 */
export const saveReport = async (
	db: Firestore,
	uid: Id,
	id: Id,
	after: Report | null,
	reason = ''
): Promise<Report | null> =>
	runTransaction(db, async (tx) => {
		const ref = userDoc(db, uid, userPath('reports', id));
		const snap = await tx.get(ref);
		const before = snap.exists() ? reportCodec.fromData(id, snap.data()) : null;
		const change = reportChange(before, after);
		if (!change.allowed) throw new LockedChangeError(`Report ${id} cannot change like that`);
		if (change.locked && reason.trim() === '') {
			throw new LockedChangeError('A locked change needs a reason');
		}
		if (after === null) {
			tx.delete(ref);
			return null;
		}
		// An unlock keeps the stored snapshot, whose time the server set.
		let saved: Report =
			change.action === 'unlock' ? { ...after, id, snapshot: before!.snapshot } : { ...after, id };
		if (change.locked) {
			const logRef = doc(collection(db, 'users', uid, 'changeLog'));
			saved = { ...saved, lastChangeId: logRef.id };
			tx.set(
				logRef,
				logData({
					path: userPath('reports', id),
					action: change.action,
					week: after.week,
					before: before && reportCodec.toData(before),
					after: reportCodec.toData(saved),
					reason
				})
			);
		}
		if (change.action === 'unlock') {
			// The rules let an unlock change only these fields, so the stored report is not
			// rewritten from the decoded copy. The stored document must still pass the report
			// validator, so a schema change needs a migration before old reports can be unlocked.
			tx.update(ref, {
				status: saved.status,
				lastChangeId: saved.lastChangeId,
				updatedAt: serverTimestamp()
			});
		} else if (before) {
			tx.update(ref, { ...reportData(saved, change.action), ...updateMeta() });
		} else {
			tx.set(ref, { ...reportData(saved, change.action), ...createMeta() });
		}
		return saved;
	});

/**
 * Creates, changes or deletes an entry (`after` null). When the entry falls in a sent week a log
 * entry with before and after goes in the same batch; the reason may be empty. The rules do not
 * check this (ADR 0012), and a batch is queued offline, so the caller must not offer a
 * correction in a sent week while offline.
 */
export const saveEntry = async (
	db: Firestore,
	uid: Id,
	before: Entry | null,
	after: Entry | null,
	reports: readonly Report[],
	reason = ''
): Promise<void> => {
	const batch = writeBatch(db);
	writeEntry(db, uid, batch, before, after, reports, reason);
	await batch.commit();
};

/**
 * Several entry changes in one batch, each with its log entry in a sent week (issue 117: an
 * overlap that is fixed changes the other interval with the one saved). As saveEntry, the caller
 * must not offer it in a sent week while offline.
 */
export const saveEntries = async (
	db: Firestore,
	uid: Id,
	changes: readonly (readonly [Entry | null, Entry | null])[],
	reports: readonly Report[],
	reason = ''
): Promise<void> => {
	const batch = writeBatch(db);
	for (const [before, after] of changes) writeEntry(db, uid, batch, before, after, reports, reason);
	await batch.commit();
};

/** What a batch and a transaction both do, so that a change can go into either. */
interface Writes {
	set(ref: DocumentReference, data: DocumentData): unknown;
	update(ref: DocumentReference, data: DocumentData): unknown;
	delete(ref: DocumentReference): unknown;
}

/** Puts an entry's change, and its log entry in a sent week, into the batch or transaction. */
const writeEntry = (
	db: Firestore,
	uid: Id,
	writes: Writes,
	before: Entry | null,
	after: Entry | null,
	reports: readonly Report[],
	reason = ''
): void => {
	const id = after?.id ?? before?.id;
	if (!id) throw new Error('An entry change needs an entry');
	if (before && after && before.id !== after.id) throw new Error('An entry keeps its id');
	const ref = userDoc(db, uid, userPath('entries', id));
	if (after === null) writes.delete(ref);
	else if (before === null) writes.set(ref, { ...entryCodec.toData(after), ...createMeta() });
	else writes.update(ref, { ...entryCodec.toData(after), ...updateMeta() });
	const change = entryChange(before, after, reports);
	if (change.logged) {
		writes.set(
			doc(collection(db, 'users', uid, 'changeLog')),
			logData({
				path: userPath('entries', id),
				action: change.action,
				week: change.week,
				before: before && entryCodec.toData(before),
				after: after && entryCodec.toData(after),
				reason
			})
		);
	}
};

/**
 * Creates several entries in one batch, as the standard day does (issue 24). The caller offers
 * this only outside sent weeks, so nothing is logged.
 */
export const addEntries = async (
	db: Firestore,
	uid: Id,
	entries: readonly Entry[],
	/** A day to mark as paused in the same batch (issue 104: the standard day's pauses). */
	pauseDate?: IsoDate
): Promise<void> => {
	const batch = writeBatch(db);
	for (const entry of entries) {
		batch.set(userDoc(db, uid, userPath('entries', entry.id)), {
			...entryCodec.toData(entry),
			...createMeta()
		});
	}
	if (pauseDate) batch.set(userDoc(db, uid, userPath('pauses', pauseDate)), createMeta());
	await batch.commit();
};

/**
 * The id of the entry a stopped timer becomes. Two devices stopping the same timer give the same
 * id; the second write is refused by the rules (it would change createdAt), so one entry remains
 * and the second device gets permission-denied.
 */
export const timerEntryId = (timer: Timer): Id => timerEntry(timer, timer.start).id;

/** Adds the stopped timer's entry to the batch, with a log entry when its week is sent. */
const addTimerEntry = (
	db: Firestore,
	uid: Id,
	batch: WriteBatch,
	timer: Timer,
	end: UtcMillis,
	reports: readonly Report[],
	note = ''
): Entry => {
	const entry = timerEntry(timer, end, note);
	batch.set(userDoc(db, uid, userPath('entries', entry.id)), {
		...entryCodec.toData(entry),
		...createMeta()
	});
	const change = entryChange(null, entry, reports);
	if (change.logged) {
		batch.set(
			doc(collection(db, 'users', uid, 'changeLog')),
			logData({
				path: userPath('entries', entry.id),
				action: 'create',
				week: change.week,
				before: null,
				after: entryCodec.toData(entry),
				reason: ''
			})
		);
	}
	return entry;
};

const timerPath = userPath('state', 'timer');

const MINUTE = 60_000;

/**
 * Starts the timer. A plain write, so it works offline and syncs later. When another device has
 * already started one, the rules refuse it (it would change createdAt), so a running timer is
 * never replaced.
 */
export const startTimer = (db: Firestore, uid: Id, timer: Timer): Promise<void> =>
	setDoc(userDoc(db, uid, timerPath), { ...timerCodec.toData(timer), ...createMeta() });

/**
 * Writes the timer's entry and empties `state/timer` in one batch, with a log entry when the
 * week is sent. The end is clamped as `timerEntry` says.
 */
export const stopTimer = async (
	db: Firestore,
	uid: Id,
	timer: Timer,
	end: UtcMillis,
	reports: readonly Report[] = [],
	note = ''
): Promise<Entry> => {
	const batch = writeBatch(db);
	const entry = addTimerEntry(db, uid, batch, timer, end, reports, note);
	batch.delete(userDoc(db, uid, timerPath));
	await batch.commit();
	return entry;
};

/**
 * Stops a timer in a pause (issue 95): the interval before the pause is already written, so the
 * timer is only emptied. The rules allow it only while the stored start is still ahead, so a
 * timer another device has taken out of the pause is not removed without its entry. A stop
 * queued offline can still remove a later pause from another device; the time before that
 * pause is written by then.
 */
export const stopPausedTimer = (db: Firestore, uid: Id): Promise<void> =>
	deleteDoc(userDoc(db, uid, timerPath));

/**
 * Puts a pause on the running timer (issue 95), in one batch: the entry so far ends where the
 * pause begins, the timer starts again with the same code where it ends (which may be ahead), and
 * the day is marked as paused, so that the gap does not warn (ADR 0012: one mark per day). A mark
 * that is there already is left as it is (`marked`): the rules keep its createdAt. The caller has
 * checked that the pause begins at least a minute after the timer's start.
 */
export const pauseTimer = async (
	db: Firestore,
	uid: Id,
	timer: Timer,
	pause: Pause,
	reports: readonly Report[] = [],
	marked = false
): Promise<Timer> => {
	const batch = writeBatch(db);
	addTimerEntry(db, uid, batch, timer, pause.from, reports);
	const next: Timer = { ...timer, start: pause.until };
	batch.update(userDoc(db, uid, timerPath), { ...timerCodec.toData(next), ...updateMeta() });
	if (!marked) batch.set(userDoc(db, uid, userPath('pauses', dateOf(pause.from))), createMeta());
	await batch.commit();
	return next;
};

/**
 * Changes the running timer's code: the entry so far is written and the timer goes on with the
 * new code from the entry's end, in one batch, so that the two intervals meet. Within the first
 * minute there is nothing to write yet (an entry is at least a minute), so the code changes in
 * place and the start stays, as it does in a pause. If another device stopped or changed the timer first, the rules
 * refuse the whole batch.
 */
export const switchTimer = async (
	db: Firestore,
	uid: Id,
	timer: Timer,
	next: Pick<Timer, 'assignmentId' | 'subject'>,
	at: UtcMillis,
	reports: readonly Report[] = []
): Promise<Timer> => {
	const batch = writeBatch(db);
	// In a pause, and within the first minute, the code changes in place and the pause stays.
	let nextTimer: Timer = { ...timer, ...next };
	if (!stopsWithoutEntry(timer, at) && at >= timer.start + MINUTE) {
		addTimerEntry(db, uid, batch, timer, at, reports);
		nextTimer = { ...next, start: timerEnd(timer, at) };
	}
	batch.update(userDoc(db, uid, timerPath), {
		...timerCodec.toData(nextTimer),
		...updateMeta()
	});
	await batch.commit();
	return nextTimer;
};

export class TimerChangedError extends Error {}

/** Whether the stored timer is the one the device showed, so that a change does not overwrite another device's. */
const sameTimer = (current: Timer | null, timer: Timer): boolean =>
	current?.start === timer.start &&
	current.assignmentId === timer.assignmentId &&
	JSON.stringify(current.subject) === JSON.stringify(timer.subject) &&
	(current.pausedSince ?? null) === (timer.pausedSince ?? null);

/**
 * Runs `change` in a transaction after checking that the timer is still the one the device showed;
 * refuses with TimerChangedError when another device has stopped or changed it meanwhile. Needs
 * the network.
 */
const withTimer = (
	db: Firestore,
	uid: Id,
	timer: Timer,
	change: (transaction: Transaction, ref: DocumentReference) => void
) =>
	runTransaction(db, async (transaction) => {
		const ref = userDoc(db, uid, timerPath);
		const stored = await transaction.get(ref);
		const current = stored.exists() ? timerCodec.fromData(stored.id, stored.data()) : null;
		if (!sameTimer(current, timer)) {
			throw new TimerChangedError('The timer changed on another device');
		}
		change(transaction, ref);
	});

/**
 * Moves the running timer's start (issue 78), and in a pause the pause's end (issue 95): an open
 * pause (issue 115) then ends there, and the timer runs from it. A transaction, so it needs the
 * network: it refuses when another device has stopped or changed the timer meanwhile, rather than
 * overwriting what that device did. The rules allow the move only to a time between a day ago and
 * now, or ahead when the timer is in a pause.
 */
export const moveTimerStart = (db: Firestore, uid: Id, timer: Timer, start: UtcMillis) =>
	withTimer(db, uid, timer, (transaction, ref) =>
		transaction.update(ref, {
			...timerCodec.toData({ ...timer, start, pausedSince: null }),
			...updateMeta()
		})
	);

/**
 * Starts an open pause on the running timer with one press (issue 115), in one batch: the entry so
 * far ends where the pause begins, the timer waits there with `pausedSince` set and counts
 * nothing, and the day is marked as paused unless it is (`marked`). A plain batch, so it works
 * offline like a stop; the caller blocks it offline in a sent week, as a stop.
 */
export const startOpenPause = async (
	db: Firestore,
	uid: Id,
	timer: Timer,
	kind: PauseKind,
	at: UtcMillis,
	reports: readonly Report[] = [],
	marked = false
): Promise<Timer> => {
	const from = openPauseFrom(timer, at);
	const batch = writeBatch(db);
	addTimerEntry(db, uid, batch, timer, from, reports);
	const next: Timer = { ...timer, start: from, pausedSince: from, pauseKind: kind };
	batch.update(userDoc(db, uid, timerPath), { ...timerCodec.toData(next), ...updateMeta() });
	if (!marked) batch.set(userDoc(db, uid, userPath('pauses', dateOf(from))), createMeta());
	await batch.commit();
	return next;
};

/**
 * Changes the pause the timer is in (issue 115): it begins at `from`, so the interval before it
 * (`before`, null when there is none) now ends there, and it ends at `until`, after which the timer
 * runs by itself, or stays open (`until` null) until the owner comes back. The interval's change
 * is logged in a sent week. One transaction with the timer.
 */
export const savePause = (
	db: Firestore,
	uid: Id,
	timer: Timer,
	before: Entry | null,
	from: UtcMillis,
	until: UtcMillis | null,
	reports: readonly Report[] = []
) =>
	withTimer(db, uid, timer, (transaction, ref) => {
		if (before?.time.kind === 'interval' && before.time.end !== from) {
			const moved: Entry = { ...before, time: { ...before.time, end: from } };
			writeEntry(db, uid, transaction, before, moved, reports);
		}
		const next: Timer =
			until === null
				? { ...timer, start: from, pausedSince: from, pauseKind: timer.pauseKind ?? null }
				: { ...timer, start: until, pausedSince: null };
		transaction.update(ref, { ...timerCodec.toData(next), ...updateMeta() });
	});

/**
 * Deletes the pause the timer is in (issue 115), as if it had never started: the interval before it
 * is deleted and the timer runs again from that interval's start, in one transaction. The deletion
 * is logged in a sent week, with the reason. `before` is the interval the pause split the timer at
 * (pauseSplit). The timer keeps
 * its code: the rules move a start only with the code unchanged.
 */
export const deleteTimerPause = (
	db: Firestore,
	uid: Id,
	timer: Timer,
	before: Entry,
	reports: readonly Report[] = [],
	reason = ''
) =>
	withTimer(db, uid, timer, (transaction, ref) => {
		if (before.time.kind !== 'interval') throw new Error('A pause follows an interval');
		writeEntry(db, uid, transaction, before, null, reports, reason);
		const next: Timer = {
			...timer,
			start: before.time.start,
			pausedSince: null
		};
		transaction.update(ref, { ...timerCodec.toData(next), ...updateMeta() });
	});

/**
 * Moves a pause that has been (issue 115): the interval before it ends at `from` and the one after
 * it begins at `until`, with the reason logged in a sent week. When the one after is the running
 * timer (`timer`), its start moves instead, in a transaction that checks the timer; else a batch.
 */
export const movePause = async (
	db: Firestore,
	uid: Id,
	before: Entry,
	after: Entry,
	from: UtcMillis,
	until: UtcMillis,
	reports: readonly Report[],
	reason = '',
	timer: Timer | null = null
): Promise<void> => {
	if (before.time.kind !== 'interval' || after.time.kind !== 'interval') {
		throw new Error('A pause lies between intervals');
	}
	const movedBefore: Entry = { ...before, time: { ...before.time, end: from } };
	if (timer && after.id === timerEntryId(timer)) {
		await withTimer(db, uid, timer, (transaction, ref) => {
			writeEntry(db, uid, transaction, before, movedBefore, reports, reason);
			transaction.update(ref, {
				...timerCodec.toData({ ...timer, start: until, pausedSince: null }),
				...updateMeta()
			});
		});
		return;
	}
	const batch = writeBatch(db);
	writeEntry(db, uid, batch, before, movedBefore, reports, reason);
	const movedAfter: Entry = { ...after, time: { ...after.time, start: until } };
	writeEntry(db, uid, batch, after, movedAfter, reports, reason);
	await batch.commit();
};
