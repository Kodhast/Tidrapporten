// A sick leave (mockup "Sjukskrivning", issue 187): its state, its steps, what to remember, and
// "Jag är frisk". Each change is made in a sheet.
import {
	BottomSheet,
	Button,
	ConfirmDialog,
	Pill,
	Row,
	TextField,
	TopBar
} from '@kodhast/web-ui-react';
import { useState, type ReactNode } from 'react';
import { datesLabel, dayName, minutesLabel } from '../../domain/dag.ts';
import { plural } from '../../domain/installningar.ts';
import {
	certificateDate,
	changeStep,
	coversDate,
	gradeOn,
	leaveDay,
	scheduleLabel,
	spanProblem,
	stepOn,
	stepStartError,
	withEndDate,
	withoutStep,
	withStep
} from '../../domain/sjukskrivning.ts';
import { addDays } from '../../domain/tid.ts';
import type { IsoDate, Minutes, SickLeave } from '../../domain/types.ts';
import { StegFalt, WHOLE, type Schedule } from './StegFalt';

export interface SjukVyProps {
	leave: SickLeave;
	/** Every leave, for the end that may not run into another. */
	leaves: readonly SickLeave[];
	today: IsoDate;
	/** The employer's or the assignment's name, when there are several to tell apart. */
	scopeName: string | null;
	/** The 14th sick day (`lastSickPayDate`). */
	lastSickPay: IsoDate;
	dayNorm: (date: IsoDate) => Minutes;
	canSave: boolean;
	notices: ReactNode;
	/** Asks what has to be asked and saves; null deletes the leave. */
	onChange: (after: SickLeave | null) => void;
	onBack: () => void;
	sheet: ReactNode;
}

type Open =
	{ kind: 'step'; index: number | null } | { kind: 'end' } | { kind: 'well' } | { kind: 'delete' };

const lower = (text: string) => text.charAt(0).toLowerCase() + text.slice(1);

/** "11–24 januari", "25 januari – 5 februari". */
const spanText = (from: IsoDate, to: IsoDate): string => {
	if (from === to) return datesLabel([from]);
	return from.slice(0, 7) === to.slice(0, 7)
		? `${Number(from.slice(8))}–${datesLabel([to])}`
		: `${datesLabel([from])} – ${datesLabel([to])}`;
};

