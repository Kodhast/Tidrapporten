// The guide that reports a period to a receiver (mockup "Guiden", issue 149): look over the days,
// the receiver's report as a table, and done. Gets plain values; RapporteraRutt connects it to
// Firestore.
import {
	Button,
	buttonClass,
	Chevron,
	ConfirmDialog,
	Notice,
	Pill,
	Row,
	SegmentedChoice,
	Steps,
	TextField,
	TopBar
} from '@kodhast/web-ui-react';
import { useState, type ReactNode } from 'react';
import { genitive } from '../../domain/installningar.ts';
import { flexLabel } from '../../domain/oversikt.ts';
import {
	listedDays,
	reconcileText,
	restText,
	shortDay,
	type ReconcileDay
} from '../../domain/rapportera.ts';
import type { IsoDate, Minutes, SuggestionMode, UtcMillis } from '../../domain/types.ts';
import { hoursLabel, sentLabel } from '../../domain/vecka.ts';
import { LockIcon, WarningIcon } from '../ikoner';
import { Snackbar } from '../konto';
import { href } from '../rutter.ts';
import { PeriodTabell, type PeriodTabellProps } from './PeriodTabell';

export type GuideStep = 0 | 1 | 2;

export interface RapporteraVyProps {
	/** `Rapportera vecka 51`; `Vecka 51 är rapporterad` on the last step. */
	title: string;
	/** `14–20 dec`, or `4 dagar · Konsultbolaget` for a period that is not a week. */
	subtitle: string;
	receiverName: string;
	step: GuideStep;
	onBack: () => void;
	onStep: (step: GuideStep) => void;
	/** Leaves the guide for the week tab. */
	onLeave: () => void;
	/** Null while the period loads. */
	days: readonly ReconcileDay[] | null;
	/** Time codes and absence types with time but no row at the receiver. */
	unmapped: readonly string[];
	/** Actual and reported time; flex only for the employer, whose report it counts against. */
	figures: { actual: Minutes; reported: Minutes; flex: Minutes | null } | null;
	mode: SuggestionMode;
	onMode: (mode: SuggestionMode) => void;
	table: PeriodTabellProps | null;
	online: boolean;
	busy: boolean;
	onSend: () => void;
	/** When the report was sent, on the last step. */
	sentAt: UtcMillis | null;
	status: 'open' | 'sent' | 'unlocked';
	/** Unlocks the sent report with a reason. */
	onUnlock?: (reason: string) => void;
	/** The next period that waits, another receiver's, on the last step. */
	next?: { label: string; href: string } | null;
	/** The balance, shown on the last step for the employer; null while it loads or for others. */
	balance?: ReactNode;
	/** `sön 27 dec` when the period has days after today, which a send locks too. */
	ongoingUntil?: string | null;
	/** `Kopierat: Utveckling` after a copy. */
	copied: string | null;
	notices?: ReactNode;
	/** The link to the basis for the week, when the period is one. */
	basisHref: string | null;
}

const MODES: { value: SuggestionMode; label: string }[] = [
	{ value: 'fillNorm', label: 'Fyll mot normen' },
	{ value: 'actualQuarter', label: 'Faktisk tid' }
];

const issueCount = (days: readonly ReconcileDay[]) =>
	days.filter((d) => d.issues.length > 0).length;

function Figures({ figures, balance }: Pick<RapporteraVyProps, 'figures' | 'balance'>) {
	if (!figures) return null;
	const cells: [string, ReactNode][] = [
		['FAKTISK', hoursLabel(figures.actual)],
		['RAPPORT', hoursLabel(figures.reported)]
	];
	if (figures.flex !== null) cells.push(['FLEX', flexLabel(figures.flex)]);
	if (balance !== undefined && balance !== null) cells.push(['SALDO', balance]);
	return (
		<div
			className={
				cells.length === 4 ? 'kh-card veckosiffror veckosiffror--fyra' : 'kh-card veckosiffror'
			}
		>
			{cells.map(([label, value]) => (
				<div key={label} className="summa">
					<span className="kh-text-caption dampad">{label}</span>
					<span className="kh-text-big-number">{value}</span>
				</div>
			))}
		</div>
	);
}

