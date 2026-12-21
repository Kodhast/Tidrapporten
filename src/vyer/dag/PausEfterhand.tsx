// The sheet for a pause that has been (issues 115 and 116, mockup "Pausen i efterhand"): when it
// began and ended. A pause between two intervals moves them with it, and Radera pausen lets the
// interval before run up to the one after, so the time counts as worked; in a sent week that change
// needs a reason and is logged, as for an interval (ADR 0012). Any other pause is not time and moves
// alone, within the gap it may not overlap (ADR 0022). Fyll i gives the time an interval of its own,
// and Ingen paus i dag takes away a day's old mark. The pause's kind is chosen here too, so that a
// gap made a pause can be a lunch or an errand (issue 168).
import {
	BottomSheet,
	Button,
	Notice,
	SegmentedChoice,
	TextField,
	TimeField
} from '@kodhast/web-ui-react';
import { useState } from 'react';
import {
	ACTUAL_TIME_STEP,
	dayName,
	parsePauseSpan,
	parseSpan,
	withEnd,
	spanLabel,
	type SpanResult
} from '../../domain/dag.ts';
import type { Span } from '../../domain/intervall.ts';
import { entryChange, type LockSource } from '../../domain/lasning.ts';
import { BREAK_NAMES } from '../../domain/pauser.ts';
import { clockOf, dateOf } from '../../domain/tid.ts';
import type { BreakKind, Entry, UtcMillis } from '../../domain/types.ts';
import { OfflineIcon, WarningIcon } from '../ikoner';

type Interval = Entry & { time: Span };

export interface PausEfterhandProps {
	/** The pause as it is. */
	pause: Span;
	/** The pause's kind: Lunch, Ärende or Paus. */
	kind: BreakKind;
	/** The intervals the pause lies between, which move with it; null when it does not. */
	around: { before: Interval; after: Interval } | null;
	/** Why the span cannot be the pause's (it overlaps something), or null; only without `around`. */
	conflict?: (span: Span) => string | null;
	reports: LockSource;
	online: boolean;
	/** The change needs the network: the interval after is the running timer. */
	needsNetwork?: boolean;
	onSave: (from: UtcMillis, until: UtcMillis, reason: string, kind: BreakKind) => void;
	onDelete: (reason: string) => void;
	/** Fills the gap with an interval of its own. */
	onFill?: () => void;
	/** Takes away the day's mark, so that its gaps are gaps again. */
	onUnmark?: () => void;
	onClose: () => void;
}

const KINDS: readonly BreakKind[] = ['lunch', 'errand', 'other'];

const withStart = (entry: Interval, start: UtcMillis): Entry => ({
	...entry,
	time: { kind: 'interval', start, end: entry.time.end }
});

export function PausEfterhand({
	pause,
	kind: initialKind,
	around,
	conflict = () => null,
	reports,
	online,
	needsNetwork = false,
	onSave,
	onDelete,
	onFill,
	onUnmark,
	onClose
}: PausEfterhandProps) {
	const [start, setStart] = useState(() => clockOf(pause.start));
	const [end, setEnd] = useState(() => clockOf(pause.end));
	const [reason, setReason] = useState('');
	const [kind, setKind] = useState(initialKind);
	const date = dateOf(pause.start);
	const typed: SpanResult = around
		? parsePauseSpan(date, start, end, around.before.time, around.after.time)
		: parseSpan(date, start, end);
	const clash = 'span' in typed && !around ? conflict(typed.span) : null;
	const parsed: SpanResult = clash ? { error: { field: 'end', message: clash } } : typed;
	const span = 'span' in parsed ? parsed.span : null;
	const fieldError = (field: 'start' | 'end') =>
		'error' in parsed && parsed.error.field === field ? parsed.error.message : undefined;

	const logged = (b: Entry | null, a: Entry | null) => entryChange(b, a, reports).logged;
	// A change in a sent week is logged with a reason, and needs the network so that the log goes
	// with it. Deleting the pause changes the interval before; moving it changes both. A pause
	// between no intervals changes no time and is never logged, nor is a change of kind alone
	// (issue 168).
	const moved = span !== null && (span.start !== pause.start || span.end !== pause.end);
	const deleteLocked =
		around !== null && logged(around.before, withEnd(around.before, around.after.time.start));
	const saveLocked =
		around !== null &&
		moved &&
		(logged(around.before, withEnd(around.before, span.start)) ||
			logged(around.after, withStart(around.after, span.end)));
	const locked = deleteLocked || saveLocked;
	const missing = reason.trim() === '';
	const deleteHeld = (deleteLocked || needsNetwork) && (!online || (deleteLocked && missing));
	const saveHeld = (saveLocked || (moved && needsNetwork)) && (!online || (saveLocked && missing));
	const blocked = (locked || needsNetwork) && !online;

	return (
		<BottomSheet
			isOpen
			onOpenChange={(open) => !open && onClose()}
			title={BREAK_NAMES[kind]}
			subtitle={
				around
					? `${dayName(date)}. Mellan ${spanLabel(around.before.time)} och ${spanLabel(around.after.time)}. Intervallen före och efter följer med.`
					: `${dayName(date)}.`
			}
			footer={
				<div className="ark-fot">
					<Button
						variant="destructiveText"
						isDisabled={deleteHeld}
						onPress={() => {
							onDelete(reason.trim());
							onClose();
						}}
					>
						Radera pausen
					</Button>
					<Button
						variant="primary"
						isDisabled={!span || saveHeld}
						onPress={() => {
							if (!span) return;
							onSave(span.start, span.end, reason.trim(), kind);
							onClose();
						}}
					>
						Spara
					</Button>
				</div>
			}
		>
			<div className="falt-par">
				<TimeField
					label="Började"
					step={ACTUAL_TIME_STEP}
					value={start}
					onChange={setStart}
					errorMessage={fieldError('start')}
				/>
				<TimeField
					label="Slutade"
					step={ACTUAL_TIME_STEP}
					value={end}
					onChange={setEnd}
					errorMessage={fieldError('end')}
				/>
			</div>
			<section className="sektion">
				<span className="kh-text-caption dampad" id="paus-sort">
					SORT
				</span>
				<SegmentedChoice
					aria-labelledby="paus-sort"
					options={KINDS.map((value) => ({ value, label: BREAK_NAMES[value] }))}
					value={kind}
					onChange={(value) => setKind(value as BreakKind)}
				/>
			</section>
			{(onFill || onUnmark) && (
				<div className="ark-fot">
					{onFill ? (
						<Button
							variant="text"
							onPress={() => {
								onClose();
								onFill();
							}}
						>
							Fyll i
						</Button>
					) : (
						<span />
					)}
					{onUnmark && (
						<Button
							variant="text"
							onPress={() => {
								onUnmark();
								onClose();
							}}
						>
							Ingen paus i dag
						</Button>
					)}
				</div>
			)}
			{locked && (
				<>
					<Notice
						tone="ton-las"
						icon={online ? <WarningIcon /> : <OfflineIcon />}
						title="Tiden är skickad"
						detail={
							online
								? 'Ändringen skrivs i ändringsloggen med skälet. Flexen ändras, rapporten inte.'
								: 'En ändring i skickad tid sparas bara med nät, så att den loggas.'
						}
					/>
					<TextField label="Skäl" value={reason} onChange={setReason} />
				</>
			)}
			{!locked && blocked && (
				<Notice
					icon={<OfflineIcon />}
					title="Ingen uppkoppling"
					detail="Pausen före timern ändras bara med nät, så att ingen annan enhets ändring skrivs över."
				/>
			)}
		</BottomSheet>
	);
}
