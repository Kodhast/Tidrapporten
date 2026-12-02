// The sheet for a pause that has been (issue 115, mockup "Pausen i efterhand"): when it began and
// ended, which moves the interval before it and the one after. Radera pausen lets the interval
// before run up to the one after, so the time counts as worked. In a sent week the change needs a
// reason and is logged, as for an interval (ADR 0012). Fyll i gives the gap an interval of its own,
// and Ingen paus i dag takes away the day's mark, as the gap rows' buttons did before.
import { BottomSheet, Button, Notice, TextField, TimeField } from '@kodhast/web-ui-react';
import { useState } from 'react';
import {
	ACTUAL_TIME_STEP,
	dayName,
	parsePauseSpan,
	withEnd,
	spanLabel,
	type SpanResult
} from '../../domain/dag.ts';
import type { Span } from '../../domain/intervall.ts';
import { entryChange } from '../../domain/lasning.ts';
import { clockOf, dateOf } from '../../domain/tid.ts';
import type { Entry, Report, UtcMillis } from '../../domain/types.ts';
import { OfflineIcon, WarningIcon } from '../ikoner';

export interface PausEfterhandProps {
	/** The interval before the pause and the one after; both intervals. */
	before: Entry & { time: Span };
	after: Entry & { time: Span };
	reports: readonly Report[];
	online: boolean;
	/** The change needs the network: the interval after is the running timer. */
	needsNetwork?: boolean;
	onSave: (from: UtcMillis, until: UtcMillis, reason: string) => void;
	onDelete: (reason: string) => void;
	/** Fills the gap with an interval of its own. */
	onFill?: () => void;
	/** Takes away the day's mark, so that its gaps are gaps again. */
	onUnmark?: () => void;
	onClose: () => void;
}

const withStart = (entry: Entry & { time: Span }, start: UtcMillis): Entry => ({
	...entry,
	time: { kind: 'interval', start, end: entry.time.end }
});

export function PausEfterhand({
	before,
	after,
	reports,
	online,
	needsNetwork = false,
	onSave,
	onDelete,
	onFill,
	onUnmark,
	onClose
}: PausEfterhandProps) {
	const [start, setStart] = useState(() => clockOf(before.time.end));
	const [end, setEnd] = useState(() => clockOf(after.time.start));
	const [reason, setReason] = useState('');
	const date = dateOf(before.time.end);
	const parsed: SpanResult = parsePauseSpan(date, start, end, before.time, after.time);
	const span = 'span' in parsed ? parsed.span : null;
	const fieldError = (field: 'start' | 'end') =>
		'error' in parsed && parsed.error.field === field ? parsed.error.message : undefined;

	const logged = (b: Entry | null, a: Entry | null) => entryChange(b, a, reports).logged;
	// A change in a sent week is logged with a reason, and needs the network so that the log goes
	// with it. Deleting the pause changes the interval before; moving it changes both.
	const locked =
		logged(before, withEnd(before, after.time.start)) ||
		(span !== null &&
			(logged(before, withEnd(before, span.start)) || logged(after, withStart(after, span.end))));
	const blocked = (locked || needsNetwork) && !online;
	const reasonMissing = locked && reason.trim() === '';

	return (
		<BottomSheet
			isOpen
			onOpenChange={(open) => !open && onClose()}
			title="Paus"
			subtitle={`${dayName(date)}. Mellan ${spanLabel(before.time)} och ${spanLabel(after.time)}. Intervallen före och efter följer med.`}
			footer={
				<div className="ark-fot">
					<Button
						variant="destructiveText"
						isDisabled={blocked || reasonMissing}
						onPress={() => {
							onDelete(reason.trim());
							onClose();
						}}
					>
						Radera pausen
					</Button>
					<Button
						variant="primary"
						isDisabled={!span || blocked || reasonMissing}
						onPress={() => {
							if (!span) return;
							onSave(span.start, span.end, reason.trim());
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
						title="Veckan är skickad"
						detail={
							online
								? 'Ändringen skrivs i ändringsloggen med skälet. Flexen ändras, rapporten inte.'
								: 'En ändring i en skickad vecka sparas bara med nät, så att den loggas.'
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