export function SjukVy(props: SjukVyProps) {
	const { leave, today } = props;
	const [open, setOpen] = useState<Open | null>(null);
	const close = () => setOpen(null);
	const change = (after: SickLeave | null) => {
		close();
		props.onChange(after);
	};
	const ongoing = coversDate(leave, today);
	const ended = leave.to !== null && leave.to < today;
	const grade = gradeOn(leave, ended ? leave.to! : today);
	const current = stepOn(leave, today);
	const steps = leave.steps.map((step, index) => {
		const next = leave.steps[index + 1];
		const last = next ? addDays(next.from, -1) : leave.to;
		return {
			step,
			index,
			title: last ? spanText(step.from, last) : `Från ${datesLabel([step.from])}`
		};
	});
	const certificate = certificateDate(leave);
	const reaches = (date: IsoDate) => leave.to === null || date <= leave.to;
	const passed = (date: IsoDate) =>
		date < today ? <span className="kh-text-item-subtitle dampad">Passerat</span> : undefined;
	return (
		<>
			<TopBar title="Sjukskrivning" onBack={props.onBack} />
			<div className="innehall">
				{props.notices}
				<div className="kh-card summa">
					<span className="kh-text-caption dampad">
						{ongoing ? 'PÅGÅR' : ended ? 'AVSLUTAD' : 'KOMMANDE'}
					</span>
					<span className="kh-text-big-number">{`${grade} % sjuk`}</span>
					<span className="kh-text-item-subtitle dampad">
						{ongoing
							? `Dag ${leaveDay(leave, today)}, sedan ${lower(dayName(leave.from))}`
							: ended
								? `${spanText(leave.from, leave.to!)}, ${plural(leaveDay(leave, leave.to!), 'dag', 'dagar')}`
								: `Från ${lower(dayName(leave.from))}`}
					</span>
					{props.scopeName && (
						<span className="kh-text-item-subtitle dampad">{props.scopeName}</span>
					)}
				</div>
				<section className="sektion">
					<span className="kh-text-caption dampad">STEG</span>
					<div className="kh-card radlista">
						{[...steps].reverse().map(({ step, index, title }) => (
							<Row
								key={step.from}
								title={title}
								subtitle={scheduleLabel(step.weekdays, minutesLabel)}
								tinted={ongoing && step === current && steps.length > 1}
								trailing={<Pill>{`${step.percent} %`}</Pill>}
								onPress={() => setOpen({ kind: 'step', index })}
							/>
						))}
					</div>
					{!ended && (
						<div className="knapprad">
							<Button
								variant="tonal"
								isDisabled={!props.canSave}
								onPress={() => setOpen({ kind: 'step', index: null })}
							>
								Byt grad
							</Button>
						</div>
					)}
				</section>
				<section className="sektion">
					<span className="kh-text-caption dampad">ATT TÄNKA PÅ</span>
					<div className="kh-card radlista">
						{reaches(certificate) && (
							<Row
								title="Läkarintyg från dag 8"
								subtitle={dayName(certificate)}
								trailing={passed(certificate)}
							/>
						)}
						{reaches(props.lastSickPay) && (
							<Row
								title="Sjuklönens sista dag"
								subtitle={
									(props.lastSickPay === addDays(leave.from, 13)
										? `${dayName(props.lastSickPay)}, dag 14.`
										: `${dayName(props.lastSickPay)}, räknat med tidigare sjukdagar.`) +
									(leave.to === props.lastSickPay
										? ''
										: ' Sök sedan sjukpenning hos Försäkringskassan.')
								}
								trailing={passed(props.lastSickPay)}
							/>
						)}
						{leave.exceptDates.length > 0 && (
							<Row title="Dagar med annan frånvaro" subtitle={datesLabel(leave.exceptDates)} />
						)}
						<Row
							title="Slutdatum"
							subtitle={leave.to ? dayName(leave.to) : 'Inte satt'}
							trailing={
								<Button
									variant="text"
									compact
									isDisabled={!props.canSave}
									onPress={() => setOpen({ kind: 'end' })}
								>
									{leave.to ? 'Ändra' : 'Ange'}
								</Button>
							}
						/>
					</div>
				</section>
				{ongoing && (
					<Button
						variant="primary"
						block
						isDisabled={!props.canSave}
						onPress={() => setOpen({ kind: 'well' })}
					>
						Jag är frisk
					</Button>
				)}
				<div className="knapprad centrerad">
					<Button
						variant="destructiveText"
						isDisabled={!props.canSave}
						onPress={() => setOpen({ kind: 'delete' })}
					>
						Ta bort sjukskrivningen
					</Button>
				</div>
			</div>
			{open?.kind === 'step' && (
				<StegArk
					leave={leave}
					leaves={props.leaves}
					index={open.index}
					today={today}
					dayNorm={props.dayNorm}
					canSave={props.canSave}
					onSave={change}
					onClose={close}
				/>
			)}
			{(open?.kind === 'end' || open?.kind === 'well') && (
				<SlutArk
					leave={leave}
					leaves={props.leaves}
					well={open.kind === 'well'}
					today={today}
					canSave={props.canSave}
					onSave={change}
					onClose={close}
				/>
			)}
			<ConfirmDialog
				isOpen={open?.kind === 'delete'}
				onOpenChange={(isOpen) => !isOpen && close()}
				destructive
				title="Ta bort sjukskrivningen?"
				text="All sjuktid från den försvinner och flexen räknas om. Är du frisk igen, välj Jag är frisk i stället. Semester som byttes ut kommer inte tillbaka."
				confirmLabel="Ta bort"
				onConfirm={() => (props.canSave ? change(null) : close())}
			/>
			{props.sheet}
		</>
	);
}

