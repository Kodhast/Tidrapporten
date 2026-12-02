// The sheet that puts a lunch that has been on the running timer (issue 95, mockup "Paus på
// timern"; issue 115: outside lunchtime): when it began, on the time wheels, and how long it is. The
// timer goes on by itself when the pause ends. The pause the timer is in changes in AndraPaus.
import { BottomSheet, Button, SegmentedChoice, TimeField } from '@kodhast/web-ui-react';
import { useState } from 'react';
import { ACTUAL_TIME_STEP, minutesLabel } from '../../domain/dag.ts';
import { clockOf } from '../../domain/tid.ts';
import {
	DEFAULT_PAUSE,
	PAUSE_LENGTHS,
	PAUSE_END_ERROR,
	PAUSE_NAMES,
	parsePause,
	pauseMinutes,
	type Pause,
	type PauseKind
} from '../../domain/timer.ts';
import type { Timer, UtcMillis } from '../../domain/types.ts';

const MINUTE = 60_000;

const lengthLabel = (minutes: number) => minutesLabel(minutes);

const storageKey = (kind: PauseKind) => `tidrapporten.paus.${kind}`;

const isOffered = (minutes: number) => (PAUSE_LENGTHS as readonly number[]).includes(minutes);

/** The longest length of one's own that is remembered: a working day's pause, not a wrong wheel. */
const LONGEST_REMEMBERED = 4 * 60;

const isRemembered = (minutes: number) =>
	Number.isInteger(minutes) && minutes >= 1 && minutes <= LONGEST_REMEMBERED;

/**
 * The length last chosen for the kind on this device, also one of one's own (issue 117); the
 * default when none, or no storage.
 */
export const lastLength = (kind: PauseKind): number => {
	try {
		const stored = Number(localStorage.getItem(storageKey(kind)));
		return isRemembered(stored) ? stored : DEFAULT_PAUSE[kind];
	} catch {
		return DEFAULT_PAUSE[kind];
	}
};

const rememberLength = (kind: PauseKind, minutes: number) => {
	try {
		localStorage.setItem(storageKey(kind), String(minutes));
	} catch {
		// Without storage the default is chosen next time.
	}
};

export interface PausArkProps {
	/** The kind of the new pause. */
	kind: PauseKind;
	timer: Timer;
	now: UtcMillis;
	/** The timer's code, which the pause is taken from. */
	code: string;
	onSave: (pause: Pause) => void;
	onClose: () => void;
}

export function PausArk({ kind, timer, now, code, onSave, onClose }: PausArkProps) {
	const [start, setStart] = useState(() => clockOf(now));
	const [minutes, setMinutes] = useState(() => lastLength(kind));
	// A remembered length of one's own is a fourth button beside 30, 45 and 60.
	const [lengths] = useState(() => {
		const last = lastLength(kind);
		return isOffered(last) ? [...PAUSE_LENGTHS] : [...PAUSE_LENGTHS, last];
	});
	const result = parsePause(start, minutes, timer, now);
	const name = PAUSE_NAMES[kind];
	// Where the pause begins, also while the start's own field is wrong: the end follows it.
	const begins = 'pause' in result ? result.pause.from : now;
	const endError = minutes < 1 ? PAUSE_END_ERROR : undefined;

	return (
		<BottomSheet
			isOpen
			onOpenChange={(open) => !open && onClose()}
			title={name}
			subtitle={`Räknas av från ${code || 'timern'}. Timern fortsätter själv när pausen är slut.`}
			footer={
				<div className="ark-fot">
					<span />
					<Button
						variant="primary"
						isDisabled={'error' in result || endError !== undefined}
						onPress={() => {
							if (!('pause' in result) || endError) return;
							if (isRemembered(minutes)) rememberLength(kind, minutes);
							onSave(result.pause);
							onClose();
						}}
					>
						{'pause' in result && !endError
							? `${name} ${clockOf(result.pause.from)}–${clockOf(result.pause.until)}`
							: name}
					</Button>
				</div>
			}
		>
			<TimeField
				label="Började"
				step={ACTUAL_TIME_STEP}
				value={start}
				onChange={setStart}
				description="När lunchen började."
				errorMessage={'error' in result ? result.error : undefined}
			/>
			<TimeField
				label="Slutar"
				step={ACTUAL_TIME_STEP}
				value={clockOf(begins + minutes * MINUTE)}
				onChange={(end) => setMinutes(pauseMinutes(begins, end))}
				description="Välj en längd nedan, eller ett eget klockslag."
				errorMessage={endError}
			/>
			<section className="sektion">
				<span className="kh-text-caption dampad" id="paus-langd">
					LÄNGD
				</span>
				<SegmentedChoice
					aria-labelledby="paus-langd"
					options={lengths.map((length) => ({
						value: String(length),
						label: lengthLabel(length)
					}))}
					value={String(minutes)}
					onChange={(value) => setMinutes(Number(value))}
				/>
			</section>
		</BottomSheet>
	);
}
