// Follows what the week and its reports need (issue 20): the assignments with their codes and
// receivers, the week's entries and reports, the absence types and the free days.
import type { Firestore } from 'firebase/firestore';
import { useEffect, useState } from 'react';
import { watchEntriesIn } from '../../data/dag.ts';
import { absenceTypeCodec, assignmentCodec, freeDayCodec } from '../../data/dokument.ts';
import {
	absenceTypesPath,
	assignmentsPath,
	freeDaysPath,
	watchCollection
} from '../../data/installningar.ts';
import { watchWeekReports } from '../../data/reports.ts';
import { absenceCountings } from '../../domain/flex.ts';
import { freeDaysByDate } from '../../domain/helgdagar.ts';
import { addDays, daysOfWeek } from '../../domain/tid.ts';
import type {
	AbsenceType,
	Assignment,
	Entry,
	FreeDay,
	Id,
	IsoWeek,
	LegacyReceiver,
	LegacyReport,
	SickLeave,
	TimeCode,
	UtcMillis
} from '../../domain/types.ts';
import { weekView, type WeekView } from '../../domain/vecka.ts';
import { withSickLeaves } from '../../domain/sjukskrivning.ts';
import { useCodes, useReceivers, useSickLeaves } from '../lyssnare.ts';

export interface Week {
	/** Null until everything has come. */
	view: WeekView | null;
	assignments: Assignment[];
	codes: Record<Id, TimeCode[]>;
	/** Each assignment's receivers, by assignment id. */
	receivers: Record<Id, LegacyReceiver[]>;
	/** The entries in and around the week, once they have come, with the sick leaves' days in it. */
	entries: Entry[];
	/** The sick leaves (ADR 0025); null until they have come. */
	sickLeaves: SickLeave[] | null;
	absenceTypes: AbsenceType[];
	freeDays: ReturnType<typeof freeDaysByDate>;
	/** A listener failed: what is shown is the latest known. */
	failed: boolean;
}

/** A value that belongs to one week, so that the last week's does not show for the next. */
interface Of<T> {
	week: IsoWeek;
	value: T;
}

export function useVecka(db: Firestore, uid: Id, week: IsoWeek, now: UtcMillis): Week {
	const [assignments, setAssignments] = useState<Assignment[] | null>(null);
	const [absenceTypes, setAbsenceTypes] = useState<AbsenceType[] | null>(null);
	const [freeDays, setFreeDays] = useState<FreeDay[] | null>(null);
	const [entries, setEntries] = useState<Of<Entry[]> | null>(null);
	const [reports, setReports] = useState<Of<LegacyReport[]> | null>(null);
	const [failed, setFailed] = useState(false);
	const fail = () => setFailed(true);

	useEffect(
		() => watchCollection(db, uid, assignmentsPath, assignmentCodec, setAssignments),
		[db, uid]
	);
	useEffect(
		() => watchCollection(db, uid, absenceTypesPath, absenceTypeCodec, setAbsenceTypes),
		[db, uid]
	);
	useEffect(() => watchCollection(db, uid, freeDaysPath, freeDayCodec, setFreeDays), [db, uid]);
	useEffect(() => {
		const monday = daysOfWeek(week)[0]!;
		return watchEntriesIn(
			db,
			uid,
			monday,
			addDays(monday, 7),
			(value) => setEntries({ week, value }),
			fail
		);
	}, [db, uid, week]);
	useEffect(
		() => watchWeekReports(db, uid, week, (value) => setReports({ week, value }), fail),
		[db, uid, week]
	);
	const ids = (assignments ?? []).map((a) => a.id);
	const codes = useCodes(db, uid, ids);
	const receivers = useReceivers(db, uid, ids);

	const known = (assignments ?? []).every((a) => receivers[a.id] !== undefined);
	const days = freeDaysByDate(freeDays ?? []);
	const sickLeaves = useSickLeaves(db, uid, fail);
	const dates = daysOfWeek(week);
	const counted =
		entries?.week === week && sickLeaves && assignments && freeDays
			? withSickLeaves(
					entries.value,
					sickLeaves,
					{ assignments, freeDays: days },
					dates[6]!,
					dates[0]
				)
			: null;
	const view =
		assignments && absenceTypes && freeDays && counted && reports?.week === week && known
			? weekView({
					week,
					assignments,
					receivers,
					entries: counted,
					reports: reports.value,
					freeDays: days,
					countings: absenceCountings(absenceTypes),
					now
				})
			: null;
	return {
		view,
		assignments: assignments ?? [],
		codes,
		receivers,
		entries: counted ?? [],
		sickLeaves,
		absenceTypes: absenceTypes ?? [],
		freeDays: days,
		failed
	};
}
