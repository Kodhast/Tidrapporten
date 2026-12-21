// What the day view reads and writes besides the entries' own writes in skrivning.ts (issue 29):
// the entries on a day and the day's pauses (ADR 0022). Both work offline; a pause is not locked.
import {
	collection,
	deleteDoc,
	doc,
	onSnapshot,
	query,
	Timestamp,
	where,
	type Firestore
} from 'firebase/firestore';
import { ABSENCE_DAYS_HORIZON } from '../domain/dag.ts';
import { freeDaysByDate } from '../domain/helgdagar.ts';
import { addDays, isoWeekOf, startOfDay } from '../domain/tid.ts';
import type { DayPauses } from '../domain/pauser.ts';
import type { Break, Entry, FreeDay, Id, IsoDate, LegacyReport } from '../domain/types.ts';
import { breakCodec, entryCodec, freeDayCodec } from './dokument.ts';
import { freeDaysPath, watchCollection } from './installningar.ts';
import { userDoc, userPath } from './skrivning.ts';
import { watchReportsFrom } from './timer.ts';

const DAY_BEFORE = 24 * 60 * 60_000;

/**
 * Follows the entries from local day `from` up to, not including, `to`: intervals that start from
 * 24 hours before `from` (an interval is at most 24 hours, so one from the evening before is found)
 * and whole-day absence in the span. The caller leaves out what is not on its days.
 */
export const watchEntriesIn = (
	db: Firestore,
	uid: Id,
	from: IsoDate,
	to: IsoDate,
	onChange: (entries: Entry[]) => void,
	onError?: () => void
) => {
	const entries = collection(db, 'users', uid, 'entries');
	let intervals: Entry[] | null = null;
	let allDay: Entry[] | null = null;
	const emit = () => {
		if (intervals && allDay) onChange([...allDay, ...intervals]);
	};
	const decode = (docs: { id: string; data: () => object }[]) =>
		docs.map((d) => entryCodec.fromData(d.id, d.data()));
	const stops = [
		onSnapshot(
			query(
				entries,
				where('time.start', '>', Timestamp.fromMillis(startOfDay(from) - DAY_BEFORE)),
				where('time.start', '<', Timestamp.fromMillis(startOfDay(to)))
			),
			(snapshot) => {
				intervals = decode(snapshot.docs);
				emit();
			},
			onError
		),
		onSnapshot(
			query(entries, where('time.date', '>=', from), where('time.date', '<', to)),
			(snapshot) => {
				allDay = decode(snapshot.docs);
				emit();
			},
			onError
		)
	];
	return () => stops.forEach((stop) => stop());
};

/**
 * Follows the entries around a local day, up to the end of the next day, so that a new interval
 * over midnight is warned of an overlap there. The view leaves out what is not on the day.
 */
export const watchDayEntries = (
	db: Firestore,
	uid: Id,
	date: IsoDate,
	onChange: (entries: Entry[]) => void,
	onError?: () => void
) => watchEntriesIn(db, uid, date, addDays(date, 2), onChange, onError);

/** A new entry's id, made on the device so that it works offline. */
export const newEntryId = (db: Firestore, uid: Id): Id =>
	doc(collection(db, 'users', uid, 'entries')).id;

const pausePath = (date: IsoDate) => userPath('pauses', date);

/**
 * Follows the day's pauses (ADR 0022): its pauses of their own, from 24 hours before the day (a
 * pause is at most 24 hours) up to its end, and its old mark. The caller leaves out what is not on
 * the day.
 */
export const watchDayPauses = (
	db: Firestore,
	uid: Id,
	date: IsoDate,
	onChange: (pauses: DayPauses) => void,
	onError?: () => void
) => {
	let breaks: Break[] | null = null;
	let marked: boolean | null = null;
	const emit = () => {
		if (breaks && marked !== null) onChange({ breaks, marked });
	};
	const stops = [
		onSnapshot(
			query(
				collection(db, 'users', uid, 'breaks'),
				where('start', '>', Timestamp.fromMillis(startOfDay(date) - DAY_BEFORE)),
				where('start', '<', Timestamp.fromMillis(startOfDay(addDays(date, 1))))
			),
			(snapshot) => {
				breaks = snapshot.docs.map((d) => breakCodec.fromData(d.id, d.data()));
				emit();
			},
			onError
		),
		onSnapshot(
			userDoc(db, uid, pausePath(date)),
			(snapshot) => {
				marked = snapshot.exists();
				emit();
			},
			onError
		)
	];
	return () => stops.forEach((stop) => stop());
};

/**
 * Follows the pauses of their own that touch the days `from`–`to` (ADR 0022), from 24 hours
 * before the first day, as a pause is at most that long. The days' old marks are not read.
 */
export const watchBreaksIn = (
	db: Firestore,
	uid: Id,
	from: IsoDate,
	to: IsoDate,
	onChange: (breaks: Break[]) => void,
	onError?: () => void
) =>
	onSnapshot(
		query(
			collection(db, 'users', uid, 'breaks'),
			where('start', '>', Timestamp.fromMillis(startOfDay(from) - DAY_BEFORE)),
			where('start', '<', Timestamp.fromMillis(startOfDay(addDays(to, 1))))
		),
		(snapshot) => onChange(snapshot.docs.map((d) => breakCodec.fromData(d.id, d.data()))),
		onError
	);

/** Takes away the day's old mark (ADR 0012), so that its gaps are gaps again. */
export const unmarkDay = (db: Firestore, uid: Id, date: IsoDate): Promise<void> =>
	deleteDoc(userDoc(db, uid, pausePath(date)));

/** A new pause's id, made on the device so that it works offline. */
export const newBreakId = (db: Firestore, uid: Id): Id =>
	doc(collection(db, 'users', uid, 'breaks')).id;

export interface DaysAhead {
	freeDays: ReturnType<typeof freeDaysByDate>;
	/** The entries from the day on, as far as absence days are looked for. */
	entries: Entry[];
	/** The reports from the day's week on. */
	reports: LegacyReport[];
}

/**
 * Follows what adding whole-day absence on several days from `date` needs (issue 118): the entries
 * as far ahead as the days are looked for, the reports from the day's week and the days off.
 * Calls back once all three have come.
 */
export const watchDaysAhead = (
	db: Firestore,
	uid: Id,
	date: IsoDate,
	onChange: (ahead: DaysAhead) => void
) => {
	let entries: Entry[] | null = null;
	let reports: LegacyReport[] | null = null;
	let freeDays: FreeDay[] | null = null;
	const emit = () => {
		if (entries && reports && freeDays) {
			onChange({ entries, reports, freeDays: freeDaysByDate(freeDays) });
		}
	};
	const stops = [
		watchEntriesIn(db, uid, date, addDays(date, ABSENCE_DAYS_HORIZON), (value) => {
			entries = value;
			emit();
		}),
		watchReportsFrom(db, uid, isoWeekOf(date), (value) => {
			reports = value;
			emit();
		}),
		watchCollection(db, uid, freeDaysPath, freeDayCodec, (value) => {
			freeDays = value;
			emit();
		})
	];
	return () => stops.forEach((stop) => stop());
};
