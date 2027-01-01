// Follows what the guide for a period needs (ADR 0024, issue 149): the receiver and its report,
// the assignments in its scope with their codes, and the period's entries and pauses.
import type { Firestore } from 'firebase/firestore';
import { useEffect, useState } from 'react';
import { watchBreaksIn, watchEntriesIn } from '../../data/dag.ts';
import {
	absenceTypeCodec,
	assignmentCodec,
	customerCodec,
	employerCodec,
	freeDayCodec
} from '../../data/dokument.ts';
import {
	absenceTypesPath,
	assignmentsPath,
	customersPath,
	employersPath,
	freeDaysPath,
	watchCollection
} from '../../data/installningar.ts';
import { watchTimer } from '../../data/timer.ts';
import { freeDaysByDate } from '../../domain/helgdagar.ts';
import { periodReportId } from '../../domain/periodforslag.ts';
import { periodProblem, suggestedEnd } from '../../domain/rapportperiod.ts';
import { withSickLeaves } from '../../domain/sjukskrivning.ts';
import { addDays } from '../../domain/tid.ts';
import type {
	AbsenceType,
	Assignment,
	Break,
	Customer,
	Employer,
	Entry,
	FreeDay,
	Id,
	IsoDate,
	Receiver,
	Report,
	SickLeave,
	TimeCode,
	Timer
} from '../../domain/types.ts';
import { useCodes, usePeriodData, useSickLeaves } from '../lyssnare.ts';

export interface PeriodData {
	receiver: Receiver;
	/** Every receiver on the top level and every report per period. */
	receivers: Receiver[];
	reports: Report[];
	/** The stored report of the period: a draft, or a sent or unlocked one. */
	stored: Report | null;
	to: IsoDate;
	assignments: Assignment[];
	codes: Record<Id, TimeCode[]>;
	customers: Customer[];
	employers: Employer[];
	absenceTypes: AbsenceType[];
	freeDays: ReturnType<typeof freeDaysByDate>;
	/** The period's entries, with the sick leaves' days in it. */
	entries: Entry[];
	sickLeaves: SickLeave[];
	breaks: Break[];
	timer: Timer | null;
}

export interface Rapportera {
	/** Null while it loads; 'missing' when the receiver does not exist. */
	data: PeriodData | 'missing' | null;
	/** A listener failed: what is shown is the latest known. */
	failed: boolean;
}

/** A value that belongs to one span of days, so that the last span's does not show for the next. */
interface Of<T> {
	key: string;
	value: T;
}

export function useRapportera(db: Firestore, uid: Id, receiverId: Id, from: IsoDate): Rapportera {
	const [assignments, setAssignments] = useState<Assignment[] | null>(null);
	const [customers, setCustomers] = useState<Customer[] | null>(null);
	const [employers, setEmployers] = useState<Employer[] | null>(null);
	const [absenceTypes, setAbsenceTypes] = useState<AbsenceType[] | null>(null);
	const [freeDays, setFreeDays] = useState<FreeDay[] | null>(null);
	const [entries, setEntries] = useState<Of<Entry[]> | null>(null);
	const [breaks, setBreaks] = useState<Of<Break[]> | null>(null);
	const [timer, setTimer] = useState<Timer | null | undefined>(undefined);
	const [failed, setFailed] = useState(false);
	const fail = () => setFailed(true);

	useEffect(
		() => watchCollection(db, uid, assignmentsPath, assignmentCodec, setAssignments),
		[db, uid]
	);
	useEffect(() => watchCollection(db, uid, customersPath, customerCodec, setCustomers), [db, uid]);
	useEffect(() => watchCollection(db, uid, employersPath, employerCodec, setEmployers), [db, uid]);
	useEffect(
		() => watchCollection(db, uid, absenceTypesPath, absenceTypeCodec, setAbsenceTypes),
		[db, uid]
	);
	useEffect(() => watchCollection(db, uid, freeDaysPath, freeDayCodec, setFreeDays), [db, uid]);
	useEffect(() => watchTimer(db, uid, setTimer, () => setTimer(null)), [db, uid]);
	const periods = usePeriodData(db, uid, fail);
	const sickLeaves = useSickLeaves(db, uid, fail);
	const codes = useCodes(
		db,
		uid,
		(assignments ?? []).map((a) => a.id)
	);

	const receiver = periods?.receivers.find((r) => r.id === receiverId);
	const stored = periods?.reports.find((r) => r.id === periodReportId(receiverId, from)) ?? null;
	// The end the draft or the sent report has, else the suggested one.
	const to = !receiver
		? null
		: stored && periodProblem(from, stored.to) === null
			? stored.to
			: suggestedEnd(from, receiver.breakAtMonthEnd);
	const key = `${from}_${to}`;
	useEffect(() => {
		if (to === null) return;
		const stops = [
			watchEntriesIn(db, uid, from, addDays(to, 1), (value) => setEntries({ key, value }), fail),
			watchBreaksIn(db, uid, from, to, (value) => setBreaks({ key, value }), fail)
		];
		return () => stops.forEach((stop) => stop());
		// `key` holds `from` and `to`.
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [db, uid, key]);

	if (periods && !receiver) return { data: 'missing', failed };
	const known = (assignments ?? []).every((a) => codes[a.id] !== undefined);
	if (
		!periods ||
		!receiver ||
		to === null ||
		!assignments ||
		!customers ||
		!employers ||
		!absenceTypes ||
		!freeDays ||
		!sickLeaves ||
		timer === undefined ||
		entries?.key !== key ||
		breaks?.key !== key ||
		!known
	)
		return { data: null, failed };
	const days = freeDaysByDate(freeDays);
	return {
		data: {
			receiver,
			receivers: periods.receivers,
			reports: periods.reports,
			stored,
			to,
			assignments,
			codes,
			customers,
			employers,
			absenceTypes,
			freeDays: days,
			entries: withSickLeaves(entries.value, sickLeaves, { assignments, freeDays: days }, to, from),
			sickLeaves,
			breaks: breaks.value,
			timer
		},
		failed
	};
}
