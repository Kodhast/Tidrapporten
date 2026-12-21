// The interval sheet as the day view and the basis for a week (issue 102) open it: for an entry or
// a new one on a given day, with the codes that day offers plus the entry's own assignment, and
// saved through saveEntry, which logs a change in a sent week. A new entry also reads the days
// ahead, so that whole-day absence can be added on several workdays (issue 118).
import type { Firestore } from 'firebase/firestore';
import { useEffect, useState } from 'react';
import { newEntryId, watchDaysAhead, type DaysAhead } from '../../data/dag.ts';
import { saveEntries, saveEntry } from '../../data/skrivning.ts';
import type { Span } from '../../domain/intervall.ts';
import { timerCodeGroups, type CodeChoice } from '../../domain/timer.ts';
import type { AbsenceType, Assignment, Entry, Id, IsoDate, TimeCode } from '../../domain/types.ts';
import { usesReceivers } from '../../domain/mottagare.ts';
import { IntervallArk } from './IntervallArk';
import { withWeeks, type LockSource } from '../../domain/lasning.ts';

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
	/** The entries around the day, for the overlap warning. */
	entries: readonly Entry[];
	/** The reports of the weeks an entry can touch, for the reason and the log. */
	reports: LockSource;
	online: boolean;
	/** The running timer's entry among `entries`, which an overlap's button cannot change. */
	runningId?: Id | null;
	/** Runs a save, so that the caller can say when it fails. */
	write: (save: () => Promise<void>) => void;
}

interface Sheet {
	date: IsoDate;
	entry: Entry | null;
	span: Span | null;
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

	const open = (
		date: IsoDate,
		entry: Entry | null,
		span: Span | null = null,
		choice: CodeChoice | null = null
	) =>
		setSheet({
			date,
			entry,
			span,
			choice,
			newId: newEntryId(db, uid),
			splitId: newEntryId(db, uid),
			key: Date.now()
		});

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
		reports: withWeeks(input.reports, weeksAhead.reports)
	};

	const element = sheet && (
		<IntervallArk
			key={sheet.key}
			isOpen
			onOpenChange={(isOpen) => !isOpen && setSheet(null)}
			date={sheet.date}
			entry={sheet.entry}
			newId={sheet.newId}
			span={sheet.span}
			choice={sheet.choice}
			groups={groups(sheet)}
			absenceTypes={input.absenceTypes.filter((t) => !t.archived).sort((a, b) => a.order - b.order)}
			entries={input.entries}
			reports={input.reports}
			online={input.online}
			splitId={sheet.splitId}
			runningId={input.runningId ?? null}
			onSave={(before, after, reason, others) =>
				input.write(() =>
					others.length > 0
						? saveEntries(db, uid, [[before, after], ...others], input.reports, reason)
						: saveEntry(db, uid, before, after, input.reports, reason)
				)
			}
			ahead={ahead}
			employment={employmentOf(input.reports, assignments)}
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
	return { open, sheet: element };
}

/** The days ahead while a new entry's sheet is open on `date` (issue 118); null while they load. */
function useDaysAhead(db: Firestore, uid: Id, date: IsoDate | null): DaysAhead | null {
	const [ahead, setAhead] = useState<{ date: IsoDate; value: DaysAhead } | null>(null);
	useEffect(() => {
		if (!date) return;
		return watchDaysAhead(db, uid, date, (value) => setAhead({ date, value }));
	}, [db, uid, date]);
	return date && ahead?.date === date ? ahead.value : null;
}
