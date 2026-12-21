// The week for an account with receivers on the top level (mockup "Veckan", issue 149): the
// week's figures, the period that has ended and waits for a report, each receiver's periods with
// their state, and the days with what needs looking over. Gets plain values; VeckaRutt connects
// it to Firestore.
import {
	Button,
	buttonClass,
	Chevron,
	Notice,
	PeriodPicker,
	Pill,
	Row
} from '@kodhast/web-ui-react';
import type { ReactNode } from 'react';
import { plural } from '../../domain/installningar.ts';
import {
	listedDays,
	reconcileText,
	shortDay,
	type ReceiverPeriod,
	type ReconcileDay
} from '../../domain/rapportera.ts';
import type { Minutes } from '../../domain/types.ts';
import { hoursLabel } from '../../domain/vecka.ts';
import { LockIcon, WarningIcon } from '../ikoner';
import { Sidhuvud } from '../konto';
import { href } from '../rutter.ts';

export interface PeriodRow {
	period: ReceiverPeriod;
	/** `Vecka 51 · 14–20 dec · inte rapporterad`. */
	line: string;
}

export interface PeriodVeckaVyProps {
	/** `Vecka 47 · 16–22 nov`. */
	label: string;
	onWeek: (step: -1 | 1) => void;
	failed: boolean;
	/** Null while the week loads. */
	figures: { actual: Minutes; norm: Minutes } | null;
	/** The period that has ended and is not reported, whatever week is shown. */
	pending: {
		title: string;
		/** `Rapportera vecka 51`. */
		action: string;
		href: string;
		detail: string;
		onChange: () => void;
	} | null;
	/** How many periods have ended without a report. */
	toReport: number;
	/** Each receiver's periods that share a day with the week; null while they load. */
	periods: readonly PeriodRow[] | null;
	days: readonly ReconcileDay[] | null;
	/** The sheet that changes a period, and what went wrong. */
	children?: ReactNode;
}

const STATE = {
	sent: (
		<Pill tone="ton-las">
			<LockIcon />
			Låst
		</Pill>
	),
	unlocked: <Pill tone="ton-varning">Upplåst</Pill>,
	ended: <Pill tone="ton-varning">Ej skickad</Pill>,
	empty: <Chevron />,
	ongoing: <Chevron />
};

export function PeriodVeckaVy(props: PeriodVeckaVyProps) {
	const { figures, pending, periods, days } = props;
	const listed = days ? listedDays(days) : [];
	return (
		<>
			<Sidhuvud
				title="Veckan"
				bouncing={periods === null && !props.failed}
				subtitle={
					periods &&
					(props.toReport === 0
						? 'Inget att rapportera'
						: `${plural(props.toReport, 'period', 'perioder')} att rapportera`)
				}
			/>
			<div className="innehall">
				<PeriodPicker
					aria-label="Vecka"
					label={props.label}
					previousLabel="Föregående vecka"
					nextLabel="Nästa vecka"
					onPrevious={() => props.onWeek(-1)}
					onNext={() => props.onWeek(1)}
				/>
				{props.failed && (
					<Notice
						tone="ton-fel"
						icon={<WarningIcon />}
						title="Det gick inte att läsa veckan"
						detail="Det som visas är det senaste kända läget."
					/>
				)}
				{props.children}
				{figures && (
					<div className="kh-card veckosiffror veckosiffror--tva">
						<div className="summa">
							<span className="kh-text-caption dampad">FAKTISK</span>
							<span className="kh-text-big-number">{hoursLabel(figures.actual)}</span>
						</div>
						<div className="summa">
							<span className="kh-text-caption dampad">NORM</span>
							<span className="kh-text-big-number">{hoursLabel(figures.norm)}</span>
						</div>
					</div>
				)}
				{pending && (
					<div className="kh-card sammanfattning-kort">
						<h2 className="kh-text-item-title">{pending.title}</h2>
						<p className="kh-text-item-subtitle dampad">{pending.detail}</p>
						<a className={buttonClass({ variant: 'primary', block: true })} href={pending.href}>
							{pending.action}
						</a>
						<Button variant="text" block onPress={pending.onChange}>
							Ändra perioden
						</Button>
					</div>
				)}
				{periods && (
					<section className="sektion">
						<h2 className="kh-text-section-title">Rapporter</h2>
						{periods.length === 0 ? (
							<p className="kh-text-item-subtitle dampad">Ingen period den här veckan.</p>
						) : (
							<div className="kh-card radlista">
								{periods.map(({ period, line }) => (
									<Row
										key={`${period.receiver.id}_${period.from}`}
										title={period.receiver.name}
										subtitle={line}
										trailing={STATE[period.state]}
										href={href({
											view: 'rapportera',
											receiverId: period.receiver.id,
											from: period.from
										})}
									/>
								))}
							</div>
						)}
					</section>
				)}
				{days && listed.length > 0 && (
					<section className="sektion">
						<h2 className="kh-text-section-title">Dagar</h2>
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
					</section>
				)}
			</div>
		</>
	);
}
