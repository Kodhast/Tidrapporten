// The question before a swipe deletes (issue 115, mockup "Frågan före radering"): an interval, a
// pause that has been, or the pause the timer is in. In a sent week it also asks for a reason, and
// the deletion is logged (ADR 0012). The words follow android-ui: Radera, never "Ta bort".
import { ConfirmDialog, TextField } from '@kodhast/web-ui-react';
import type { Firestore } from 'firebase/firestore';
import { useState } from 'react';
import { deleteTimerPause, saveEntry } from '../../data/skrivning.ts';
import {
	minutesLabel,
	pauseRowName,
	spanLabel,
	type DayRow,
	type PauseRow
} from '../../domain/dag.ts';
import { entryChange } from '../../domain/lasning.ts';
import { clockOf } from '../../domain/tid.ts';
import { pauseSplit } from '../../domain/timer.ts';
import type { Break, Entry, Id, LegacyReport, Timer } from '../../domain/types.ts';
import { Stodtext } from '../start/Stodtext';
import { pauseDeletion, type PauseDay } from './usePausEfterhand';

const MINUTE = 60_000;

/** What a swipe asks to delete. */
export type DeleteTarget =
	| { kind: 'entry'; entry: Entry }
	| { kind: 'pause'; row: PauseRow; rows: readonly DayRow[] }
	| { kind: 'timerPause' };

export interface RaderaInput {
	db: Firestore;
	uid: Id;
	reports: readonly LegacyReport[];
	online: boolean;
	/** The entries' names: "Uppdrag A · Möten". */
	describe: (entry: Entry) => string;
	/** The running timer and the entries, for the pause the timer is in; none in the day view. */
	timer?: Timer | null;
	entries?: readonly Entry[];
	/** The day the pauses are on (ADR 0022). */
	day: PauseDay;
	/** The pause of its own the timer is in, which goes with it. */
	timerBreak?: Break | null;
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
	const {
		db,
		uid,
		reports,
		online,
		describe,
		timer = null,
		entries = [],
		day,
		timerBreak = null,
		write
	} = input;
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
			const { row } = what;
			const deletion = pauseDeletion(db, uid, what.rows, row, day, reports);
			const name = `${pauseRowName(row)} ${spanLabel(row)}`;
			return {
				title: 'Radera pausen?',
				text: deletion.before
					? `${name} försvinner. ${describe(deletion.before)} före pausen går fram till ${clockOf(row.end)}, så ${minutesLabel(row.minutes)} räknas som arbetad tid.`
					: `${name} försvinner. Ingen tid ändras.`,
				run: deletion.run,
				locked: deletion.locked,
				needsNetwork: false
			};
		}
		const before = timer && pauseSplit(timer, entries);
		if (!timer || before?.time.kind !== 'interval') return null;
		return {
			title: 'Radera pausen?',
			text: `Timern går vidare från ${clockOf(before.time.start)} som om pausen aldrig startats.`,
			run: (why) => deleteTimerPause(db, uid, timer, before, reports, why, timerBreak),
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
