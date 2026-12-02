// The sheet for a pause that has been (issue 115), as the start page and the day view open it: a
// press on a pause row finds the intervals around it and saves through movePause and saveEntry,
// which log a change in a sent week.
import type { Firestore } from 'firebase/firestore';
import { useState } from 'react';
import { movePause, saveEntry } from '../../data/skrivning.ts';
import { gapNeighbours, withEnd, type DayRow } from '../../domain/dag.ts';
import type { Span } from '../../domain/intervall.ts';
import { timerEntry } from '../../domain/timer.ts';
import type { Entry, Id, Report, Timer } from '../../domain/types.ts';
import { PausEfterhand } from './PausEfterhand';

type Interval = Entry & { time: Span };

const isInterval = (entry: Entry): entry is Interval => entry.time.kind === 'interval';

export interface PausEfterhandInput {
	db: Firestore;
	uid: Id;
	reports: readonly Report[];
	online: boolean;
	/** The running timer, whose start moves when the pause before it does; null in the day view. */
	timer?: Timer | null;
	/** Runs a save, so that the caller can say when it fails. */
	write: (save: () => Promise<void>) => void;
	/** Fills the pause's gap with an interval of its own. */
	onFill?: (gap: Span) => void;
	/** Takes away the day's mark. */
	onUnmark?: () => void;
}

export function usePausEfterhand(input: PausEfterhandInput) {
	const { db, uid, reports, online, timer = null, write, onFill, onUnmark } = input;
	const [pause, setPause] = useState<{ before: Interval; after: Interval; key: number } | null>(
		null
	);

	/** Opens the sheet for the gap among the rows; nothing when it does not lie between two intervals. */
	const open = (rows: readonly DayRow[], gap: Span) => {
		const around = gapNeighbours(rows, gap);
		if (!around || !isInterval(around.before) || !isInterval(around.after)) return;
		setPause({ before: around.before, after: around.after, key: Date.now() });
	};

	const running = timer && pause ? pause.after.id === timerEntry(timer, timer.start).id : false;

	const sheet = pause && (
		<PausEfterhand
			key={pause.key}
			before={pause.before}
			after={pause.after}
			reports={reports}
			online={online}
			needsNetwork={running}
			onSave={(from, until, reason) =>
				write(() =>
					movePause(db, uid, pause.before, pause.after, from, until, reports, reason, timer)
				)
			}
			onDelete={(reason) =>
				write(() =>
					saveEntry(
						db,
						uid,
						pause.before,
						withEnd(pause.before, pause.after.time.start),
						reports,
						reason
					)
				)
			}
			onFill={
				onFill && (() => onFill({ start: pause.before.time.end, end: pause.after.time.start }))
			}
			onUnmark={onUnmark}
			onClose={() => setPause(null)}
		/>
	);
	return { open, sheet };
}
