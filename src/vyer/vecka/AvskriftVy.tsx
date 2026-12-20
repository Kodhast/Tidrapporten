// The transcript (mockup "Avskrift" and "Lås upp rapporten?", issue 20): the receiver's codes in
// their order with hours per day and sum, to type into the receiver's own system. An open report
// is marked as sent here; a sent one shows as it was sent and can be unlocked with a reason.
import { Button, ConfirmDialog, Notice, TextField, TopBar } from '@kodhast/web-ui-react';
import { useState, type ReactNode } from 'react';
import { transcriptDays } from '../../domain/sammanfattning.ts';
import { sentLabel } from '../../domain/vecka.ts';
import { LockIcon } from '../ikoner';
import { AvskriftTabell, type AvskriftRow } from './AvskriftTabell';
import { goBackTo, type Route } from '../rutter.ts';

export interface AvskriftVyProps {
	title: string;
	/** The view the back arrow returns to. */
	back: Route;
	rows: readonly AvskriftRow[];
	/** When the report was sent; null for one that is not sent. */
	sentAt: number | null;
	online: boolean;
	/** A send or unlock is on its way. */
	busy: boolean;
	onSend: () => void;
	onUnlock: (reason: string) => void;
	/** The offline notice and the failure notice, above the rest. */
	notices?: ReactNode;
}

export function AvskriftVy(props: AvskriftVyProps) {
	const { rows } = props;
	const [unlocking, setUnlocking] = useState(false);
	const [reason, setReason] = useState('');
	// Saturday and Sunday get their own columns only when they have time.
	const days = transcriptDays(rows.map((r) => r.line));
	const weekend = days.length === 7;
	const locked = props.sentAt !== null;
	return (
		<>
			<TopBar title={props.title} onBack={() => goBackTo(props.back)} />
			<div className="innehall dag">
				{props.notices}
				{locked ? (
					<Notice
						tone="ton-las"
						icon={<LockIcon />}
						title={`Skickad ${sentLabel(props.sentAt!, true)} · låst`}
						detail="Det här är rapporten som den såg ut när den skickades."
					/>
				) : (
					<p className="kh-text-item-subtitle">
						Skriv av i mottagarens system. Koderna står i deras ordning.
					</p>
				)}
				{rows.length === 0 ? (
					<p className="kh-text-body dampad">Ingen tid att rapportera den här veckan.</p>
				) : (
					<div className="kh-card avskrift-kort">
						<AvskriftTabell rows={rows} days={days} />
					</div>
				)}
				{!weekend && rows.length > 0 && (
					<div className="kh-card radlista">
						<div className="kh-row">
							<div className="kh-row__text">
								<span className="kh-row__title">Lördag och söndag</span>
								<span className="kh-row__subtitle">Ingen tid</span>
							</div>
						</div>
					</div>
				)}
			</div>
			<div className="dag-fot centrerad-fot">
				{locked ? (
					<Button
						variant="text"
						isDisabled={!props.online || props.busy}
						onPress={() => {
							setReason('');
							setUnlocking(true);
						}}
					>
						Lås upp
					</Button>
				) : (
					<Button
						variant="primary"
						block
						isDisabled={!props.online}
						isPending={props.busy}
						onPress={props.onSend}
					>
						Markera som skickad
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
				onConfirm={() => props.onUnlock(reason.trim())}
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
