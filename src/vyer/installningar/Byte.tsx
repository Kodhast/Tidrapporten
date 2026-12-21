// The settings' section for the move to a report per receiver (ADR 0024), shown to an account that
// still has its receivers below the assignments. The owner starts it; a copy is downloaded first.
import { Button, ConfirmDialog, Notice } from '@kodhast/web-ui-react';
import { useState } from 'react';
import { MoveRefusedError, type MoveRefusal, type MoveResult } from '../../data/flytt.ts';
import { CheckIcon, WarningIcon } from '../ikoner';

export interface ByteProps {
	online: boolean;
	/** Downloads a copy of everything and moves the account. Undefined once it is moved. */
	onMove?: () => Promise<MoveResult>;
}

const REFUSALS: Record<MoveRefusal, { title: string; detail: string }> = {
	moved: {
		title: 'Kontot är redan bytt',
		detail: 'Ladda om sidan.'
	},
	unlocked: {
		title: 'En veckorapport är upplåst',
		detail: 'Skicka den igen från fliken Veckan och byt sedan.'
	},
	nothing: {
		title: 'Det finns ingen arbetsgivare att rapportera till',
		detail: 'Lägg till en arbetsgivare först.'
	},
	rows: {
		title: 'Arbetsgivarens rapport får för många rader',
		detail: 'En rapport har högst 100 rader. Arkivera tidkoder som inte används och byt sedan.'
	}
};

export function Byte({ online, onMove }: ByteProps) {
	const [asking, setAsking] = useState(false);
	const [pending, setPending] = useState(false);
	const [problem, setProblem] = useState<MoveRefusal | 'failed' | null>(null);
	const [result, setResult] = useState<MoveResult | null>(null);
	if (!onMove && !result) return null;

	const move = () => {
		if (!onMove) return;
		setPending(true);
		setProblem(null);
		onMove()
			.then(setResult)
			.catch((error: unknown) =>
				setProblem(error instanceof MoveRefusedError ? error.why : 'failed')
			)
			.finally(() => setPending(false));
	};

	return (
		<section className="sektion">
			<h2 className="kh-text-section-title">Rapportering</h2>
			{result ? (
				<Notice
					tone="ton-ok"
					icon={<CheckIcon />}
					title="Kontot rapporterar nu per mottagare"
					detail={[
						`${result.receivers.map((r) => r.name).join(', ')} har fått sin rapport. Raderna ställs in under arbetsgivaren och kunden.`,
						result.left.length > 0 ? `Inte flyttade: ${result.left.join(', ')}.` : '',
						result.unreported.length > 0
							? `Uppdrag utan arbetsgivare kommer inte med i någon rapport: ${result.unreported.join(', ')}.`
							: ''
					]
						.filter(Boolean)
						.join(' ')}
				/>
			) : (
				<>
					<p className="kh-text-body">
						Rapporten kan höra till mottagaren i stället för uppdraget: arbetsgivaren får en rapport
						för alla uppdrag, internt arbete och frånvaro, och en guide leder genom perioden när den
						är slut.
					</p>
					{problem && (
						<Notice
							tone="ton-fel"
							icon={<WarningIcon />}
							title={problem === 'failed' ? 'Det gick inte att byta' : REFUSALS[problem].title}
							detail={
								problem === 'failed'
									? 'Inget är ändrat. Kontrollera anslutningen och försök igen.'
									: REFUSALS[problem].detail
							}
						/>
					)}
					<div>
						<Button
							variant="outlined"
							isDisabled={!online}
							isPending={pending}
							onPress={() => setAsking(true)}
						>
							Byt till rapport per mottagare
						</Button>
					</div>
				</>
			)}
			<ConfirmDialog
				isOpen={asking}
				onOpenChange={setAsking}
				title="Byta till rapport per mottagare?"
				text="Först laddas en kopia av all data ner. Arbetsgivaren och de kunder som får en rapport får var sin mottagare med raderna från uppdragen. Tidkoder utan rad hos arbetsgivaren får en egen rad. Skickade veckor rörs inte. Det nya flödet börjar med den här veckan, eller veckan efter om den redan är skickad: skicka äldre veckor som inte är skickade innan du byter. Andra mottagare än arbetsgivaren och kunden flyttas inte. Bytet går inte att ångra i appen."
				confirmLabel="Ladda ner och byt"
				onConfirm={move}
			/>
		</section>
	);
}
