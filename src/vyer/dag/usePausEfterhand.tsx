// The sheet for a pause that has been (issues 115 and 116), as the start page and the day view open
// it: a press on a pause row finds the intervals around it, if any, and saves the pause of its own
// (ADR 0022) with movePause, saveEntries or savePauses; the intervals' changes are logged in a sent
// week. The same changes serve the swipe's Radera (pauseDeletion) and a gap's Paus (newPause).
import type { Firestore } from 'firebase/firestore';
import { useState } from 'react';
import { newBreakId, unmarkDay } from '../../data/dag.ts';
import {
	movePause,
	saveEntries,
	savePauses,
	type MarkedDay,
	type PauseWrite
} from '../../data/skrivning.ts';
import { gapNeighbours, spanLabel, withEnd, type DayRow, type PauseRow } from '../../domain/dag.ts';
import type { Span } from '../../domain/intervall.ts';
import { entryChange, type LockSource } from '../../domain/lasning.ts';
import { markedDay, overlappingBreak, type DayPauses } from '../../domain/pauser.ts';
import { timerEntry } from '../../domain/timer.ts';
import type { Break, BreakKind, Entry, Id, IsoDate, Timer } from '../../domain/types.ts';
import { PausEfterhand } from './PausEfterhand';

type Interval = Entry & { time: Span };

const isInterval = (entry: Entry): entry is Interval => entry.time.kind === 'interval';

/** The day a pause is on, as the sheet and the swipe need it. */
export interface PauseDay {
	/** The day shown, whose old mark a change goes by. */
	date: IsoDate;
	/** The day's entries, the running timer's included. */
	entries: readonly Entry[];
	pauses: DayPauses;
}

/** The intervals the pause lies between, or null. */
export const pauseNeighbours = (
	rows: readonly DayRow[],
	row: Span
): { before: Interval; after: Interval } | null => {
	const around = gapNeighbours(rows, row);
	return around && isInterval(around.before) && isInterval(around.after)
		? { before: around.before, after: around.after }
		: null;
};

/** The old mark of the day shown, for a write that changes the pause `except`. */
const markOf = (day: PauseDay, except: Span | null): MarkedDay | null =>
	markedDay(day.entries, day.pauses, day.date, except);

/** The pause as a post of its own after a change to `span` and `kind`: the same post, or a new one for a gap on a marked day. */
const changed = (db: Firestore, uid: Id, row: PauseRow, span: Span, kind: BreakKind): Break => ({
	id: row.pause?.id ?? newBreakId(db, uid),
	kind,
	start: span.start,
	end: span.end
});

/**
 * What deleting the pause in `row` writes (issue 115, ADR 0022): between two intervals, the one
 * before runs up to the one after, logged in a sent week; else only the pause goes. Also what the
 * swipe's question says and whether it needs a reason.
 */
export const pauseDeletion = (
	db: Firestore,
	uid: Id,
	rows: readonly DayRow[],
	row: PauseRow,
	day: PauseDay,
	reports: LockSource
): {
	run: (reason: string) => Promise<void>;
	locked: boolean;
	longer: Entry | null;
	before: Entry | null;
} => {
	const around = pauseNeighbours(rows, row);
	const pause: PauseWrite = { before: row.pause, after: null, marked: markOf(day, row) };
	if (!around) {
		return { run: () => savePauses(db, uid, pause), locked: false, longer: null, before: null };
	}
	const longer = withEnd(around.before, around.after.time.start);
	return {
		run: (reason) => saveEntries(db, uid, [[around.before, longer]], reports, reason, pause),
		locked: entryChange(around.before, longer, reports).logged,
		longer,
		before: around.before
	};
};

/** Makes a gap a pause of its own with the kind other (ADR 0022: Paus on a gap). */
export const newPause = (db: Firestore, uid: Id, gap: Span, day: PauseDay): Promise<void> =>
	savePauses(db, uid, {
		before: null,
		after: { id: newBreakId(db, uid), start: gap.start, end: gap.end, kind: 'other' },
		marked: markOf(day, gap)
	});

export interface PausEfterhandInput {
	db: Firestore;
	uid: Id;
	reports: LockSource;
	online: boolean;
	/** The running timer, whose start moves when the pause before it does; null in the day view. */
	timer?: Timer | null;
	/** The day the pauses are on. */
	day: PauseDay;
	/** Runs a save, so that the caller can say when it fails. */
	write: (save: () => Promise<void>) => void;
	/** Fills the pause's time with an interval of its own. */
	onFill?: (gap: Span) => void;
}

export function usePausEfterhand(input: PausEfterhandInput) {
	const { db, uid, reports, online, timer = null, day, write, onFill } = input;
	const [open, setOpen] = useState<{ row: PauseRow; rows: readonly DayRow[]; key: number } | null>(
		null
	);

	const around = open && pauseNeighbours(open.rows, open.row);
	const running = timer && around ? around.after.id === timerEntry(timer, timer.start).id : false;
	const row = open?.row;
	// A pause of its own may not overlap an interval or another pause (ADR 0022).
	const conflict = (span: Span): string | null => {
		const entry = day.entries.find(
			(e) => e.time.kind === 'interval' && e.time.start < span.end && span.start < e.time.end
		);
		if (entry?.time.kind === 'interval') return `Pausen överlappar ${spanLabel(entry.time)}`;
		const other = overlappingBreak(day.pauses.breaks, span, row?.pause?.id ?? null);
		return other ? `Pausen överlappar ${spanLabel(other)}` : null;
	};

	const sheet = open && row && (
		<PausEfterhand
			key={open.key}
			pause={row}
			kind={row.pause?.kind ?? 'other'}
			around={around}
			conflict={conflict}
			reports={reports}
			online={online}
			needsNetwork={running}
			onSave={(from, until, reason, kind) => {
				const span = { start: from, end: until };
				const pause: PauseWrite = {
					before: row.pause,
					after: changed(db, uid, row, span, kind),
					marked: markOf(day, row)
				};
				// Only the kind changed: the intervals around stay, and nothing is logged.
				const moved = from !== row.start || until !== row.end;
				write(() =>
					around && moved
						? movePause(
								db,
								uid,
								around.before,
								around.after,
								from,
								until,
								reports,
								reason,
								timer,
								pause
							)
						: savePauses(db, uid, pause)
				);
			}}
			onDelete={(reason) =>
				write(() => pauseDeletion(db, uid, open.rows, row, day, reports).run(reason))
			}
			onFill={onFill && (() => onFill({ start: row.start, end: row.end }))}
			onUnmark={
				row.pause === null && day.pauses.marked
					? () => write(() => unmarkDay(db, uid, day.date))
					: undefined
			}
			onClose={() => setOpen(null)}
		/>
	);
	return {
		open: (rows: readonly DayRow[], pauseRow: PauseRow) =>
			setOpen({ row: pauseRow, rows, key: Date.now() }),
		sheet
	};
}
