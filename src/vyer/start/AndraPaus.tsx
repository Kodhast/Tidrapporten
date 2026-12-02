// The sheet that changes the pause the timer is in (issue 115, mockup "Ändra pausen"): when it began,
// on the time wheels, and when it ends: when the owner presses Tillbaka nu, after a length or at a
// clock time. Radera pausen asks first, and then lets the timer run on as if the pause had never
// started.
import { BottomSheet, Button, Notice, SegmentedChoice, TimeField } from '@kodhast/web-ui-react';
import { useState } from 'react';
import { ACTUAL_TIME_STEP } from '../../domain/dag.ts';
import { clockOf } from '../../domain/tid.ts';
import {
	PAUSE_END_ERROR,
	PAUSE_LENGTHS,
	isOpenPause,
	parsePauseStart,
	pauseMinutes
} from '../../domain/timer.ts';
import type { Entry, Timer, UtcMillis } from '../../domain/types.ts';
import { OfflineIcon } from '../ikoner';

const MINUTE = 60_000;

/** The choice of end without one: the pause lasts until Tillbaka nu. */
const OPEN = 'oppen';

const lengthLabel = (minutes: number) => (minutes === 60 ? '1 h' : `${minutes} min`);

export interface AndraPausProps {
	timer: Timer;
	/** The interval the pause split the timer at, which ends where the pause begins; null when none. */
	before: Entry | null;
	/** Where the pause began. */
	from: UtcMillis;
	now: UtcMillis;
	/** The timer's code, which the pause is taken from. */
	code: string;
	/** The changes move the timer in a transaction, so they need the network. */
	online: boolean;
	/** `until` null: the pause lasts until the owner comes back. */
	onSave: (from: UtcMillis, until: UtcMillis | null) => void;
	/** Asks to delete the pause; not offered without one (pauseSplit). */
	onDelete?: () => void;
	onClose: () => void;
}

export function AndraPaus({
	timer,
	before,
	from,
	now,
	code,
	online,
	onSave,
	onDelete,
	onClose
}: AndraPausProps) {
	const [start, setStart] = useState(() => clockOf(from));
	// The end as minutes after the beginning, or OPEN.
	const [end, setEnd] = useState<number | typeof OPEN>(() =>
		isOpenPause(timer) ? OPEN : Math.round((timer.start - from) / MINUTE)
	);
	// An unchanged beginning keeps its seconds, so that Spara without a change moves nothing.
	const typed =
		start === clockOf(from) ? { start: from } : parsePauseStart(start, timer, before, now);
	const begins = 'start' in typed ? typed.start : from;
	const until = end === OPEN ? null : begins + end * MINUTE;
	const endError = end !== OPEN && end < 1 ? PAUSE_END_ERROR : undefined;
	const invalid = 'error' in typed || endError !== undefined || !online;

	return (
		<BottomSheet
			isOpen
			onOpenChange={(open) => !open && onClose()}
			title="Ändra pausen"
			subtitle={`Räknas av från ${code || 'timern'}.`}
			footer={
				<div className="ark-fot">
					{onDelete ? (
						<Button
							variant="destructiveText"
							isDisabled={!online}
							onPress={() => {
								onClose();
								onDelete();
							}}
						>
							Radera pausen
						</Button>
					) : (
						<span />
					)}
					<Button
						variant="primary"
						isDisabled={invalid}
						onPress={() => {
							if (invalid) return;
							onSave(begins, until);
							onClose();
						}}
					>
						Spara
					</Button>
				</div>
			}
		>
			<TimeField
				label="Började"
				step={ACTUAL_TIME_STEP}
				value={start}
				onChange={setStart}
				description="Tidigare om du glömde trycka."
				errorMessage={'error' in typed ? typed.error : undefined}
			/>
			<section className="sektion">
				<span className="kh-text-caption dampad" id="paus-slut">
					SLUTAR
				</span>
				<SegmentedChoice
					aria-labelledby="paus-slut"
					options={[
						{ value: OPEN, label: 'När jag trycker' },
						...PAUSE_LENGTHS.map((length) => ({
							value: String(length),
							label: lengthLabel(length)
						}))
					]}
					value={String(end)}
					onChange={(value) => setEnd(value === OPEN ? OPEN : Number(value))}
				/>
				<span className="kh-text-item-subtitle dampad">
					Inget slut behövs. Väljer du ett slut fortsätter timern själv då.
				</span>
			</section>
			{until !== null && (
				<TimeField
					label="Slutar"
					step={ACTUAL_TIME_STEP}
					value={clockOf(until)}
					onChange={(clock) => setEnd(pauseMinutes(begins, clock))}
					description="Ett eget klockslag."
					errorMessage={endError}
				/>
			)}
			{!online && (
				<Notice
					icon={<OfflineIcon />}
					title="Ingen uppkoppling"
					detail="Pausen ändras bara med nät, så att ingen annan enhets ändring skrivs över."
				/>
			)}
		</BottomSheet>
	);
}
