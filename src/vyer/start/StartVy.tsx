// The start page (mockup "Idag – arbetsdagens hjul", issue 19): the flex on the first row, the wheel
// round the timer's code chip and running time, today's time against the norm, today's intervals
// and gaps, the reports not yet sent, the offline notice and the forgotten-timer question. Gets
// plain values; useStart connects it to Firestore.
import {
	Button,
	buttonClass,
	Chevron,
	Chip,
	EmptyState,
	Notice,
	Pill
} from '@kodhast/web-ui-react';
import { useState, type ReactNode } from 'react';
import { dayName, minutesLabel, type DayRow, type PauseRow } from '../../domain/dag.ts';
import type { CodeColour, WheelArc } from '../../domain/hjul.ts';
import type { Span } from '../../domain/intervall.ts';
import { billingLabel, type Billing } from '../../domain/debitering.ts';
import { flexLabel, isFlexNegative, type Overview } from '../../domain/oversikt.ts';
import type { OverSchedule } from '../../domain/sjukskrivning.ts';
import { isoWeekOf } from '../../domain/tid.ts';
import {
	choiceNames,
	elapsedLabel,
	PAUSE_NAMES,
	timerChoice,
	type CodeChoice,
	type CodeGroup,
	type PauseKind
} from '../../domain/timer.ts';
import type { Entry, Id, IsoDate, Timer, UtcMillis } from '../../domain/types.ts';
import {
	ErrandIcon,
	ExpandIcon,
	LunchIcon,
	OfflineIcon,
	PauseIcon,
	WarningIcon,
	WorkIcon
} from '../ikoner';
import { DagRader, type TimerPauseRow } from '../dag/DagRader';
import type { DeleteTarget } from '../dag/useRadera';
import { Sidhuvud, Snackbar } from '../konto';
import { href } from '../rutter.ts';
import { DebiteringArk } from './DebiteringArk';
import { FlexArk } from './FlexArk';
import { GlomdTimer, type GlomdTimerProps } from './GlomdTimer';
import { Hjul, type HjulArc } from './Hjul';
import { KodLista } from './KodLista';

/** Why the last press did not do what it should. */
export type TimerProblem = 'blocked' | 'failed' | null;

export interface StartVyProps {
	today: IsoDate;
	now: UtcMillis;
	/** The running timer; null when none runs. */
	timer: Timer | null;
	/** The running timer's code and assignment, also when the code is no longer in `groups`. */
	timerNames?: { code: string; assignment: string } | null;
	groups: readonly CodeGroup[];
	/** The codes the list shows first; see `frontCodes`. */
	front?: readonly CodeChoice[];
	/** The timer, assignments and codes have not come yet: neither the timer nor the empty state. */
	loading?: boolean;
	/** The code a start uses. */
	next: CodeChoice | null;
	online: boolean;
	problem: TimerProblem;
	/** A code chosen in the list, and the time it takes effect from when that is not now (issue 117). */
	onChoose: (choice: CodeChoice, from: UtcMillis | null) => void;
	/** The forgotten-timer question while the timer has run over ten hours; null otherwise. */
	forgotten: Omit<GlomdTimerProps, 'isOpen' | 'timer' | 'now'> | null;
	/** The budget banner (issue 28). */
	banner?: ReactNode;
	/** Flex, the week, today's time and the unsent reports; null until everything has come. */
	overview?: Overview | null;
	/** This week's and month's billing rate (issue 23); null until the codes have come. */
	billing?: Billing | null;
	/** Today's intervals and gaps, newest first, and their arcs on the wheel. */
	day?: StartDay | null;
	/** The colour of the code the chip shows. */
	chipColour?: CodeColour | null;
	/** Work beyond a sick leave's schedule today (issue 187); null when there is none. */
	over?: OverSchedule | null;
	/** The link to a new sick leave from a sick day (issue 187). */
	sickLink?: { text: string; href: string } | null;
	/** The sick leaves in force today (issue 200), each with its grade: "Sjuk 25 %". */
	sickLeaves?: readonly { id: Id; label: string }[];
	/** Today with part of it sick (issue 200); null on any other day. */
	sickDay?: StartSickDay | null;
	onPause?: (gap: Span) => void;
	onFill?: (gap: Span) => void;
	/** A press on the running timer's row: the dialog that moves its start (issue 78). */
	onMoveStart?: () => void;
	/** A press on another of today's entries: its sheet (issue 115). */
	onOpenEntry?: (entry: Entry) => void;
	/** A press on a pause among today's rows: its sheet (issue 115). */
	onOpenPause?: (row: PauseRow) => void;
	/** A swipe on one of today's intervals or pauses: the question before it is deleted (issue 115). */
	onDelete?: (target: DeleteTarget) => void;
	/** The interval sheet for a gap that is filled, when open. */
	sheet?: ReactNode;
	/** Lunch or Ärende on the running timer (issue 95); none while the timer cannot take a pause. */
	onPauseTimer?: ((kind: PauseKind) => void) | null;
	/** The pause the timer is in; null when it runs or there is none. */
	pause?: TimerPause | null;
	/** "Lägg till intervall" (issue 117); none while there is nothing to add with. */
	onAdd?: (() => void) | null;
	/** "Lägg till paus" (issue 210), also on a day without intervals. */
	onAddPause?: (() => void) | null;
	/** "Gå hem sjuk" (issue 187); none while no timer runs or there is no sickness to register. */
	onSick?: (() => void) | null;
	/**
	 * The notice for a few seconds after a stop: its action opens the interval (issue 117), or takes
	 * going home sick back (issue 187).
	 */
	stopped?: { text: string; action: string; onAction: () => void } | null;
}

