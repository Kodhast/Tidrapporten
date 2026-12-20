// The week's summary (issue 141, mockup "Veckans sammanfattning"): the week's actual and reported
// time, flex and balance, and every receiver's transcript on one page, with a copy button on each
// code's row and "Markera som skickad" per receiver. Gets plain values; SammanfattningRutt
// connects it to Firestore.
import { Button, Notice, Pill, TopBar } from '@kodhast/web-ui-react';
import type { ReactNode } from 'react';
import { flexLabel } from '../../domain/oversikt.ts';
import type { Minutes, UtcMillis } from '../../domain/types.ts';
import { hoursLabel, sentLabel } from '../../domain/vecka.ts';
import { LockIcon, WarningIcon } from '../ikoner';
import { Snackbar } from '../konto';
import { AvskriftTabell, type AvskriftRow } from './AvskriftTabell';
import { goBackTo, type Route } from '../rutter.ts';

export interface SummaryCard {
	key: string;
	assignmentId: string;
	receiverId: string;
	/** `1 · Konsultbolaget`. */
	title: string;
	reportHref: string;
	status: 'open' | 'unlocked' | 'sent';
	/** When a sent report was sent. */
	sentAt: UtcMillis | null;
	rows: readonly AvskriftRow[];
	days: readonly number[];
	/** Codes and absence types with time that the receiver has no code for. */
	unmapped: readonly string[];
}

export interface SummaryAssignment {
	key: string;
	name: string;
	actual: Minutes;
	cards: readonly SummaryCard[];
}

export interface SammanfattningVyProps {
	/** `Sammanfattning · vecka 51`. */
	title: string;
	/** The view the back arrow returns to. */
	back: Route;
	/** Null while the week loads. */
	figures: { actual: Minutes; reported: Minutes; flex: Minutes; balance: Minutes | null } | null;
	assignments: readonly SummaryAssignment[] | null;
	online: boolean;
	/** The card whose report is being sent. */
	sending: string | null;
	onSend: (card: SummaryCard) => void;
	onCopyRow: (card: SummaryCard, row: AvskriftRow) => void;
	/** `Kopierat: Utveckling` after a copy, null otherwise. */
	copied: string | null;
	/** The offline notice and the failure notice, above the rest. */
	notices?: ReactNode;
}

const STATUS = {
	sent: (
		<Pill tone="ton-las">
			<LockIcon />
			Låst
		</Pill>
	),
	unlocked: <Pill tone="ton-varning">Upplåst</Pill>,
	open: <Pill tone="ton-varning">Ej skickad</Pill>
};

const Figure = ({ caption, value }: { caption: string; value: string }) => (
	<div className="summa">
		<span className="kh-text-caption dampad">{caption}</span>
		<span className="kh-text-quantity">{value}</span>
	</div>
);

export function SammanfattningVy(props: SammanfattningVyProps) {
	const { figures, assignments } = props;
	// One main action in the view (D-3): the first receiver not sent; the others' sends are tonal.
	const firstOpen = assignments?.flatMap((a) => a.cards).find((c) => c.status !== 'sent')?.key;
	return (
		<>
			<TopBar title={props.title} onBack={() => goBackTo(props.back)} />
			<div className="innehall dag">
				{props.notices}
				{figures && (
					<div className="kh-card veckosiffror veckosiffror--fyra">
						<Figure caption="FAKTISK" value={hoursLabel(figures.actual)} />
						<Figure caption="RAPPORT" value={hoursLabel(figures.reported)} />
						<Figure caption="FLEX" value={flexLabel(figures.flex)} />
						<Figure
							caption="SALDO"
							value={figures.balance === null ? '…' : flexLabel(figures.balance)}
						/>
					</div>
				)}
				{assignments?.length === 0 && (
					<p className="kh-text-body dampad">Ingen tid att rapportera den här veckan.</p>
				)}
				{assignments && assignments.length > 0 && (
					<p className="kh-text-item-subtitle">
						Skriv av i varje mottagares system, eller kopiera en rad i taget. Koderna står i
						mottagarens ordning.
					</p>
				)}
				{assignments?.map((a) => (
					<section key={a.key} className="sektion">
						<h2 className="kh-text-section-title">{`${a.name} · ${hoursLabel(a.actual)}`}</h2>
						{a.cards.length === 0 && (
							<p className="kh-text-item-subtitle dampad">
								Uppdraget har inga mottagare. Lägg till dem under Inställningar.
							</p>
						)}
						{a.cards.map((card) => (
							<div key={card.key} className="kh-card sammanfattning-kort">
								<div className="sammanfattning-rubrik">
									<a className="kh-text-item-title" href={card.reportHref}>
										{card.title}
									</a>
									{STATUS[card.status]}
								</div>
								{card.unmapped.length > 0 && (
									<Notice
										tone="ton-varning"
										icon={<WarningIcon />}
										title="Tid utan kod"
										detail={`${card.unmapped.join(', ')} kommer inte med. Koppla dem under Inställningar.`}
									/>
								)}
								{card.rows.length === 0 ? (
									<p className="kh-text-item-subtitle dampad">Ingen tid till den här mottagaren.</p>
								) : (
									<div className="avskrift-kort">
										<AvskriftTabell
											rows={card.rows}
											days={card.days}
											onCopyRow={(row) => props.onCopyRow(card, row)}
										/>
									</div>
								)}
								<div className="sammanfattning-fot">
									{card.status === 'sent' ? (
										<span className="kh-text-item-subtitle">
											{card.sentAt === null ? 'Skickad' : `Skickad ${sentLabel(card.sentAt, true)}`}
										</span>
									) : (
										<Button
											variant={card.key === firstOpen ? 'primary' : 'tonal'}
											isDisabled={
												!props.online || (props.sending !== null && props.sending !== card.key)
											}
											isPending={props.sending === card.key}
											onPress={() => props.onSend(card)}
										>
											Markera som skickad
										</Button>
									)}
								</div>
							</div>
						))}
					</section>
				))}
			</div>
			{props.copied && <Snackbar text={props.copied} />}
		</>
	);
}