export function RapporteraVy(props: RapporteraVyProps) {
	const { step, days, receiverName } = props;
	const steps = ['Stäm av', receiverName, 'Klart'];
	const [unlocking, setUnlocking] = useState(false);
	const [reason, setReason] = useState('');
	let body: ReactNode;
	if (step === 0) {
		const listed = days ? listedDays(days) : [];
		const rest = days ? restText(days) : null;
		const flagged = days ? issueCount(days) : 0;
		body = (
			<>
				<p className="kh-text-body">
					Gå igenom dagarna innan tiden skrivs i rapporten. Tryck på en dag för att öppna den.
				</p>
				{days && (
					<div className="kh-card radlista">
						{listed.map((day) => (
							<Row
								key={day.date}
								title={shortDay(day.date)}
								subtitle={reconcileText(day)}
								trailing={
									day.issues.length > 0 ? <Pill tone="ton-varning">Se över</Pill> : <Chevron />
								}
								href={href({ view: 'dag', date: day.date })}
							/>
						))}
					</div>
				)}
				{days && listed.length === 0 && (
					<p className="kh-text-body dampad">Perioden har ingen tid och ingen norm.</p>
				)}
				{props.unmapped.length > 0 ? (
					<Notice
						tone="ton-varning"
						icon={<WarningIcon />}
						title={`Tid utan rad hos ${receiverName}`}
						detail={`${props.unmapped.join(', ')} kommer inte med. Ge dem en rad under Inställningar.`}
					/>
				) : (
					days && (
						<p className="kh-text-item-subtitle dampad">
							{[rest, `All tid har en rad hos ${receiverName}.`].filter(Boolean).join(' ')}
						</p>
					)
				)}
				<div className="guide-fot">
					<Button variant="primary" block isDisabled={!days} onPress={() => props.onStep(1)}>
						{`Fortsätt till ${receiverName}`}
					</Button>
					{flagged > 0 && (
						<p className="kh-text-item-subtitle dampad centrerad">
							{`Går att fortsätta ändå. ${
								flagged === 1 ? 'En dag' : `${flagged} dagar`
							} behöver ses över.`}
						</p>
					)}
				</div>
			</>
		);
	} else if (step === 1) {
		body = (
			<>
				<Figures figures={props.figures} />
				<SegmentedChoice
					aria-label="Förslag"
					value={props.mode}
					onChange={(value) => props.onMode(value as SuggestionMode)}
					options={MODES}
				/>
				<div className="sammanfattning-rubrik">
					<h2 className="kh-text-section-title">{`${genitive(receiverName)} tidrapport`}</h2>
					<Pill tone="ton-varning">{props.status === 'unlocked' ? 'Upplåst' : 'Ej skickad'}</Pill>
				</div>
				{props.table &&
					(props.table.groups.length === 0 ? (
						<p className="kh-text-body dampad">Ingen tid att rapportera i perioden.</p>
					) : (
						<PeriodTabell {...props.table} />
					))}
				{props.unmapped.length > 0 && (
					<Notice
						tone="ton-varning"
						icon={<WarningIcon />}
						title={`Tid utan rad hos ${receiverName}`}
						detail={`${props.unmapped.join(', ')} kommer inte med. Ge dem en rad under Inställningar.`}
					/>
				)}
				{props.ongoingUntil && (
					<Notice
						tone="ton-varning"
						icon={<WarningIcon />}
						title="Perioden är inte slut"
						detail={`Den går till och med ${props.ongoingUntil}. Det som står för dagarna efter idag låses också när rapporten markeras som skickad.`}
					/>
				)}
				<p className="kh-text-item-subtitle dampad">
					{`Raderna står som i ${genitive(receiverName)} system. Tryck på en siffra för att ändra den, eller på ikonen för att kopiera radens timmar. Ändringar sparas som utkast direkt.`}
				</p>
				<div className="guide-fot">
					<Button
						variant="primary"
						block
						isDisabled={!props.table || !props.online || props.busy}
						isPending={props.busy}
						onPress={props.onSend}
					>
						Markera som skickad
					</Button>
					<Button variant="text" block onPress={props.onLeave}>
						Hoppa över, gör det senare
					</Button>
				</div>
			</>
		);
	} else {
		body = (
			<>
				<Figures figures={props.figures} balance={props.balance} />
				<div className="kh-card radlista">
					<Row
						title={receiverName}
						subtitle={
							props.figures && props.sentAt !== null
								? `${hoursLabel(props.figures.reported)} · skickad ${sentLabel(props.sentAt, true)}`
								: undefined
						}
						trailing={
							props.status === 'unlocked' ? (
								<Pill tone="ton-varning">Upplåst</Pill>
							) : (
								<Pill tone="ton-las">
									<LockIcon />
									Låst
								</Pill>
							)
						}
					/>
				</div>
				{props.table && props.table.groups.length > 0 && <PeriodTabell {...props.table} />}
				<p className="kh-text-item-subtitle dampad">
					Perioden är låst. En ändring av tiden i den kräver ett skäl, som loggas.
				</p>
				<div className="guide-fot">
					{props.next ? (
						<>
							<a
								className={buttonClass({ variant: 'primary', block: true })}
								href={props.next.href}
							>
								{props.next.label}
							</a>
							<Button variant="text" block onPress={props.onLeave}>
								Klar för nu
							</Button>
						</>
					) : (
						<Button variant="primary" block onPress={props.onLeave}>
							Klar
						</Button>
					)}
					{props.basisHref && (
						<a className={buttonClass({ variant: 'text', block: true })} href={props.basisHref}>
							Underlag för veckan
						</a>
					)}
					{props.status === 'sent' && props.onUnlock && (
						<Button
							variant="text"
							block
							isDisabled={!props.online || props.busy}
							onPress={() => {
								setReason('');
								setUnlocking(true);
							}}
						>
							Lås upp
						</Button>
					)}
				</div>
				<ConfirmDialog
					isOpen={unlocking}
					onOpenChange={setUnlocking}
					title="Lås upp rapporten?"
					text="Rapporten blir upplåst tills du markerar den som skickad igen. Varje ändring loggas med tid och skäl."
					confirmLabel="Lås upp"
					isConfirmDisabled={reason.trim() === ''}
					onConfirm={() => props.onUnlock?.(reason.trim())}
				>
					<TextField
						label="Skäl"
						description="Krävs"
						multiline
						value={reason}
						onChange={setReason}
						maxLength={500}
					/>
				</ConfirmDialog>
			</>
		);
	}

	return (
		<>
			<TopBar
				title={props.title}
				onBack={props.onBack}
				bouncing={days === null && props.table === null}
			/>
			<div className="innehall">
				<p className="kh-text-item-subtitle dampad">{props.subtitle}</p>
				<Steps steps={steps} current={step === 2 ? steps.length : step} doneTone="ton-ok" />
				{props.notices}
				{body}
			</div>
			{props.copied && <Snackbar text={props.copied} />}
		</>
	);
}

/** The day a period that is not a week is named by in the subtitle: `4 dagar · Konsultbolaget`. */
export const daysSubtitle = (dates: readonly IsoDate[], receiverName: string): string =>
	`${dates.length} ${dates.length === 1 ? 'dag' : 'dagar'} · ${receiverName}`;