/** A new step ("Byt grad"), or one of the leave's changed. */
function StegArk({
	leave,
	leaves,
	index,
	today,
	dayNorm,
	canSave,
	onSave,
	onClose
}: {
	leave: SickLeave;
	leaves: readonly SickLeave[];
	index: number | null;
	today: IsoDate;
	dayNorm: (date: IsoDate) => Minutes;
	canSave: boolean;
	onSave: (after: SickLeave) => void;
	onClose: () => void;
}) {
	const old = index === null ? null : leave.steps[index]!;
	const [from, setFrom] = useState<string>(
		old?.from ?? (stepStartError(leave, null, today) === null ? today : '')
	);
	const [schedule, setSchedule] = useState<Schedule>(
		// A new step begins from the grade that is in force.
		old ?? leave.steps.at(-1) ?? WHOLE
	);
	const norm = dayNorm(from || leave.from);
	const step = { from, percent: schedule.percent, weekdays: schedule.weekdays };
	const after = index === null ? withStep(leave, step) : changeStep(leave, index, step);
	// The first step's day is the leave's own, which may not run into another leave.
	const error = stepStartError(leave, index, from) ?? spanProblem(after, leaves)?.message ?? null;
	return (
		<BottomSheet
			isOpen
			onOpenChange={(isOpen) => !isOpen && onClose()}
			title={old ? 'Ändra steget' : 'Byt grad'}
			footer={
				<div className="ark-fot">
					{index ? (
						<Button
							variant="destructiveText"
							isDisabled={!canSave}
							onPress={() => onSave(withoutStep(leave, old!.from))}
						>
							Ta bort steget
						</Button>
					) : (
						<span />
					)}
					<Button
						variant="primary"
						isDisabled={!canSave || error !== null || norm === 0}
						onPress={() => onSave(after)}
					>
						Spara
					</Button>
				</div>
			}
		>
			<TextField
				label="Från och med"
				type="date"
				value={from}
				onChange={setFrom}
				errorMessage={from ? (error ?? undefined) : undefined}
			/>
			{norm > 0 && <StegFalt value={schedule} dayNorm={norm} onChange={setSchedule} />}
		</BottomSheet>
	);
}

/** The last sick day: from "Jag är frisk", where one is needed, or as the end that can be left open. */
function SlutArk({
	leave,
	leaves,
	well,
	today,
	canSave,
	onSave,
	onClose
}: {
	leave: SickLeave;
	leaves: readonly SickLeave[];
	well: boolean;
	today: IsoDate;
	canSave: boolean;
	onSave: (after: SickLeave) => void;
	onClose: () => void;
}) {
	const [to, setTo] = useState<string>(
		well ? (leave.from < today ? addDays(today, -1) : today) : (leave.to ?? '')
	);
	const after = withEndDate(leave, to || null);
	const problem = spanProblem(after, leaves);
	const dropped = leave.steps.length - after.steps.length;
	return (
		<BottomSheet
			isOpen
			onOpenChange={(isOpen) => !isOpen && onClose()}
			title={well ? 'Jag är frisk' : 'Slutdatum'}
			footer={
				<div className="ark-fot">
					{!well && leave.to !== null ? (
						<Button variant="text" onPress={() => setTo('')}>
							Tills vidare
						</Button>
					) : (
						<span />
					)}
					<Button
						variant="primary"
						isDisabled={!canSave || problem !== null || (well && !to)}
						onPress={() => onSave(after)}
					>
						{well ? 'Avsluta' : 'Spara'}
					</Button>
				</div>
			}
		>
			<TextField
				label="Sista sjukdagen"
				type="date"
				value={to}
				onChange={setTo}
				description={to ? undefined : 'Tills vidare'}
				errorMessage={problem?.message}
			/>
			{dropped > 0 && (
				<p className="kh-text-item-subtitle dampad">
					{`${dropped === 1 ? 'Ett steg' : `${dropped} steg`} börjar efter den dagen och tas bort.`}
				</p>
			)}
		</BottomSheet>
	);
}
