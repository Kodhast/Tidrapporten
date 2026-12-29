// Listeners the views share: the codes and the receivers of every assignment, and the time.
import type { Firestore } from 'firebase/firestore';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
	codeCodec,
	legacyReceiverCodec,
	receiverCodec,
	sickLeaveCodec,
	type Codec
} from '../data/dokument.ts';
import {
	codesPath,
	receiversPath,
	sickLeavesPath,
	watchCollection
} from '../data/installningar.ts';
import { scopedReceiversPath, watchPeriodReports } from '../data/periodrapporter.ts';
import type { LockSource } from '../domain/lasning.ts';
import type {
	Assignment,
	Id,
	LegacyReceiver,
	LegacyReport,
	Receiver,
	Report,
	SickLeave,
	TimeCode,
	UtcMillis
} from '../domain/types.ts';

/** A collection under each assignment, by assignment id; an id is missing until its values come. */
const usePerAssignment = <T>(
	db: Firestore,
	uid: Id,
	assignmentIds: readonly Id[],
	path: (assignmentId: Id) => string,
	codec: Codec<T>
) => {
	const [values, setValues] = useState<Record<Id, T[]>>({});
	const key = assignmentIds.join(',');
	useEffect(() => {
		const stops = key
			.split(',')
			.filter(Boolean)
			.map((id) =>
				watchCollection(
					db,
					uid,
					path(id),
					codec,
					(list) => setValues((v) => ({ ...v, [id]: list })),
					id
				)
			);
		return () => stops.forEach((stop) => stop());
		// The path and the codec are module constants.
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [db, uid, key]);
	return values;
};

/** The codes of every assignment, by assignment id. */
export const useCodes = (db: Firestore, uid: Id, assignmentIds: readonly Id[]) =>
	usePerAssignment<TimeCode>(db, uid, assignmentIds, codesPath, codeCodec);

/** The receivers of every assignment, by assignment id. */
export const useReceivers = (db: Firestore, uid: Id, assignmentIds: readonly Id[]) =>
	usePerAssignment<LegacyReceiver>(db, uid, assignmentIds, receiversPath, legacyReceiverCodec);

/**
 * The sick leaves (ADR 0025), whose days every view that counts time adds with `withSickLeaves`;
 * null until they have come. A failed read gives none rather than a view that waits, and `onError`
 * says that something is missing.
 */
export const useSickLeaves = (db: Firestore, uid: Id, onError?: () => void): SickLeave[] | null => {
	const [leaves, setLeaves] = useState<SickLeave[] | null>(null);
	const failed = useRef(onError);
	useEffect(() => {
		failed.current = onError;
	});
	useEffect(
		() =>
			watchCollection(db, uid, sickLeavesPath, sickLeaveCodec, setLeaves, undefined, () => {
				setLeaves((known) => known ?? []);
				failed.current?.();
			}),
		[db, uid]
	);
	return leaves;
};

/** The receivers on the top level and their reports per period (ADR 0024). */
export interface PeriodData {
	receivers: Receiver[];
	reports: Report[];
}

const NO_PERIODS: PeriodData = { receivers: [], reports: [] };

/**
 * The receivers on the top level, archived ones too since their sent periods still lock, and
 * every report per period; null until they have come. An account without such receivers follows
 * no reports. `onError` is called when either cannot be read: the views wait for them, so that
 * nothing is saved without the locks, and must say why they wait.
 */
export const usePeriodData = (db: Firestore, uid: Id, onError?: () => void): PeriodData | null => {
	const [receivers, setReceivers] = useState<Receiver[] | null>(null);
	const [reports, setReports] = useState<Report[] | null>(null);
	// The latest callback, so that a new one each render does not start the listeners again.
	const failed = useRef(onError);
	useEffect(() => {
		failed.current = onError;
	});
	const fail = () => failed.current?.();
	useEffect(
		() =>
			watchCollection(db, uid, scopedReceiversPath, receiverCodec, setReceivers, undefined, fail),
		[db, uid]
	);
	const any = receivers !== null && receivers.length > 0;
	useEffect(() => {
		if (!any) return;
		// Every report, as the flex counts against each sent period.
		return watchPeriodReports(db, uid, '', setReports, fail);
	}, [db, uid, any]);
	// The same object until the values change, so that what is built on it can be remembered.
	return useMemo(() => {
		if (receivers === null) return null;
		if (!any) return NO_PERIODS;
		return reports === null ? null : { receivers, reports };
	}, [receivers, reports, any]);
};

/** What can lock an entry: the reports per week, with the periods' locks when the account has them. */
const locksOf = (
	weeks: readonly LegacyReport[],
	assignments: readonly Assignment[],
	periods: PeriodData
): LockSource =>
	periods.receivers.length > 0 ? { weeks, periods: { ...periods, assignments } } : weeks;

/**
 * What can lock an entry in a view (ADR 0024): the reports per week the view follows, with the
 * periods' locks. Null until the reports, the periods and the assignments have all come: a
 * period locks a day through the assignment, so without them nothing would be locked.
 */
export const useLocks = (
	db: Firestore,
	uid: Id,
	weeks: readonly LegacyReport[] | null,
	assignments: readonly Assignment[] | null,
	onError: () => void
): { locks: LockSource | null; periodData: PeriodData | null } => {
	const periodData = usePeriodData(db, uid, onError);
	const locks = useMemo(
		() =>
			weeks === null || assignments === null || periodData === null
				? null
				: locksOf(weeks, assignments, periodData),
		[weeks, assignments, periodData]
	);
	return { locks, periodData };
};

const MINUTE = 60_000;

/** The time, moved on at each whole minute and when the app is shown again. */
export const useNow = (): UtcMillis => {
	const [now, setNow] = useState(() => Date.now());
	useEffect(() => {
		let timeout: ReturnType<typeof setTimeout>;
		const tick = () => {
			setNow(Date.now());
			timeout = setTimeout(tick, MINUTE - (Date.now() % MINUTE));
		};
		timeout = setTimeout(tick, MINUTE - (Date.now() % MINUTE));
		const shown = () => {
			if (document.visibilityState === 'visible') setNow(Date.now());
		};
		document.addEventListener('visibilitychange', shown);
		return () => {
			clearTimeout(timeout);
			document.removeEventListener('visibilitychange', shown);
		};
	}, []);
	return now;
};
