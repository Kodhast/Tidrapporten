// The day's rows (mockups "Dagvy" and "Idag"): an interval with its time and code, whole-day
// absence, a gap with Paus and Fyll i, and a pause that opens its own sheet (issue 115). A press on
// an interval opens it in its sheet; the start page shows the running timer as "Pågår" and the
// pause the timer is in at the top. A swipe to the left on an interval or a pause asks to delete it.
import { Button, Pill, Row, Swipe } from '@kodhast/web-ui-react';
import type { ReactNode } from 'react';
import { gapNeighbours, minutesLabel, spanLabel, type DayRow } from '../../domain/dag.ts';
import type { Span } from '../../domain/intervall.ts';
import { clockOf } from '../../domain/tid.ts';
import type { Entry, Id, UtcMillis } from '../../domain/types.ts';
import { PauseIcon } from '../ikoner';
import type { DeleteTarget } from './useRadera';

const MINUTE = 60_000;

export interface DagRaderProps {
	rows: readonly DayRow[];
	/** The entries' names: "Uppdrag A · Möten" and "Semester · Uppdrag A". */
	describe: (entry: Entry) => string;
	/** The class that colours an entry's stripe (`accent-kod-1` …). */
	accent: (entry: Entry) => string;
	/** The day's gaps are pauses. */
	paused: boolean;
	/** What a press on an entry does: opens it, or links somewhere. */
	open: (entry: Entry) => { onPress: () => void } | { href: string };
	onFill: (gap: Span) => void;
	onPause: (paused: boolean) => void;
	/** The running timer's entry, shown without an end. */
	runningId?: Id | null;
	/** A press on a pause (a gap between two intervals on a paused day) opens its sheet (issue 115). */
	onOpenPause?: (gap: Span) => void;
	/** The pause the timer is in, first (issue 115); its end is null while it is open. */
	timerPause?: TimerPauseRow | null;
	/** A swipe to the left on an interval or a pause: the question before it is deleted (issue 115). */
	onDelete?: (target: DeleteTarget) => void;
}

export interface TimerPauseRow {
	start: UtcMillis;
	end: UtcMillis | null;
	/** "Lunch", "Ärende" or "Paus". */
	name: string;
	onPress: () => void;
}

export function DagRader(props: DagRaderProps) {
	return (
		<div className="kh-card radlista">
			{props.timerPause && (
				<Swiped target={{ kind: 'timerPause' }} onDelete={props.onDelete}>
					<TimerPauseView pause={props.timerPause} />
				</Swiped>
			)}
			{props.rows.map((row) => (
				<DayRowView
					key={row.kind === 'gap' ? `gap-${row.start}` : row.entry.id}
					row={row}
					{...props}
				/>
			))}
		</div>
	);
}

function DayRowView({
	row,
	paused,
	describe,
	accent,
	open,
	onFill,
	onPause,
	onOpenPause,
	onDelete,
	rows,
	runningId = null
}: { row: DayRow } & DagRaderProps) {
	if (row.kind === 'allDay') {
		return (
			<Row
				title="Hela dagen"
				subtitle={describe(row.entry)}
				accentClass={accent(row.entry)}
				{...open(row.entry)}
			/>
		);
	}
	if (row.kind === 'interval') {
		const running = row.entry.id === runningId;
		return (
			<Swiped target={running ? null : { kind: 'entry', entry: row.entry }} onDelete={onDelete}>
				<Row
					title={
						<span className="tabular">{running ? `${clockOf(row.start)}–` : spanLabel(row)}</span>
					}
					subtitle={describe(row.entry)}
					accentClass={row.overlap ? 'accent-fel' : accent(row.entry)}
					trailing={
						row.overlap ? (
							<Pill tone="ton-fel">Överlapp</Pill>
						) : running ? (
							<Pill>Pågår</Pill>
						) : (
							<span className="kh-text-item-subtitle tabular">
								{minutesLabel(Math.round((row.end - row.start) / MINUTE))}
							</span>
						)
					}
					{...open(row.entry)}
				/>
			</Swiped>
		);
	}
	// A pause lies between two intervals; any other gap on a paused day keeps Fyll i and Ångra paus.
	const around = paused && onOpenPause ? gapNeighbours(rows, row) : null;
	if (
		onOpenPause &&
		around?.before.time.kind === 'interval' &&
		around.after.time.kind === 'interval'
	) {
		return (
			<Swiped target={{ kind: 'pause', gap: row, rows }} onDelete={onDelete}>
				<Row
					tinted
					accentClass="accent-lucka"
					leading={<PauseIcon className="kh-icon" />}
					title={<span className="tabular">{`Paus ${spanLabel(row)}`}</span>}
					subtitle={minutesLabel(row.minutes)}
					onPress={() => onOpenPause(row)}
				/>
			</Swiped>
		);
	}
	return (
		<Row
			tinted
			accentClass="accent-lucka"
			title={<span className="tabular">{`${paused ? 'Paus' : 'Lucka'} ${spanLabel(row)}`}</span>}
			subtitle={paused ? minutesLabel(row.minutes) : `${minutesLabel(row.minutes)} utan tid`}
			trailing={
				<span className="knappar">
					<Button variant="text" compact onPress={() => onPause(!paused)}>
						{paused ? 'Ångra paus' : 'Paus'}
					</Button>
					<Button compact onPress={() => onFill(row)}>
						Fyll i
					</Button>
				</span>
			}
		/>
	);
}

/** The pause the timer is in, on the start page (issue 115): open, or with its end. */
function TimerPauseView({ pause }: { pause: TimerPauseRow }) {
	return (
		<Row
			tinted
			accentClass="accent-lucka"
			leading={<PauseIcon className="kh-icon" />}
			title={
				<span className="tabular">
					{pause.end === null
						? `${clockOf(pause.start)}–`
						: spanLabel({ start: pause.start, end: pause.end })}
				</span>
			}
			subtitle={pause.name}
			trailing={<Pill>{pause.end === null ? 'Pågår' : 'Paus'}</Pill>}
			onPress={pause.onPress}
		/>
	);
}

/** The row in a swipe that asks to delete it, when there is something to delete and someone to ask. */
function Swiped({
	target,
	onDelete,
	children
}: {
	target: DeleteTarget | null;
	onDelete?: (target: DeleteTarget) => void;
	children: ReactNode;
}) {
	if (!target || !onDelete) return children;
	return <Swipe onSwipe={() => onDelete(target)}>{children}</Swipe>;
}