/** The pause the timer is in: with an end (issue 95), or open (issue 115). */
export interface TimerPause {
	/** "Lunch sedan 11:52", or "Paus till 12:30". */
	label: string;
	/**
	 * The big number: an open pause's length so far, which counts; else the time of the interval
	 * before the pause, which the timer showed when it began, dimmed.
	 */
	shown: string;
	counting: boolean;
	/** The pause on the wheel, thin. */
	arc: WheelArc | null;
	onResume: () => void;
	onChange: () => void;
	/** Both move the timer in a transaction, so they need the network. */
	online: boolean;
}

/** The work left today, and the sick time after it (issue 200). */
export interface StartSickDay {
	/** "3 h kvar av 6 h" and "sedan 2 h sjuk". */
	labels: readonly string[];
	/** The sick time on the wheel; null while nothing says when it begins. */
	arc: WheelArc | null;
	/** "från cirka 14:00" or "efter arbetet"; null when there is nothing to say. */
	when: string | null;
}

export interface StartDay {
	rows: readonly DayRow[];
	arcs: readonly HjulArc[];
	/** The running timer's entry among the rows. */
	runningId: Id | null;
	/** The pause the timer is in, at the top of the rows (issue 115). */
	timerPause?: TimerPauseRow | null;
	describe: (entry: Entry) => string;
	accent: (entry: Entry) => string;
}

/** `2026-11-25` → `Onsdag 25 november · vecka 48`. */
const daySubtitle = (date: IsoDate): string =>
	`${dayName(date)} · vecka ${Number(isoWeekOf(date).slice(6))}`;

