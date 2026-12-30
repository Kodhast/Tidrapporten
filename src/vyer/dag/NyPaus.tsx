// The sheet that adds a pause to a day (issue 210, mockup "Lägg till paus"): its kind and times,
// and a line on what it is taken from. Works on every day, also one without intervals.
import { BottomSheet, Button, Notice, SegmentedChoice, TimeField } from '@kodhast/web-ui-react';
import { useState } from 'react';
import { ACTUAL_TIME_STEP, dayName } from '../../domain/dag.ts';
import type { Span } from '../../domain/intervall.ts';
import { pauseEffect, type PausePlan, type planPause } from '../../domain/pausefterhand.ts';
import { BREAK_KINDS, BREAK_NAMES } from '../../domain/pauser.ts';
import { clockOf } from '../../domain/tid.ts';
import type { BreakKind, IsoDate } from '../../domain/types.ts';
import { OfflineIcon } from '../ikoner';
import { SkickadTid } from './SkickadTid';

export interface NyPausProps {
	date: IsoDate;
	/** The times a kind opens with, until the owner has set them. */
	suggest: (kind: BreakKind) => Span;
	plan: (start: string, end: string) => ReturnType<typeof planPause>;
	/** The plan changes sent time and needs a reason. */
	isLocked: (plan: PausePlan) => boolean;
	/** The plan cannot be saved without the network. */
	isBlocked: (plan: PausePlan) => boolean;
	online: boolean;
	onSave: (plan: PausePlan, kind: BreakKind, reason: string) => void;
	onClose: () => void;
}

const clocks = (span: Span) => ({ start: clockOf(span.start), end: clockOf(span.end) });

export function NyPaus({
	date,
	suggest,
	plan,
	isLocked,
	isBlocked,
	online,
	onSave,
	onClose
}: NyPausProps) {
	const [kind, setKind] = useState<BreakKind>('lunch');
	const [times, setTimes] = useState(() => clocks(suggest('lunch')));
	const [touched, setTouched] = useState(false);
	const [reason, setReason] = useState('');
	const planned = plan(times.start, times.end);
	const ready = 'error' in planned ? null : planned;
	const fieldError = (field: 'start' | 'end') =>
		'error' in planned && planned.error.field === field ? planned.error.message : undefined;
	const locked = ready !== null && isLocked(ready);
	const blocked = ready !== null && isBlocked(ready);
	const setTime = (time: Partial<typeof times>) => {
		setTouched(true);
		setTimes((t) => ({ ...t, ...time }));
	};

	return (
		<BottomSheet
			isOpen
			onOpenChange={(open) => !open && onClose()}
			title="Ny paus"
			subtitle={dayName(date)}
			footer={
				<div className="ark-fot">
					<span />
					<Button
						variant="primary"
						isDisabled={!ready || blocked || (locked && reason.trim() === '')}
						onPress={() => {
							if (!ready) return;
							onSave(ready, kind, reason.trim());
							onClose();
						}}
					>
						Spara
					</Button>
				</div>
			}
		>
			<SegmentedChoice
				aria-label="Sort"
				options={BREAK_KINDS.map((value) => ({ value, label: BREAK_NAMES[value] }))}
				value={kind}
				onChange={(value) => {
					const next = value as BreakKind;
					setKind(next);
					if (!touched) setTimes(clocks(suggest(next)));
				}}
			/>
			<div className="falt-par">
				<TimeField
					label="Började"
					step={ACTUAL_TIME_STEP}
					value={times.start}
					onChange={(start) => setTime({ start })}
					errorMessage={fieldError('start')}
				/>
				<TimeField
					label="Slutade"
					step={ACTUAL_TIME_STEP}
					value={times.end}
					onChange={(end) => setTime({ end })}
					errorMessage={fieldError('end')}
				/>
			</div>
			{ready && <p className="kh-text-body">{pauseEffect(ready)}</p>}
			{locked && <SkickadTid online={online} reason={reason} onReason={setReason} />}
			{!locked && blocked && (
				<Notice
					icon={<OfflineIcon />}
					title="Ingen uppkoppling"
					detail="Timerns tid är skickad. Pausen sparas bara med nät, så att ändringen loggas."
				/>
			)}
		</BottomSheet>
	);
}
