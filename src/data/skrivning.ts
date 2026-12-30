// Writes that must follow the locking rules (ADR 0012): reports with a log entry in the same
// transaction, entries with a log entry when their week is sent, and the timer.
import {
	collection,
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
import type { Span } from '../domain/intervall.ts';
import {
	entryChange,
	reportChange,
	type ReportChange,
	type LockSource
} from '../domain/lasning.ts';
import { timerBreakId } from '../domain/pauser.ts';
import type { EntryChange } from '../domain/sjukskrivning.ts';
import { addDays, dateOf, startOfDay } from '../domain/tid.ts';
import {
	openPauseFrom,
	stopsWithoutEntry,
	timerEnd,
	timerEntry,
	type Pause
} from '../domain/timer.ts';
import type {
	Break,
	BreakKind,
	ChangeAction,
	Entry,
	Id,
	IsoDate,
	IsoWeek,
	PauseKind,
	LegacyReport,
	ReportStatus,
	SickLeave,
	Timer,
	UtcMillis
} from '../domain/types.ts';
import {
	breakCodec,
	entryCodec,
	legacyReportCodec,
	sickLeaveCodec,
	timerCodec,
	type Codec
} from './dokument.ts';
import { createMeta, updateMeta } from './kodning.ts';

/** The document path below the user, as the log stores it: `reports/a1_r1_2026-W48`. */
export const userPath = (...segments: string[]): string => segments.join('/');

export const userDoc = (db: Firestore, uid: Id, path: string) => doc(db, 'users', uid, path);

export class LockedChangeError extends Error {}

export interface LogInput {
	path: string;
	action: ChangeAction;
	week: IsoWeek | null;
	/** The period of a report to a receiver (ADR 0024). */
	from?: IsoDate;
	to?: IsoDate;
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

/** What a report of either format has for the lock: the reports per week and per period (ADR 0024). */
interface LockableReport {
	id: Id;
	status: ReportStatus;
	snapshot: unknown;
	lastChangeId: Id | null;
}

/**
 * The change a report save is, or LockedChangeError when the lock does not allow it: a locked
 * change (unlock, change of an unlocked report, sending it again) needs a reason.
 */
export const allowedReportChange = <T extends LockableReport>(
	id: Id,
	before: T | null,
	after: T | null,
	reason: string
): Extract<ReportChange, { allowed: true }> => {
	const change = reportChange(before, after);
	if (!change.allowed) throw new LockedChangeError(`Report ${id} cannot change like that`);
	if (change.locked && reason.trim() === '') {
		throw new LockedChangeError('A locked change needs a reason');
	}
	return change;
};

/**
 * Writes a report in the transaction, for both formats: a locked change goes with a new log entry
 * that the report's `lastChangeId` points to (the rules refuse it otherwise), and `span` is the
 * week or the period the entry names. Gives the report as stored.
 */
export const writeReport = <T extends LockableReport>(
	db: Firestore,
	uid: Id,
	tx: Transaction,
	codec: Codec<T>,
	before: T | null,
	after: T,
	change: Extract<ReportChange, { allowed: true }>,
	reason: string,
	span: Pick<LogInput, 'week' | 'from' | 'to'>
): T => {
	const path = userPath('reports', after.id);
	const ref = userDoc(db, uid, path);
	// An unlock keeps the stored snapshot, whose time the server set.
	let saved: T = change.action === 'unlock' ? { ...after, snapshot: before!.snapshot } : after;
	if (change.locked) {
		const logRef = doc(collection(db, 'users', uid, 'changeLog'));
		saved = { ...saved, lastChangeId: logRef.id };
		tx.set(
			logRef,
			logData({
				path,
				action: change.action,
				...span,
				before: before && codec.toData(before),
				after: codec.toData(saved),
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
		return saved;
	}
	// When it is sent, the rules require the snapshot's time to be the server's.
	const stored = codec.toData(saved);
	const data =
		change.action === 'send'
			? { ...stored, snapshot: { ...stored.snapshot, sentAt: serverTimestamp() } }
			: stored;
	if (before) tx.update(ref, { ...data, ...updateMeta() });
	else tx.set(ref, { ...data, ...createMeta() });
	return saved;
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
	after: LegacyReport | null,
	reason = ''
): Promise<LegacyReport | null> =>
	runTransaction(db, async (tx) => {
		const ref = userDoc(db, uid, userPath('reports', id));
		const snap = await tx.get(ref);
		const before = snap.exists() ? legacyReportCodec.fromData(id, snap.data()) : null;
		const change = allowedReportChange(id, before, after, reason);
		if (after === null) {
			tx.delete(ref);
			return null;
		}
		return writeReport(db, uid, tx, legacyReportCodec, before, { ...after, id }, change, reason, {
			week: after.week
		});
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
	reports: LockSource,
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
	reports: LockSource,
	reason = '',
	/** A pause changed with them (ADR 0022: a deleted pause lets the interval before run on). */
	pause: PauseWrite | null = null
): Promise<void> => {
	const batch = writeBatch(db);
	for (const [before, after] of changes) writeEntry(db, uid, batch, before, after, reports, reason);
	if (pause) writePause(db, uid, batch, pause);
	await batch.commit();
};

/**
 * A day with the old mark (ADR 0012) that a pause is written on: the mark is taken away, and on a
 * day whose pauses it still is (no pause of its own), its other gaps become pauses of their own
 * with the kind other, so that nothing that was a pause turns into a gap (ADR 0022).
 */
export interface MarkedDay {
	date: IsoDate;
	/** The gaps the mark made pauses, other than the one being changed; empty when the day has pauses of its own. */
	gaps: readonly Span[];
}

/** A pause's change (`before` null: new; `after` null: deleted), with the day's mark if it has one. */
export interface PauseWrite {
	before: Break | null;
	after: Break | null;
	marked?: MarkedDay | null;
}

/** Puts a pause's change, and the end of the day's mark, into the batch or transaction. */
const writePause = (db: Firestore, uid: Id, writes: Writes, change: PauseWrite): void => {
	const { before, after, marked } = change;
	const ref = (id: Id) => userDoc(db, uid, userPath('breaks', id));
	// A pause from the timer is named by its start, so a moved start is a new document. Two devices
	// that end the same pause write the same document: the second write is refused, as its change
	// to the timer is.
	if (before && (!after || after.id !== before.id)) writes.delete(ref(before.id));
	if (after && before?.id === after.id) {
		writes.update(ref(after.id), { ...breakCodec.toData(after), ...updateMeta() });
	} else if (after) {
		writes.set(ref(after.id), { ...breakCodec.toData(after), ...createMeta() });
	}
	if (!marked) return;
	for (const gap of marked.gaps) {
		writes.set(doc(collection(db, 'users', uid, 'breaks')), {
			...breakCodec.toData({ id: '', start: gap.start, end: gap.end, kind: 'other' }),
			...createMeta()
		});
	}
	writes.delete(userDoc(db, uid, userPath('pauses', marked.date)));
};

/** Creates, changes or deletes a pause (ADR 0022). Never logged; a plain batch, so it works offline. */
export const savePauses = async (db: Firestore, uid: Id, change: PauseWrite): Promise<void> => {
	const batch = writeBatch(db);
	writePause(db, uid, batch, change);
	await batch.commit();
};

const sickLeavesPath = 'sickLeaves';

/** A sick leave's change: `before` null is a new one, `after` null a deleted one. */
export interface SickLeaveWrite {
	before: SickLeave | null;
	after: SickLeave | null;
	/**
	 * Other absence that makes room for the sick time or fills what it leaves, such as vacation
	 * (ADR 0027): changed, or deleted when it is null after, in the same batch.
	 */
	changes: readonly EntryChange[];
	reason: string;
}

/**
 * Creates, changes or deletes a sick leave (ADR 0025), always with its log entry: the rules refuse
 * a create or an update without one. A change that touches a sent day needs a reason
 * (`leaveChangeIsLocked`), as for entries; the view saves only with the network.
 */
export const saveSickLeave = async (
	db: Firestore,
	uid: Id,
	{ before, after, changes, reason }: SickLeaveWrite,
	locks: LockSource
): Promise<void> => {
	const id = after?.id ?? before?.id;
	if (!id) throw new Error('A sick leave change needs a sick leave');
	const batch = writeBatch(db);
	const path = userPath(sickLeavesPath, id);
	const ref = userDoc(db, uid, path);
	const logRef = doc(collection(db, 'users', uid, 'changeLog'));
	const data = after && sickLeaveCodec.toData({ ...after, lastChangeId: logRef.id });
	batch.set(
		logRef,
		logData({
			path,
			action: before === null ? 'create' : after === null ? 'delete' : 'update',
			week: null,
			before: before && sickLeaveCodec.toData(before),
			after: data,
			reason
		})
	);
	if (!data) batch.delete(ref);
	else if (before) batch.update(ref, { ...data, ...updateMeta() });
	else batch.set(ref, { ...data, ...createMeta() });
	for (const [was, is] of changes) writeEntry(db, uid, batch, was, is, locks, reason);
	await batch.commit();
};

/** A new sick leave's id. */
export const newSickLeaveId = (db: Firestore, uid: Id): Id =>
	doc(collection(db, 'users', uid, sickLeavesPath)).id;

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
	reports: LockSource,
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
				...change.period,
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
	/** The standard day's pauses, written in the same batch (issue 104, ADR 0022). */
	pauses: readonly Break[] = [],
	/** The day's old mark, if it has one. */
	marked: MarkedDay | null = null
): Promise<void> => {
	const batch = writeBatch(db);
	for (const entry of entries) {
		batch.set(userDoc(db, uid, userPath('entries', entry.id)), {
			...entryCodec.toData(entry),
			...createMeta()
		});
	}
	pauses.forEach((pause, i) =>
		writePause(db, uid, batch, { before: null, after: pause, marked: i === 0 ? marked : null })
	);
	if (pauses.length === 0 && marked)
		writePause(db, uid, batch, { before: null, after: null, marked });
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
	reports: LockSource,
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
				...change.period,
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
	reports: LockSource = [],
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
 * pause is written by then. The pause ends at the stop (ADR 0022): an open one is written up to
 * it, and one with an end later than the stop (`current`) is cut there, or deleted when the stop
 * comes before it began.
 */
export const stopPausedTimer = async (
	db: Firestore,
	uid: Id,
	timer: Timer,
	at: UtcMillis,
	current: Break | null = null,
	/** The old mark of the pause's day, which goes when the pause is written (ADR 0022). */
	marked: MarkedDay | null = null
): Promise<void> => {
	const batch = writeBatch(db);
	batch.delete(userDoc(db, uid, timerPath));
	const pause = endedPause(timer, at, current);
	if (pause) writePause(db, uid, batch, { ...pause, marked });
	await batch.commit();
};

/** What going home sick writes, and what taking it back removes (issue 187). */
export interface SickStop {
	timer: Timer;
	/** When the timer stopped. */
	at: UtcMillis;
	/** The day's sick time; empty when the norm was already reached. */
	sick: readonly Entry[];
	/** The pause with an end the timer was in, as stopPausedTimer's `current`. */
	current: Break | null;
}

/**
 * Stops the timer and writes the rest of the day as sick time, in one batch (issue 187), so that
 * neither is saved without the other. In a pause the timer is only emptied, as stopPausedTimer.
 * Works offline outside sent weeks and periods; the caller holds it back there.
 */
export const stopSick = async (
	db: Firestore,
	uid: Id,
	{ timer, at, sick, current }: SickStop,
	reports: LockSource,
	marked: MarkedDay | null = null
): Promise<void> => {
	const batch = writeBatch(db);
	if (stopsWithoutEntry(timer, at)) {
		const pause = endedPause(timer, at, current);
		if (pause) writePause(db, uid, batch, { ...pause, marked });
	} else {
		addTimerEntry(db, uid, batch, timer, at, reports);
	}
	batch.delete(userDoc(db, uid, timerPath));
	for (const entry of sick) writeEntry(db, uid, batch, null, entry, reports, 'Gick hem sjuk');
	await batch.commit();
};

/**
 * Takes a stopSick back in one batch: the timer runs on from its start (or is in its pause again)
 * and what the stop wrote is deleted. Refused by the rules when a timer has been started since. A
 * day's old mark that the stop turned into pauses stays turned.
 */
export const undoStopSick = async (
	db: Firestore,
	uid: Id,
	{ timer, at, sick, current }: SickStop,
	reports: LockSource
): Promise<void> => {
	const batch = writeBatch(db);
	if (stopsWithoutEntry(timer, at)) {
		const pause = endedPause(timer, at, current);
		if (pause) writePause(db, uid, batch, { before: pause.after, after: pause.before });
	} else {
		writeEntry(db, uid, batch, timerEntry(timer, at), null, reports, 'Ångrade gå hem sjuk');
	}
	for (const entry of sick) {
		writeEntry(db, uid, batch, entry, null, reports, 'Ångrade gå hem sjuk');
	}
	batch.set(userDoc(db, uid, timerPath), { ...timerCodec.toData(timer), ...createMeta() });
	await batch.commit();
};

/**
 * The pause's change when the timer leaves it at `at` (ADR 0022): an open pause is written from
 * where it began, a pause with an end that comes later is cut at `at`. Null when nothing changes,
 * or when an open pause would be shorter than a minute.
 */
const endedPause = (timer: Timer, at: UtcMillis, current: Break | null): PauseWrite | null => {
	const since = timer.pausedSince;
	if (since !== undefined && since !== null) {
		if (at < since + MINUTE) return null;
		const after: Break = {
			id: timerBreakId(since),
			start: since,
			// An open pause forgotten overnight ends at midnight, so that it does not take the next day.
			end: Math.min(at, startOfDay(addDays(dateOf(since), 1))),
			kind: timer.pauseKind ?? 'other'
		};
		return { before: null, after };
	}
	if (!current || at >= current.end) return null;
	return { before: current, after: at > current.start ? { ...current, end: at } : null };
};

/**
 * Puts a pause on the running timer (issue 95), in one batch: the entry so far ends where the
 * pause begins, the timer starts again with the same code where it ends (which may be ahead), and
 * the pause is written as a pause of its own with its kind (ADR 0022), named by its start. The caller has checked that the pause begins at least a minute after the
 * timer's start.
 */
export const pauseTimer = async (
	db: Firestore,
	uid: Id,
	timer: Timer,
	pause: Pause,
	kind: BreakKind,
	reports: LockSource = [],
	marked: MarkedDay | null = null
): Promise<Timer> => {
	const batch = writeBatch(db);
	addTimerEntry(db, uid, batch, timer, pause.from, reports);
	const next: Timer = { ...timer, start: pause.until };
	batch.update(userDoc(db, uid, timerPath), { ...timerCodec.toData(next), ...updateMeta() });
	const after: Break = { id: timerBreakId(pause.from), start: pause.from, end: pause.until, kind };
	writePause(db, uid, batch, { before: null, after, marked });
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
	reports: LockSource = []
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
 * pause (issue 115) then ends there, and the timer runs from it. The pause is written as a pause
 * of its own (ADR 0022): an open one from where it began, one with an end (`current`) with its end
 * moved. A transaction, so it needs the network: it refuses when another device has stopped or
 * changed the timer meanwhile, rather than overwriting what that device did. The rules allow the
 * move only to a time between a day ago and now, or ahead when the timer is in a pause.
 */
export const moveTimerStart = (
	db: Firestore,
	uid: Id,
	timer: Timer,
	start: UtcMillis,
	current: Break | null = null,
	marked: MarkedDay | null = null
) =>
	withTimer(db, uid, timer, (transaction, ref) => {
		transaction.update(ref, {
			...timerCodec.toData({ ...timer, start, pausedSince: null }),
			...updateMeta()
		});
		const pause = movedPauseEnd(timer, start, current);
		if (pause) writePause(db, uid, transaction, { ...pause, marked });
	});

/** The pause's change when the timer starts again at `start` (see moveTimerStart). */
const movedPauseEnd = (
	timer: Timer,
	start: UtcMillis,
	current: Break | null
): PauseWrite | null => {
	const opened = endedPause(timer, start, null);
	if (opened) return opened;
	if (!current || current.end === start) return null;
	return { before: current, after: start > current.start ? { ...current, end: start } : null };
};

/**
 * Starts an open pause on the running timer with one press (issue 115), in one batch: the entry so
 * far ends where the pause begins, and the timer waits there with `pausedSince` set and counts
 * nothing. The pause is written as a pause of its own when it ends (ADR 0022). A plain batch, so it
 * works offline like a stop; the caller blocks it offline in a sent week, as a stop.
 */
export const startOpenPause = async (
	db: Firestore,
	uid: Id,
	timer: Timer,
	kind: PauseKind,
	at: UtcMillis,
	reports: LockSource = []
): Promise<Timer> => {
	const from = openPauseFrom(timer, at);
	const batch = writeBatch(db);
	addTimerEntry(db, uid, batch, timer, from, reports);
	const next: Timer = { ...timer, start: from, pausedSince: from, pauseKind: kind };
	batch.update(userDoc(db, uid, timerPath), { ...timerCodec.toData(next), ...updateMeta() });
	await batch.commit();
	return next;
};

/**
 * Changes the pause the timer is in (issue 115): it begins at `from`, so the interval before it
 * (`before`, null when there is none) now ends there, and it ends at `until`, after which the timer
 * runs by itself, or stays open (`until` null) until the owner comes back. A pause with an end is
 * a pause of its own (ADR 0022), named by its start; `current` is the one it had. The interval's
 * change is logged in a sent week. One transaction with the timer.
 */
export const savePause = (
	db: Firestore,
	uid: Id,
	timer: Timer,
	before: Entry | null,
	from: UtcMillis,
	until: UtcMillis | null,
	reports: LockSource = [],
	current: Break | null = null,
	marked: MarkedDay | null = null
) =>
	withTimer(db, uid, timer, (transaction, ref) => {
		if (before?.time.kind === 'interval' && before.time.end !== from) {
			const moved: Entry = { ...before, time: { ...before.time, end: from } };
			writeEntry(db, uid, transaction, before, moved, reports);
		}
		const kind = timer.pauseKind ?? current?.kind ?? 'other';
		const openKind = kind === 'other' ? null : kind;
		const next: Timer =
			until === null
				? { ...timer, start: from, pausedSince: from, pauseKind: openKind }
				: { ...timer, start: until, pausedSince: null };
		transaction.update(ref, { ...timerCodec.toData(next), ...updateMeta() });
		const after: Break | null =
			until === null ? null : { id: timerBreakId(from), start: from, end: until, kind };
		if (current || after) writePause(db, uid, transaction, { before: current, after, marked });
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
	reports: LockSource = [],
	reason = '',
	/** The pause of its own the timer is in, which goes too (ADR 0022). */
	current: Break | null = null
) =>
	withTimer(db, uid, timer, (transaction, ref) => {
		if (before.time.kind !== 'interval') throw new Error('A pause follows an interval');
		writeEntry(db, uid, transaction, before, null, reports, reason);
		if (current) writePause(db, uid, transaction, { before: current, after: null });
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
	reports: LockSource,
	reason = '',
	timer: Timer | null = null,
	/** The pause itself (ADR 0022), written in the same batch or transaction. */
	pause: PauseWrite | null = null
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
			if (pause) writePause(db, uid, transaction, pause);
		});
		return;
	}
	const batch = writeBatch(db);
	writeEntry(db, uid, batch, before, movedBefore, reports, reason);
	const movedAfter: Entry = { ...after, time: { ...after.time, start: until } };
	writeEntry(db, uid, batch, after, movedAfter, reports, reason);
	if (pause) writePause(db, uid, batch, pause);
	await batch.commit();
};
