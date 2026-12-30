// The day view (mockup "Dagvy", issue 29): the day's intervals and gaps in order, the overlap
// warning, the day's sum and the button that adds an interval. Gets plain values; DagRutt connects
// it to Firestore.
import { Button, Notice, PeriodPicker, Row, TopBar } from '@kodhast/web-ui-react';
import type { ReactNode } from 'react';
import {
	dayName,
	minutesLabel,
	spanLabel,
	type DayRow,
	type DaySum,
	type PauseRow
} from '../../domain/dag.ts';
import type { Span } from '../../domain/intervall.ts';
import type { Entry, IsoDate } from '../../domain/types.ts';
import { OfflineIcon, PauseIcon, WarningIcon } from '../ikoner';
import { goBackTo } from '../rutter.ts';
import { DagRader } from './DagRader';
import type { DeleteTarget } from './useRadera';

export interface DagVyProps {
	date: IsoDate;
	rows: readonly DayRow[];
	/** The entries' names: "Uppdrag A · Möten" and "Semester · Uppdrag A". */
	describe: (entry: Entry) => string;
	/** The class that colours an entry's stripe by its code. */
	accent: (entry: Entry) => string;
	assignmentName: (id: string) => string;
	overlap: [Span, Span] | null;
	sum: DaySum;
	online: boolean;
	/** A read or the last save failed. */
	problem: 'read' | 'save' | null;
	/** The day has not come yet. */
	loading?: boolean;
	onDay: (date: IsoDate) => void;
	previous: IsoDate;
	next: IsoDate;
	onOpen: (entry: Entry) => void;
	onFill: (gap: Span) => void;
	onPause: (gap: Span) => void;
	/** A press on a pause opens its sheet (issue 115). */
	onOpenPause?: (row: PauseRow) => void;
	/** A swipe on an interval or a pause: the question before it is deleted (issue 115). */
	onDelete?: (target: DeleteTarget) => void;
	onAdd: () => void;
	/** "Lägg till paus" (issue 210), also on a day without intervals. */
	onAddPause: () => void;
	addPauseDisabled?: boolean;
	/** Nothing to add with yet: the day is loading, or there is no assignment with codes. */
	addDisabled?: boolean;
	/** The interval sheet, when open. */
	sheet?: ReactNode;
	/**
	 * The standard day offered for an empty workday (issue 24), as rows and their sum. A row without
	 * a name is a pause between the intervals (issue 104).
	 */
	suggestion?: {
		rows: { span: Span; name: string | null }[];
		/** The day's time once it is added. */
		sum: number;
		/** What is left of the standard day on a begun day (issue 117). */
		rest?: boolean;
	} | null;
	onAcceptSuggestion?: () => void;
}

export function DagVy(props: DagVyProps) {
	const { date, rows, overlap, sum, loading = false } = props;
	return (
		<>
			<TopBar title="Dagen" onBack={() => goBackTo({ view: 'idag' })} />
			<div className="innehall dag">
				<PeriodPicker
					aria-label="Dag"
					label={dayName(date)}
					previousLabel="Föregående dag"
					nextLabel="Nästa dag"
					onPrevious={() => props.onDay(props.previous)}
					onNext={() => props.onDay(props.next)}
				/>
				{!props.online && (
					<Notice
						tone="ton-las"
						icon={<OfflineIcon />}
						title="Ingen anslutning"
						detail="Ändringar sparas i telefonen och skickas när nätet är tillbaka. En skickad vecka kan inte ändras förrän dess."
					/>
				)}
				{props.problem && (
					<Notice
						tone="ton-fel"
						icon={<WarningIcon />}
						title={
							props.problem === 'save' ? 'Det gick inte att spara' : 'Det gick inte att läsa dagen'
						}
						detail="Det som visas är det senaste kända läget."
					/>
				)}
				{overlap && (
					<Notice
						tone="ton-fel"
						icon={<WarningIcon />}
						title="Två intervall överlappar"
						detail={`${spanLabel(overlap[0])} och ${spanLabel(overlap[1])}. Tryck på ett av dem och rätta tiden.`}
					/>
				)}
				{loading ? null : rows.length === 0 && props.suggestion ? (
					<Forslag suggestion={props.suggestion} onAccept={props.onAcceptSuggestion} />
				) : rows.length === 0 ? (
					<p className="kh-text-body dampad">Ingen tid den här dagen.</p>
				) : (
					<>
						<DagRader
							rows={rows}
							describe={props.describe}
							accent={props.accent}
							open={(entry) => ({ onPress: () => props.onOpen(entry) })}
							onFill={props.onFill}
							onPause={props.onPause}
							onOpenPause={props.onOpenPause}
							onDelete={props.onDelete}
						/>
						{props.suggestion?.rest && (
							<Forslag suggestion={props.suggestion} onAccept={props.onAcceptSuggestion} />
						)}
						{sum.total > 0 && (
							<div className="kh-card summa">
								<span className="kh-text-caption dampad">SUMMA</span>
								<span className="kh-text-big-number">{minutesLabel(sum.total)}</span>
								<span className="kh-text-item-subtitle">
									{sum.perAssignment
										.map(([id, minutes]) => `${props.assignmentName(id)} ${minutesLabel(minutes)}`)
										.join(' · ')}
									{overlap ? '. Överlappet räknas två gånger tills det är rättat.' : ''}
								</span>
							</div>
						)}
					</>
				)}
			</div>
			<div className="dag-fot knappar-lika">
				<Button variant="tonal" isDisabled={props.addPauseDisabled} onPress={props.onAddPause}>
					Lägg till paus
				</Button>
				<Button variant="primary" isDisabled={props.addDisabled} onPress={props.onAdd}>
					Lägg till intervall
				</Button>
			</div>
			{props.sheet}
		</>
	);
}

/** The standard day as a suggestion (mockup "Dagvy – förslag på standarddag"). */
function Forslag({
	suggestion,
	onAccept
}: {
	suggestion: NonNullable<DagVyProps['suggestion']>;
	onAccept?: () => void;
}) {
	return (
		<div className="kh-card forslag">
			<span className="kh-text-caption dampad">
				{suggestion.rest ? 'FÖRSLAG · RESTEN AV STANDARDDAGEN' : 'FÖRSLAG · STANDARDDAG'}
			</span>
			<span className="kh-text-body">
				{suggestion.rest
					? 'Det som saknas av din standarddag. Det du redan lagt in står kvar.'
					: 'Ingen tid den här dagen. Lägg in din standarddag och rätta det som skilde sig.'}
			</span>
			<div className="radlista">
				{suggestion.rows.map(({ span, name }) => (
					<Row
						key={`${span.start}-${name === null ? 'paus' : 'tid'}`}
						title={<span className="tabular">{spanLabel(span)}</span>}
						subtitle={name ?? 'Paus'}
						leading={name === null ? <PauseIcon className="kh-icon" /> : undefined}
						inactive={name === null}
						trailing={
							<span className="kh-text-item-subtitle tabular">
								{minutesLabel((span.end - span.start) / 60_000)}
							</span>
						}
					/>
				))}
			</div>
			<div className="forslag-fot">
				<span className="kh-text-item-subtitle">
					{`${suggestion.rest ? 'Dagen blir' : 'Summa'} ${minutesLabel(suggestion.sum)}`}
				</span>
				<Button compact isDisabled={!onAccept} onPress={onAccept}>
					{suggestion.rest ? 'Lägg in resten' : 'Lägg in'}
				</Button>
			</div>
		</div>
	);
}
