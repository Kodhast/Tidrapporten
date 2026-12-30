// The interval sheet as the day view and the basis for a week (issue 102) open it: for an entry or
// a new one on a given day, with the codes that day offers plus the entry's own assignment, and
// saved through saveEntry, which logs a change in a sent week. A new entry also reads the days
// ahead, so that whole-day absence can be added on several workdays (issue 118). A saved interval's
// Lunch and Ärende put a pause into it afterwards (issue 168), as from the timer.
import type { Firestore } from 'firebase/firestore';
import { useEffect, useState } from 'react';
import { newBreakId, newEntryId, watchDaysAhead, type DaysAhead } from '../../data/dag.ts';
import { saveEntries, saveEntry } from '../../data/skrivning.ts';
import { ABSENCE_DAYS_HORIZON, spanLabel } from '../../domain/dag.ts';
import type { Span } from '../../domain/intervall.ts';
import {
	intervalPauseStart,
	isIntervalEntry,
	parseIntervalPause,
	splitForPause,
	type IntervalEntry
} from '../../domain/pausefterhand.ts';
import { markedDay, overlappingBreak } from '../../domain/pauser.ts';
import { timerCodeGroups, type CodeChoice, type PauseKind } from '../../domain/timer.ts';
import { addDays, dateOf } from '../../domain/tid.ts';
import {
	inLeaveScope,
	partSickOn,
	scopeOf,
	sickLeaveIdOf,
	storedOnly,
	withSickLeaves
} from '../../domain/sjukskrivning.ts';
import type {
	AbsenceType,
	Assignment,
	Break,
	Entry,
	Id,
	IsoDate,
	SickLeave,
	TimeCode
} from '../../domain/types.ts';
import { usesReceivers } from '../../domain/mottagare.ts';
import { IntervallArk } from './IntervallArk';
import { entryChange, withWeeks, type LockSource } from '../../domain/lasning.ts';
import { href } from '../rutter.ts';
import { lastLength, PausArk } from '../start/PausArk';
import type { PauseDay } from './usePausEfterhand';

/**
 * Every assignment when whole-day absence is on the employment: the account has receivers on the
 * top level (ADR 0024), which the locks carry. Otherwise undefined, and absence is as before.
 */
export const employmentOf = (
	locks: LockSource,
	assignments: readonly Assignment[]
): readonly Assignment[] | undefined =>
	'weeks' in locks && usesReceivers(locks.periods.receivers) ? assignments : undefined;

export interface IntervallArkInput {
	db: Firestore;
	uid: Id;
	assignments: readonly Assignment[];
	codes: Readonly<Record<Id, readonly TimeCode[]>>;
	absenceTypes: readonly AbsenceType[];
	/** The entries around the day, for the overlap warning; a sick leave's days are passed over. */
	entries: readonly Entry[];
	/** The sick leaves (ADR 0025), whose days absence on several workdays passes over. */
	sickLeaves: readonly SickLeave[];
	/** The reports of the weeks an entry can touch, for the reason and the log. */
	reports: LockSource;
	online: boolean;
	/** The running timer's entry among `entries`, which an overlap's button cannot change. */
	runningId?: Id | null;
	/** Runs a save, so that the caller can say when it fails. */
	write: (save: () => Promise<void>) => void;
	/**
	 * The day the sheet's intervals are on, with its pauses: a saved interval then offers Lunch and
	 * Ärende (issue 168). Without it, no pause is offered.
	 */
	pauseDay?: PauseDay;
	/** The pauses of their own an interval is saved beside (issue 210), where there is no `pauseDay`. */
	breaks?: readonly Break[];
}

/** A lunch or an errand that is put into a saved interval (issue 168). */
interface Pausing {
	kind: PauseKind;
	entry: IntervalEntry;
	key: number;
}

interface Sheet {
	date: IsoDate;
	entry: Entry | null;
	span: Span | null;
	/** `span` is a gap that is filled. */
	fillsGap: boolean;
	choice: CodeChoice | null;
	newId: Id;
	/** The second part's id when an overlapped interval is split (issue 117). */
	splitId: Id;
	/** A new key for each opening, so the form starts over. */
	key: number;
}

