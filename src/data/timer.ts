// Following what the start page and the day view need (issues 18, 19 and 29): the running timer,
// the entries and the reports. Reading only; the writes are in skrivning.ts.
import {
	collection,
	getDocFromServer,
	getDocsFromServer,
	onSnapshot,
	query,
	where,
	type Firestore
} from 'firebase/firestore';
import { lastDayWithTime } from '../domain/installningar.ts';
import { dateOf } from '../domain/tid.ts';
import type { Entry, Id, IsoDate, IsoWeek, LegacyReport, Timer } from '../domain/types.ts';
import { entryCodec, legacyReportCodec, timerCodec } from './dokument.ts';
import { userDoc, userPath } from './skrivning.ts';

/** Follows `state/timer`: the running timer, or null when none runs. `onError` on a failed read. */
export const watchTimer = (
	db: Firestore,
	uid: Id,
	onChange: (timer: Timer | null) => void,
	onError?: () => void
) =>
	onSnapshot(
		userDoc(db, uid, userPath('state', 'timer')),
		(snapshot) =>
			onChange(snapshot.exists() ? timerCodec.fromData(snapshot.id, snapshot.data()) : null),
		onError
	);

/** Follows every entry: flex counts all of them, and the start page shows today's. */
export const watchEntries = (
	db: Firestore,
	uid: Id,
	onChange: (entries: Entry[]) => void,
	onError?: () => void
) =>
	onSnapshot(
		collection(db, 'users', uid, 'entries'),
		(snapshot) => onChange(snapshot.docs.map((d) => entryCodec.fromData(d.id, d.data()))),
		onError
	);

/**
 * The last day with time on the assignment, or null without any. Reads all its entries, once, when
 * the assignment is archived (issue 217): the two kinds of time would otherwise need an index each.
 * From the server, so that a cache with less gives an error and not a too early day. `derived` are
 * days that are not stored as entries: the sick leaves'.
 */
export const readLastDay = async (
	db: Firestore,
	uid: Id,
	assignmentId: Id,
	derived: readonly Entry[]
): Promise<IsoDate | null> => {
	const [entries, timer] = await Promise.all([
		getDocsFromServer(
			query(collection(db, 'users', uid, 'entries'), where('assignmentId', '==', assignmentId))
		),
		getDocFromServer(userDoc(db, uid, userPath('state', 'timer')))
	]);
	return lastDayWithTime(
		assignmentId,
		[...derived, ...entries.docs.map((d) => entryCodec.fromData(d.id, d.data()))],
		timer.exists() ? timerCodec.fromData(timer.id, timer.data()) : null,
		dateOf(Date.now())
	);
};

/** Follows every report per week: flex, the unsent reports and the lock of the timer's weeks. */
export const watchReports = (
	db: Firestore,
	uid: Id,
	onChange: (reports: LegacyReport[]) => void,
	onError?: () => void
) =>
	onSnapshot(
		// Only the reports with a week: those per period (ADR 0024) share the collection and are
		// followed on their own.
		query(collection(db, 'users', uid, 'reports'), where('week', '>=', '')),
		(snapshot) => onChange(snapshot.docs.map((d) => legacyReportCodec.fromData(d.id, d.data()))),
		onError
	);

/** Follows the reports from `week` on, which decide whether the timer's week is sent. */
export const watchReportsFrom = (
	db: Firestore,
	uid: Id,
	week: IsoWeek,
	onChange: (reports: LegacyReport[]) => void,
	onError?: () => void
) =>
	onSnapshot(
		query(collection(db, 'users', uid, 'reports'), where('week', '>=', week)),
		(snapshot) => onChange(snapshot.docs.map((d) => legacyReportCodec.fromData(d.id, d.data()))),
		onError
	);