export function StartVy({
	today,
	now,
	timer,
	timerNames = null,
	groups,
	front,
	loading = false,
	next,
	online,
	problem,
	onChoose,
	forgotten,
	banner,
	overview = null,
	billing = null,
	day = null,
	chipColour = null,
	over = null,
	sickLink = null,
	sickLeaves = [],
	sickDay = null,
	onPause = () => {},
	onFill = () => {},
	onMoveStart,
	onOpenEntry,
	onOpenPause,
	onDelete,
	sheet,
	onPauseTimer = null,
	pause = null,
	onAdd = null,
	onAddPause = null,
	onSick = null,
	stopped = null
}: StartVyProps) {
	const [choosing, setChoosing] = useState(false);
	const [showingFlex, setShowingFlex] = useState(false);
	const [showingBilling, setShowingBilling] = useState(false);
	const billed = billing && billing.perAssignment.length > 0 ? billing : null;
	const current = timer ? timerChoice(timer) : next;
	const names = timer ? timerNames : current && choiceNames(groups, current);
	const todaysLabels =
		sickDay?.labels ??
		(overview
			? [`${minutesLabel(overview.todayActual)} av ${minutesLabel(overview.todayNorm)} idag`]
			: []);
	return (
		<>
			<Sidhuvud title="Idag" subtitle={daySubtitle(today)} bouncing={loading} />
			<div className="innehall">
				{/* The header's end is the account's (issue 66), so the flex is the content's first row. */}
				{((overview && overview.perAssignment.length > 0) || billed || sickLeaves.length > 0) && (
					<div className="flexrad">
						{overview && overview.perAssignment.length > 0 && (
							<Pill
								tone={isFlexNegative(overview.total) ? 'ton-varning' : 'ton-ok'}
								onPress={() => setShowingFlex(true)}
							>
								{`Flex ${flexLabel(overview.total)}`}
							</Pill>
						)}
						{/* Neutral: the app has no target rate (issue 23). */}
						{billed && (
							<Pill onPress={() => setShowingBilling(true)}>
								{`Debiterat ${billingLabel(billed.week)}`}
							</Pill>
						)}
						{sickLeaves.map(({ id, label }) => (
							<Pill
								key={id}
								onPress={() => {
									location.hash = href({ view: 'sjuk', id });
								}}
							>
								{label}
								<Chevron />
							</Pill>
						))}
					</div>
				)}
				{!online && (
					<Notice
						tone="ton-las"
						icon={<OfflineIcon />}
						title="Ingen anslutning"
						detail="Timern går och sparas i telefonen. Resten visar det senast hämtade och kan inte ändras förrän nätet är tillbaka."
					/>
				)}
				{problem === 'blocked' && (
					<Notice
						tone="ton-las"
						icon={<WarningIcon />}
						title="Tiden är skickad"
						detail="Ett intervall i skickad tid sparas bara med nät, så att ändringen loggas. Försök igen när nätet är tillbaka."
					/>
				)}
				{problem === 'failed' && (
					<Notice
						tone="ton-fel"
						icon={<WarningIcon />}
						title="Det gick inte att spara timern"
						detail="Den kan ha startats eller stoppats på en annan enhet. Det som visas är det senaste läget."
					/>
				)}
				{banner}
				{over && (
					<Notice
						tone="ton-varning"
						icon={<WarningIcon />}
						title={`${minutesLabel(over.extra)} mer än schemat`}
						detail={`Du har jobbat ${minutesLabel(over.worked)}, och schemat är ${minutesLabel(over.expected)} idag. Flexen blir ${minutesLabel(over.extra)} högre än planerat.`}
					/>
				)}
				{loading ? null : groups.length === 0 && !timer ? (
					<EmptyState
						icon={<WorkIcon />}
						title="Kom igång"
						text="Fyra steg: arbetsgivaren, kunden, uppdraget och dess tidkoder. Sedan kan du starta timern."
						actions={
							<a className={buttonClass({ variant: 'primary' })} href={href({ view: 'kom-igang' })}>
								Kom igång
							</a>
						}
						note="Allt går att ändra sedan under Inställningar."
					/>
				) : (
					<>
						<Hjul arcs={day?.arcs ?? []} pause={pause?.arc ?? null} sick={sickDay?.arc ?? null}>
							<Chip
								icon={
									chipColour && (
										<svg className={`kodprick accent-kod-${chipColour}`} viewBox="0 0 10 10">
											<circle cx="5" cy="5" r="5" />
										</svg>
									)
								}
								trailing={<ExpandIcon />}
								onPress={() => setChoosing(true)}
								aria-label={`Byt tidkod, nu ${names ? `${names.code} i ${names.assignment}` : 'ingen'}`}
							>
								{names?.code || 'Välj tidkod'}
							</Chip>
							<span
								className={`kh-text-big-number tabular${pause && !pause.counting ? ' dampad' : ''}`}
							>
								{pause ? pause.shown : timer ? elapsedLabel(timer.start, now) : '0 min'}
							</span>
							{pause && (
								<Pill>
									<PauseIcon />
									{pause.label}
								</Pill>
							)}
							{/* In a pause only what is left, which stands still. */}
							{(pause ? todaysLabels.slice(0, sickDay ? 1 : 0) : todaysLabels).map((label) => (
								<span key={label} className="kh-text-item-subtitle dampad">
									{label}
								</span>
							))}
						</Hjul>
						{pause && (
							<div className="knapprad centrerad">
								<Button variant="primary" isDisabled={!pause.online} onPress={pause.onResume}>
									Tillbaka nu
								</Button>
								<Button variant="text" isDisabled={!pause.online} onPress={pause.onChange}>
									Ändra pausen
								</Button>
							</div>
						)}
						{onPauseTimer && (
							<div className="knapprad centrerad">
								{(['lunch', 'errand'] as const).map((kind) => (
									<Button
										key={kind}
										icon={kind === 'lunch' ? <LunchIcon /> : <ErrandIcon />}
										onPress={() => onPauseTimer(kind)}
									>
										{PAUSE_NAMES[kind]}
									</Button>
								))}
							</div>
						)}
						{day && day.rows.length > 0 && (
							<DagRader
								rows={day.rows}
								describe={day.describe}
								accent={day.accent}
								runningId={day.runningId}
								timerPause={day.timerPause ?? null}
								sickWhen={sickDay?.when ?? null}
								open={(entry) =>
									entry.id === day.runningId && onMoveStart
										? { onPress: onMoveStart }
										: onOpenEntry
											? { onPress: () => onOpenEntry(entry) }
											: { href: href({ view: 'dag', date: today }) }
								}
								onFill={onFill}
								onPause={onPause}
								onOpenPause={onOpenPause}
								onDelete={onDelete}
							/>
						)}
						{sickLink && (
							<div className="knapprad centrerad">
								<a className={buttonClass({ variant: 'text' })} href={sickLink.href}>
									{sickLink.text}
								</a>
							</div>
						)}
						{(onAdd || onAddPause) && (
							<div className="knappar-lika">
								{onAdd && (
									<Button variant="tonal" onPress={onAdd}>
										Lägg till intervall
									</Button>
								)}
								{onAddPause && (
									<Button variant="tonal" onPress={onAddPause}>
										Lägg till paus
									</Button>
								)}
							</div>
						)}
						<div className="knapprad centrerad">
							<a
								className={buttonClass({ variant: 'text' })}
								href={href({ view: 'dag', date: today })}
							>
								Visa dagen
							</a>
						</div>
						{/* Apart from Lunch and Ärende: those pause the timer, this ends the day (issue 187). */}
						{onSick && (
							<div className="knapprad">
								<Button variant="outlined" onPress={onSick}>
									Gå hem sjuk
								</Button>
							</div>
						)}
					</>
				)}
				{/* Also when every assignment has ended: their weeks may still need a report. */}
				{overview && overview.unsent > 0 && (
					<div className="kh-pills centrerad">
						{/* Opens the summary of the earliest week that is not sent (issue 141). */}
						<Pill
							tone="ton-varning"
							onPress={() => {
								location.hash = href(
									overview.oldestUnsent
										? { view: 'sammanfattning', week: overview.oldestUnsent }
										: { view: 'vecka', week: null }
								);
							}}
						>
							{overview.unsent === 1
								? '1 rapport ej skickad'
								: `${overview.unsent} rapporter ej skickade`}
							{overview.oldestUnsent && ` · vecka ${Number(overview.oldestUnsent.slice(6))}`}
							<Chevron />
						</Pill>
					</div>
				)}
			</div>
			<KodLista
				isOpen={choosing}
				onOpenChange={setChoosing}
				groups={groups}
				front={front}
				current={current}
				running={timer !== null}
				// Within the timer's first two minutes no earlier time is left, and in a pause the code
				// changes in place.
				backdatable={timer && !pause && now >= timer.start + 2 * 60_000 ? timer : null}
				now={now}
				onChoose={onChoose}
			/>
			{overview && (
				<FlexArk isOpen={showingFlex} onOpenChange={setShowingFlex} overview={overview} />
			)}
			{billed && (
				<DebiteringArk
					isOpen={showingBilling}
					onOpenChange={setShowingBilling}
					billing={billed}
					today={today}
				/>
			)}
			{sheet}
			{stopped && (
				<Snackbar text={stopped.text} action={stopped.action} onAction={stopped.onAction} />
			)}
			{timer && forgotten && (
				<GlomdTimer key={timer.start} isOpen timer={timer} now={now} {...forgotten} />
			)}
		</>
	);
}
