// The question before a swipe deletes (issue 115, mockup "Frågan före radering"): an interval, a
// pause that has been, or the pause the timer is in. In a sent week it also asks for a reason, and
// the deletion is logged (ADR 0012). The words follow android-ui: Radera, never "Ta bort".
import { ConfirmDialog, TextField } from '@kodhast/web-ui-react';
import type { Firestore } from 'firebase/firestore';
import { useState } from 'react';
import { deleteTimerPause, saveEntry } from '../../data/skrivning.ts';
import { gapNeighbours, minutesLabel, spanLabel, withEnd, type DayRow } from '../../domain/dag.ts';
import type { Span } from '../../domain/intervall.ts';
import { entryChange } from '../../domain/lasning.ts';
import { clockOf } from '../../domain/tid.ts';
import { pauseSplit } from '../../domain/timer.ts';
import type { Entry, Id, Report, Timer } from '../../domain/types.ts';
import { Stodtext } from '../start/Stodtext';

const MINUTE = 60_000;

/** What a swipe asks to delete. */
export type DeleteTarget =
	| { kind: 'entry'; entry: Entry }
	| { kind: 'pause'; gap: Span; rows: readonly DayRow[] }
	| { kind: 'timerPause' };

export interface RaderaInput {
	db: Firestore;
	uid: Id;
	reports: readonly Report[];
	online: boolean;
	/** The entries' names: "Uppdrag A · Möten". */
	describe: (entry: Entry) => string;
	/** The running timer and the entries, for the pause the timer is in; none in the day view. */
	timer?: Timer | null;
	entries?: readonly Entry[];
	/** Runs a save, so that the caller can say when it fails. */
	write: (save: () => Promise<void>) => void;
}

interface Question {
	title: string;
	text: string;
	/** The change, given the reason; null when there is nothing to delete. */
	run: (reason: string) => Promise<void>;
	/** The change is logged and needs a reason. */
	locked: boolean;
	/** The change needs the network: a transaction with the timer. */
	needsNetwork: boolean;
}

export function useRadera(input: RaderaInput) {
	const { db, uid, reports, online, describe, timer = null, entries = [], write } = input;
	const [target, setTarget] = useState<{ what: DeleteTarget; key: number } | null>(null);
	const [reason, setReason] = useState('');

	const ask = (what: DeleteTarget) => {
		setReason('');
		setTarget({ what, key: Date.now() });
	};

	const question = (what: DeleteTarget): Question | null => {
		if (what.kind === 'entry') {
			const { entry } = what;
			if (entry.time.kind !== 'interval') return null;
			const minutes = Math.round((entry.time.end - entry.time.start) / MINUTE);
			return {
				title: 'Radera intervallet?',
				text: `${spanLabel(entry.time)} · ${describe(entry)}, ${minutesLabel(minutes)}. Det går inte att ångra.`,
				run: (why) => saveEntry(db, uid, entry, null, reports, why),
				locked: entryChange(entry, null, reports).logged,
				needsNetwork: false
			};
		}
		if (what.kind === 'pause') {
			const around = gapNeighbours(what.rows, what.gap);
			if (!around || around.after.time.kind !== 'interval') return null;
			const longer = withEnd(around.before, around.after.time.start);
			const minutes = Math.round((what.gap.end - what.gap.start) / MINUTE);
			return {
				title: 'Radera pausen?',
				text: `Paus ${spanLabel(what.gap)} försvinner. ${describe(around.before)} före pausen går fram till ${clockOf(what.gap.end)}, så ${minutesLabel(minutes)} räknas som arbetad tid.`,
				run: (why) => saveEntry(db, uid, around.before, longer, reports, why),
				locked: entryChange(around.before, longer, reports).logged,
				needsNetwork: false
			};
		}
		const before = timer && pauseSplit(timer, entries);
		if (!timer || before?.time.kind !== 'interval') return null;
		return {
			title: 'Radera pausen?',
			text: `Timern går vidare från ${clockOf(before.time.start)} som om pausen aldrig startats.`,
			run: (why) => deleteTimerPause(db, uid, timer, before, reports, why),
			locked: entryChange(before, null, reports).logged,
			needsNetwork: true
		};
	};

	const asked = target && question(target.what);
	const blocked = asked !== null && (asked.locked || asked.needsNetwork) && !online;
	const dialog = target && asked && (
		<ConfirmDialog
			key={target.key}
			isOpen
			onOpenChange={(open) => !open && setTarget(null)}
			title={asked.title}
			text={asked.text}
			confirmLabel="Radera"
			destructive
			isConfirmDisabled={blocked || (asked.locked && reason.trim() === '')}
			onConfirm={() => {
				const why = reason.trim();
				write(() => asked.run(why));
			}}
		>
			{asked.locked && <TextField label="Skäl" value={reason} onChange={setReason} />}
			{(asked.locked || blocked) && (
				<Stodtext>
					{blocked
						? 'Det här sparas bara med nät. Försök igen när nätet är tillbaka.'
						: 'Veckan är skickad: raderingen skrivs i ändringsloggen med skälet.'}
				</Stodtext>
			)}
		</ConfirmDialog>
	);
	return { ask, dialog };
}
