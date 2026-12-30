// "Lägg till paus" on the start page and in the day view (issue 210): opens the sheet for the day
// shown and saves the pause with the intervals that make room for it, logged in sent time; alone
// when it lies outside work; or on the running timer, as its Lunch.
import type { Firestore } from 'firebase/firestore';
import { useState } from 'react';
import { newBreakId, newEntryId } from '../../data/dag.ts';
import { pauseTimer, saveEntries, savePauses } from '../../data/skrivning.ts';
import { entryChange, type LockSource } from '../../domain/lasning.ts';
import { newPauseSpan, planPause, type PausePlan } from '../../domain/pausefterhand.ts';
import { markedDay } from '../../domain/pauser.ts';
import { stopBlockedOffline } from '../../domain/timer.ts';
import type { BreakKind, Id, PauseKind, Timer, UtcMillis } from '../../domain/types.ts';
import { lastLength, rememberLength } from '../start/PausArk';
import { NyPaus } from './NyPaus';
import type { PauseDay } from './usePausEfterhand';

const MINUTE = 60_000;

export interface NyPausInput {
	db: Firestore;
	uid: Id;
	reports: LockSource;
	online: boolean;
	/** The day shown, with its entries and pauses. */
	day: PauseDay;
	timer: Timer | null;
	now: UtcMillis;
	/** Runs a save, so that the caller can say when it fails. */
	write: (save: () => Promise<void>) => void;
}

/** Where a kind's place and length come from: a pause without a kind of its own is as an errand. */
const asKind = (kind: BreakKind): PauseKind => (kind === 'lunch' ? 'lunch' : 'errand');

export function useNyPaus({ db, uid, reports, online, day, timer, now, write }: NyPausInput) {
	const [key, setKey] = useState<number | null>(null);
	const { date, entries, pauses } = day;

	const save = ({ span, changes, onTimer }: PausePlan, kind: BreakKind, reason: string) => {
		if (kind !== 'other') rememberLength(kind, Math.round((span.end - span.start) / MINUTE));
		const marked = markedDay(entries, pauses, date, null);
		if (onTimer && timer) {
			const pause = { from: span.start, until: span.end };
			write(async () => {
				await pauseTimer(db, uid, timer, pause, kind, reports, marked);
			});
			return;
		}
		const added = { before: null, after: { id: newBreakId(db, uid), ...span, kind }, marked };
		write(() =>
			changes.length > 0
				? saveEntries(db, uid, changes, reports, reason, added)
				: savePauses(db, uid, added)
		);
	};
	const isLocked = ({ changes }: PausePlan) =>
		changes.some(([before, after]) => entryChange(before, after, reports).logged);

	const sheet = key !== null && (
		<NyPaus
			key={key}
			date={date}
			suggest={(kind) =>
				newPauseSpan(asKind(kind), lastLength(asKind(kind)), { date, entries, pauses, timer, now })
			}
			plan={(start, end) =>
				planPause({
					date,
					start,
					end,
					entries,
					pauses,
					timer,
					now,
					newId: () => newEntryId(db, uid)
				})
			}
			isLocked={isLocked}
			isBlocked={(plan) =>
				plan.onTimer && timer
					? stopBlockedOffline(timer, plan.span.start, reports, online)
					: !online && isLocked(plan)
			}
			online={online}
			onSave={save}
			onClose={() => setKey(null)}
		/>
	);
	return { open: () => setKey(Date.now()), sheet: sheet || null };
}
