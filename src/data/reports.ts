// The week's reports (issue 20): following them, sending and unlocking. The writes go through
// saveReport, which runs as a transaction (so it fails offline instead of being queued) and logs
// every locked change (ADR 0012).
import {
	collection,
	getDoc,
	onSnapshot,
	query,
	where,
	type Firestore,
	type QueryConstraint
} from 'firebase/firestore';
import { MAX_PERIOD_DAYS } from '../domain/rapportperiod.ts';
import { addDays, daysOfWeek } from '../domain/tid.ts';
import type { ChangeLogEntry, Id, IsoWeek, LegacyReport } from '../domain/types.ts';
import { changeLogCodec, legacyReportCodec } from './dokument.ts';
import { saveReport, userDoc, userPath } from './skrivning.ts';

/** Follows the reports of one week. */
export const watchWeekReports = (
	db: Firestore,
	uid: Id,
	week: IsoWeek,
	onChange: (reports: LegacyReport[]) => void,
	onError?: () => void
) =>
	onSnapshot(
		query(collection(db, 'users', uid, 'reports'), where('week', '==', week)),
		(snapshot) => onChange(snapshot.docs.map((d) => legacyReportCodec.fromData(d.id, d.data()))),
		onError
	);

/**
 * Follows the change log's entries that may be the week's (issue 25), in no particular order: those
 * of the week, and those of a period (ADR 0024) that begins early enough to end in it. Which of the
 * periods share a day with the week is for `weekChanges`. Waits for both, so that the log does not
 * show half.
 */
export const watchWeekChangeLog = (
	db: Firestore,
	uid: Id,
	week: IsoWeek,
	onChange: (log: ChangeLogEntry[]) => void,
	onError?: () => void
) => {
	const days = daysOfWeek(week);
	const log = collection(db, 'users', uid, 'changeLog');
	const parts: (ChangeLogEntry[] | null)[] = [null, null];
	const follow = (index: number, ...filters: QueryConstraint[]) =>
		onSnapshot(
			query(log, ...filters),
			(snapshot) => {
				parts[index] = snapshot.docs.map((d) => changeLogCodec.fromData(d.id, d.data()));
				const [ofWeek, ofPeriods] = parts;
				// An entry has a week or a period, never both (firestore.rules), so none comes twice.
				if (ofWeek && ofPeriods) onChange([...ofWeek, ...ofPeriods]);
			},
			onError
		);
	const stops = [
		follow(0, where('week', '==', week)),
		follow(
			1,
			where('from', '>=', addDays(days[0]!, 1 - MAX_PERIOD_DAYS)),
			where('from', '<=', days[6]!)
		)
	];
	return () => stops.forEach((stop) => stop());
};

/** Said in the log when the unlock's own reason cannot be read. */
export const CHANGED_AFTER_UNLOCK = 'Ändrad efter upplåsning';

/**
 * The reason of a report's latest locked change. Each change after an unlock is logged with it:
 * the mockup asks for the reason once, when the report is unlocked.
 */
export const latestReason = async (
	db: Firestore,
	uid: Id,
	changeId: Id | null
): Promise<string> => {
	if (!changeId) return CHANGED_AFTER_UNLOCK;
	const snap = await getDoc(userDoc(db, uid, userPath('changeLog', changeId)));
	const reason = snap.exists() ? changeLogCodec.fromData(snap.id, snap.data()).reason : '';
	return reason.trim() || CHANGED_AFTER_UNLOCK;
};

/**
 * Marks a report as sent, which locks it. `before` is the stored report: sending an unlocked one
 * again is a locked change, logged with the unlock's reason.
 */
export const sendReport = async (
	db: Firestore,
	uid: Id,
	report: LegacyReport,
	before: LegacyReport | null
): Promise<void> => {
	const reason =
		before?.status === 'unlocked' ? await latestReason(db, uid, before.lastChangeId) : '';
	await saveReport(db, uid, report.id, { ...report, status: 'sent' }, reason);
};

/** Unlocks a sent report with a reason; the log entry goes in the same transaction. */
export const unlockReport = async (
	db: Firestore,
	uid: Id,
	report: LegacyReport,
	reason: string
): Promise<void> => {
	await saveReport(db, uid, report.id, { ...report, status: 'unlocked' }, reason);
};
