// Connects a sick leave to Firestore (issue 187, ADR 0025): the leaves, the assignments, the days
// off, and every entry and report, which say what the leave runs into and what is sent. A change is
// saved with its log entry, after a question when other absence is changed (ADR 0027) or a sent day is.
import { Notice, TopBar } from '@kodhast/web-ui-react';
import type { Firestore } from 'firebase/firestore';
import { useEffect, useState } from 'react';
import {
	absenceTypeCodec,
	assignmentCodec,
	employerCodec,
	freeDayCodec
} from '../../data/dokument.ts';
import {
	absenceTypesPath,
	assignmentsPath,
	employersPath,
	freeDaysPath,
	watchCollection
} from '../../data/installningar.ts';
import { newSickLeaveId, saveSickLeave } from '../../data/skrivning.ts';
import { watchEntries, watchReports } from '../../data/timer.ts';
import { freeDaysByDate } from '../../domain/helgdagar.ts';
import { SICK_TYPE_ID } from '../../domain/sjuk.ts';
import {
	lastSickPayDate,
	leaveChangeIsLocked,
	SICK_LEAVE_AHEAD,
	workdayNorm
} from '../../domain/sjukskrivning.ts';
import { leaveEffects, type LeaveEffect } from '../../domain/sjukplats.ts';
import { hasSeveralScopes, scopeNameOf, scopesOn } from '../../domain/sjuklista.ts';
import { addDays, dateOf } from '../../domain/tid.ts';
import type {
	AbsenceType,
	Assignment,
	Employer,
	Entry,
	FreeDay,
	Id,
	IsoDate,
	LegacyReport,
	SickLeave
} from '../../domain/types.ts';
import { OfflineIcon, WarningIcon } from '../ikoner';
import { SaveFailed, useSave } from '../installningar/delar';
import { useLocks, useNow, useSickLeaves } from '../lyssnare.ts';
import { goBackToOpener, replaceRoute } from '../rutter.ts';
import { BekraftaArk } from './BekraftaArk';
import { NySjukVy, type ScopeChoice } from './NySjukVy';
import { SjukVy } from './SjukVy';

export interface SjukRuttProps {
	db: Firestore;
	uid: Id;
	/** Null: a new sick leave. */
	id: Id | null;
	/** The day a new one begins on; today when it is not given. */
	date?: IsoDate;
	online: boolean;
}

/** A change that waits for an answer: the leave after it, and the other absence it moves. */
interface Asking {
	after: SickLeave | null;
	/** Days the owner chooses for. */
	conflicts: LeaveEffect[];
	/** Days that follow with the change. */
	adjusted: LeaveEffect[];
	key: number;
}

const back = () => goBackToOpener(['idag', 'dag', 'underlag', 'sjukskrivningar']);