export function useIntervallArk(input: IntervallArkInput) {
	const { db, uid, assignments, codes } = input;
	const [sheet, setSheet] = useState<Sheet | null>(null);
	const [pausing, setPausing] = useState<Pausing | null>(null);

	const open = (
		date: IsoDate,
		entry: Entry | null,
		span: Span | null = null,
		choice: CodeChoice | null = null,
		fillsGap = false
	) => {
		// A sick leave's time is changed in the leave (ADR 0025).
		const leaveId = entry && sickLeaveIdOf(entry);
		if (leaveId) {
			location.hash = href({ view: 'sjuk', id: leaveId });
			return;
		}
		setSheet({
			date,
			entry,
			span,
			fillsGap,
			choice,
			newId: newEntryId(db, uid),
			splitId: newEntryId(db, uid),
			key: Date.now()
		});
	};

	const groups = (sheet: Sheet) => {
		const offered = timerCodeGroups(assignments, codes, sheet.date);
		// An entry on an ended or archived assignment can still be corrected.
		const own = sheet.entry && assignments.find((a) => a.id === sheet.entry!.assignmentId);
		if (!own || offered.some((g) => g.assignment.id === own.id)) return offered;
		return [...offered, { assignment: own, codes: [...(codes[own.id] ?? [])] }];
	};

	const weeksAhead = useDaysAhead(db, uid, sheet && !sheet.entry ? sheet.date : null);
	// The weeks ahead with the periods' locks, which hold every period (ADR 0024).
	const ahead = weeksAhead && {
		...weeksAhead,
		entries: withSickLeaves(
			weeksAhead.entries,
			input.sickLeaves,
			{ assignments, freeDays: weeksAhead.freeDays },
			addDays(sheet!.date, ABSENCE_DAYS_HORIZON),
			sheet!.date
		),
		reports: withWeeks(input.reports, weeksAhead.reports)
	};

	const pauseDay = input.pauseDay;
	const pauseSheet =
		pausing && pauseDay ? (
			<PausArk
				key={pausing.key}
				kind={pausing.kind}
				start={intervalPauseStart(pausing.kind, pausing.entry.time, lastLength(pausing.kind))}
				subtitle={`Räknas av från ${spanLabel(pausing.entry.time)}, som delas runt pausen.`}
				parse={(start, minutes) => {
					const result = parseIntervalPause(start, minutes, pausing.entry.time);
					if ('error' in result) return result;
					const span = { start: result.pause.from, end: result.pause.until };
					// The day's pauses and old mark are known only for the day shown.
					if (dateOf(span.start) !== pauseDay.date || dateOf(span.end - 1) !== pauseDay.date) {
						return { error: 'Lägg pausen på dagen som visas' };
					}
					const other = overlappingBreak(pauseDay.pauses.breaks, span, null);
					return other ? { error: `Pausen överlappar ${spanLabel(other)}` } : result;
				}}
				locked={entryChange(pausing.entry, null, input.reports).logged}
				online={input.online}
				onSave={(pause, reason) => {
					const { entry, kind } = pausing;
					const marked = markedDay(pauseDay.entries, pauseDay.pauses, pauseDay.date, null);
					input.write(() =>
						saveEntries(
							db,
							uid,
							splitForPause(entry, pause, newEntryId(db, uid)),
							input.reports,
							reason,
							{
								before: null,
								after: { id: newBreakId(db, uid), start: pause.from, end: pause.until, kind },
								marked
							}
						)
					);
				}}
				onClose={() => setPausing(null)}
			/>
		) : null;

	// The entry's own employer's assignments, whose leave can have part of the day.
	const entryOn = assignments.find((a) => a.id === sheet?.entry?.assignmentId);
	const besideSick =
		entryOn !== undefined &&
		partSickOn(
			input.entries,
			assignments.filter((a) => inLeaveScope(scopeOf(entryOn), a)),
			sheet!.date
		) > 0;
	const element = sheet && (
		<IntervallArk
			key={sheet.key}
			isOpen
			onOpenChange={(isOpen) => !isOpen && setSheet(null)}
			date={sheet.date}
			entry={sheet.entry}
			newId={sheet.newId}
			span={sheet.span}
			fillsGap={sheet.fillsGap}
			choice={sheet.choice}
			groups={groups(sheet)}
			absenceTypes={input.absenceTypes.filter((t) => !t.archived).sort((a, b) => a.order - b.order)}
			entries={storedOnly(input.entries)}
			reports={input.reports}
			online={input.online}
			splitId={sheet.splitId}
			breaks={pauseDay?.pauses.breaks ?? input.breaks}
			newPartId={() => newEntryId(db, uid)}
			runningId={input.runningId ?? null}
			besideSick={besideSick}
			onSave={(before, after, reason, others) =>
				input.write(() =>
					others.length > 0
						? saveEntries(db, uid, [[before, after], ...others], input.reports, reason)
						: saveEntry(db, uid, before, after, input.reports, reason)
				)
			}
			ahead={ahead}
			employment={employmentOf(input.reports, assignments)}
			onPause={
				pauseDay && sheet.entry && pausable(sheet.entry, input.runningId ?? null)
					? (kind) => setPausing({ kind, entry: sheet.entry as IntervalEntry, key: Date.now() })
					: undefined
			}
			onSickLeave={
				sheet.entry
					? undefined
					: () => {
							location.hash = href({ view: 'sjuk', id: null, date: sheet.date });
						}
			}
			onSaveDays={(entries, reason) =>
				input.write(() =>
					saveEntries(
						db,
						uid,
						entries.map((entry, i) => [
							null,
							{ ...entry, id: i === 0 ? entry.id : newEntryId(db, uid) }
						]),
						ahead?.reports ?? [],
						reason
					)
				)
			}
		/>
	);
	return { open, sheet: element ?? pauseSheet };
}

/** A saved interval with a code, not the running timer's, can take a pause afterwards (issue 168). */
const pausable = (entry: Entry, runningId: Id | null): entry is IntervalEntry =>
	isIntervalEntry(entry) && entry.subject.kind === 'code' && entry.id !== runningId;

/** The days ahead while a new entry's sheet is open on `date` (issue 118); null while they load. */
function useDaysAhead(db: Firestore, uid: Id, date: IsoDate | null): DaysAhead | null {
	const [ahead, setAhead] = useState<{ date: IsoDate; value: DaysAhead } | null>(null);
	useEffect(() => {
		if (!date) return;
		return watchDaysAhead(db, uid, date, (value) => setAhead({ date, value }));
	}, [db, uid, date]);
	return date && ahead?.date === date ? ahead.value : null;
}
