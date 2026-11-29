// The interval sheet as the day view and the basis for a week (issue 102) open it: for an entry or
// a new one on a given day, with the codes that day offers plus the entry's own assignment, and
// saved through saveEntry, which logs a change in a sent week.
import type { Firestore } from 'firebase/firestore';
import { useState } from 'react';
import { newEntryId } from '../../data/dag.ts';
import { saveEntry } from '../../data/skrivning.ts';
import type { Span } from '../../domain/intervall.ts';
import { timerCodeGroups, type CodeChoice } from '../../domain/timer.ts';
import type {
	AbsenceType,
	Assignment,
	Entry,
	Id,
	IsoDate,
	Report,
	TimeCode
} from '../../domain/types.ts';
import { IntervallArk } from './IntervallArk';

export interface IntervallArkInput {
	db: Firestore;
	uid: Id;
	assignments: readonly Assignment[];
	codes: Readonly<Record<Id, readonly TimeCode[]>>;
	absenceTypes: readonly AbsenceType[];
	/** The entries around the day, for the overlap warning. */
	entries: readonly Entry[];
	/** The reports of the weeks an entry can touch, for the reason and the log. */
	reports: readonly Report[];
	online: boolean;
	/** Runs a save, so that the caller can say when it fails. */
	write: (save: () => Promise<void>) => void;
}

interface Sheet {
	date: IsoDate;
	entry: Entry | null;
	span: Span | null;
	choice: CodeChoice | null;
	newId: Id;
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
	) => setSheet({ date, entry, span, choice, newId: newEntryId(db, uid), key: Date.now() });

	const groups = (sheet: Sheet) => {
		const offered = timerCodeGroups(assignments, codes, sheet.date);
		// An entry on an ended or archived assignment can still be corrected.
		const own = sheet.entry && assignments.find((a) => a.id === sheet.entry!.assignmentId);
		if (!own || offered.some((g) => g.assignment.id === own.id)) return offered;
		return [...offered, { assignment: own, codes: [...(codes[own.id] ?? [])] }];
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
			onSave={(before, after, reason) =>
				input.write(() => saveEntry(db, uid, before, after, input.reports, reason))
			}
		/>
	);
	return { open, sheet: element };
}