export function SjukRutt({ db, uid, id, date, online }: SjukRuttProps) {
	const today = dateOf(useNow());
	const [assignments, setAssignments] = useState<Assignment[] | null>(null);
	const [employers, setEmployers] = useState<Employer[] | null>(null);
	const [absenceTypes, setAbsenceTypes] = useState<AbsenceType[] | null>(null);
	const [freeDays, setFreeDays] = useState<FreeDay[] | null>(null);
	const [entries, setEntries] = useState<Entry[] | null>(null);
	const [weekReports, setReports] = useState<LegacyReport[] | null>(null);
	// Without the entries or the leaves nothing may be saved: what is replaced would not be known.
	const [failed, setFailed] = useState(false);
	const [asking, setAsking] = useState<Asking | null>(null);
	const save = useSave();
	const fail = () => setFailed(true);
	useEffect(
		() => watchCollection(db, uid, assignmentsPath, assignmentCodec, setAssignments),
		[db, uid]
	);
	useEffect(() => watchCollection(db, uid, employersPath, employerCodec, setEmployers), [db, uid]);
	useEffect(
		() => watchCollection(db, uid, absenceTypesPath, absenceTypeCodec, setAbsenceTypes),
		[db, uid]
	);
	useEffect(() => watchCollection(db, uid, freeDaysPath, freeDayCodec, setFreeDays), [db, uid]);
	useEffect(() => watchEntries(db, uid, setEntries, fail), [db, uid]);
	useEffect(() => watchReports(db, uid, setReports, fail), [db, uid]);
	const leaves = useSickLeaves(db, uid, fail);
	const { locks } = useLocks(db, uid, weekReports, assignments, fail);

	const title = id === null ? 'Ny sjukskrivning' : 'Sjukskrivning';
	const notices = (
		<>
			{!online && (
				<Notice
					tone="ton-las"
					icon={<OfflineIcon />}
					title="Ingen anslutning"
					detail="Sjukskrivningen kan ändras när nätet är tillbaka."
				/>
			)}
			{failed && (
				<Notice
					tone="ton-fel"
					icon={<WarningIcon />}
					title="Det gick inte att läsa allt"
					detail="Sjukskrivningen kan inte ändras förrän det går. Öppna vyn igen."
				/>
			)}
			<SaveFailed failed={save.failed} />
		</>
	);
	const leave = id === null ? null : (leaves?.find((l) => l.id === id) ?? null);
	if (
		!assignments ||
		!employers ||
		!absenceTypes ||
		!freeDays ||
		!entries ||
		!leaves ||
		!locks ||
		(id !== null && !leave)
	) {
		return (
			<>
				<TopBar title={title} onBack={back} />
				<div className="innehall">
					{notices}
					{leaves && id !== null && !leave && !failed && (
						<p className="kh-text-body">Sjukskrivningen finns inte.</p>
					)}
				</div>
			</>
		);
	}

	const context = { assignments, freeDays: freeDaysByDate(freeDays) };
	/** What is written when the days in `chosen` get their sick time and the others keep their absence. */
	const answered = ({ after, conflicts, adjusted }: Asking, chosen: readonly IsoDate[]) => ({
		after: after && {
			...after,
			exceptDates: [
				...after.exceptDates,
				...conflicts.map((c) => c.date).filter((d) => !chosen.includes(d))
			].sort()
		},
		changes: [...conflicts.filter((c) => chosen.includes(c.date)), ...adjusted].flatMap(
			(c) => c.changes
		)
	});
	const isLocked = (question: Asking, chosen: readonly IsoDate[]) => {
		const { after, changes } = answered(question, chosen);
		return leaveChangeIsLocked(
			leave,
			after,
			entries,
			changes,
			context,
			locks,
			// A period can be sent before it ends.
			addDays(today, SICK_LEAVE_AHEAD)
		);
	};
	const write = async (question: Asking, chosen: readonly IsoDate[], reason: string) => {
		const { after, changes } = answered(question, chosen);
		setAsking(null);
		if (
			!(await save.run(() =>
				saveSickLeave(db, uid, { before: leave, after, changes, reason }, locks)
			))
		)
			return;
		if (!after) back();
		else if (id === null) replaceRoute({ view: 'sjuk', id: after.id });
	};
	const change = (after: SickLeave | null) => {
		// Without an end only the nearest days are asked about: a vacation months ahead stays, and
		// goes before the sick time until it is changed.
		const last = addDays(after && after.from > today ? after.from : today, SICK_LEAVE_AHEAD);
		const { conflicts, adjusted } = leaveEffects(
			leave,
			after,
			entries,
			absenceTypes,
			context,
			after?.to === null ? last : null
		);
		const question: Asking = {
			after,
			conflicts: conflicts.filter(
				(c) =>
					after?.to !== null ||
					c.date <= last ||
					// Absence in hours does not go before the sick time as a whole day does.
					c.entries.some((e) => e.time.kind !== 'allDay')
			),
			adjusted,
			key: (asking?.key ?? 0) + 1
		};
		if (question.conflicts.length > 0 || adjusted.length > 0 || isLocked(question, []))
			setAsking(question);
		else void write(question, [], '');
	};
	const canSave = online && !failed && !save.pending;
	const sheet = asking && (
		<BekraftaArk
			key={asking.key}
			conflicts={asking.conflicts}
			adjusted={asking.adjusted}
			context={context}
			absenceTypes={absenceTypes}
			isLocked={(chosen) => isLocked(asking, chosen)}
			online={online}
			onSave={(chosen, reason) => void write(asking, chosen, reason)}
			onClose={() => setAsking(null)}
		/>
	);

	const scopes = (day: IsoDate): ScopeChoice[] =>
		scopesOn(assignments, day).map(({ scope }) => ({
			key: scope.employerId ?? scope.assignmentId!,
			name: scopeNameOf(scope, assignments, employers),
			scope
		}));

	if (!leave) {
		return (
			<NySjukVy
				from={date ?? today}
				scopes={scopes}
				dayNorm={(scope, day) => workdayNorm(scope, assignments, day)}
				leaves={leaves}
				canSave={canSave}
				pending={save.pending}
				notices={notices}
				onSave={(value) =>
					change({
						...value,
						id: newSickLeaveId(db, uid),
						absenceTypeId: SICK_TYPE_ID,
						lastChangeId: null
					})
				}
				onBack={back}
				sheet={sheet}
			/>
		);
	}
	return (
		<SjukVy
			leave={leave}
			leaves={leaves}
			today={today}
			scopeName={
				hasSeveralScopes([leave], assignments, today)
					? scopeNameOf(leave, assignments, employers)
					: null
			}
			lastSickPay={lastSickPayDate(leave, leaves, entries, assignments)}
			dayNorm={(day) => workdayNorm(leave, assignments, day)}
			canSave={canSave}
			notices={notices}
			onChange={change}
			onBack={back}
			sheet={sheet}
		/>
	);
}
