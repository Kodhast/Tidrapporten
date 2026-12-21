// The employer's internal time codes (ADR 0024, mockup "Inställningar: arbetsgivaren"): codes for
// work at the employer that belongs to no assignment. They are the codes of the employer's
// built-in internal assignment, and each change is saved at once.
import { Button, Row } from '@kodhast/web-ui-react';
import { useState } from 'react';
import type { Id, Receiver, TimeCode } from '../../domain/types.ts';
import type { CodeChange } from '../../data/installningar.ts';
import { SaveFailed, useSave } from './delar';
import {
	codeFromSheet,
	codeSubtitle,
	KodArk,
	placementLines,
	rowsOfCode,
	type CodeSheet
} from './KodArk';

export interface InternaKoderProps {
	codes: readonly TimeCode[];
	/** The employment has periods: internal time counts against them (ADR 0021). */
	hasEmployment: boolean;
	online: boolean;
	/** The employer's receiver when the account has receivers on the top level (ADR 0024). */
	receiver?: Receiver;
	/**
	 * Saves one code, and with the first one the internal assignment. `row` is the row chosen for
	 * it at the receiver: '' for none, undefined when there is no receiver.
	 */
	onSave: (change: CodeChange, row?: Id | '') => Promise<void>;
	/** Deletes a code that nothing uses; gives the reason when it may not. */
	onDelete: (id: Id) => Promise<string | null>;
}

export function InternaKoder({
	codes,
	hasEmployment,
	online,
	receiver,
	onSave,
	onDelete
}: InternaKoderProps) {
	const [sheet, setSheet] = useState<CodeSheet | null>(null);
	const save = useSave();
	const sorted = [...codes].sort((a, b) => a.order - b.order);
	const listed = codes.find((c) => c.id === sheet?.id);

	const receivers = receiver ? [receiver] : [];
	const store = (change: CodeChange, row?: Id | '') =>
		void save
			.run(() => (receiver ? onSave(change, row) : onSave(change)))
			.then((saved) => saved && setSheet(null));
	const apply = () => {
		// The assignment's id is set when the code is saved: the first code creates the assignment.
		if (sheet) {
			store(
				{ before: listed ?? null, after: codeFromSheet(sheet, codes, '') },
				receiver && (sheet.rows?.[receiver.id] ?? '')
			);
		}
	};
	const open = (code: TimeCode | null) =>
		setSheet({
			id: code?.id ?? null,
			name: code?.name ?? '',
			billable: code?.billable ?? false,
			rows: code ? rowsOfCode(code.id, receivers) : {}
		});

	return (
		<section className="sektion">
			<h2 className="kh-text-section-title">Interna tidkoder</h2>
			<p className="kh-text-item-subtitle dampad">
				Arbete hos arbetsgivaren som inte hör till något uppdrag. Går att välja på timern som vilken
				tidkod som helst.
			</p>
			<SaveFailed failed={save.failed} />
			{sorted.length > 0 && (
				<div className="kh-card radlista">
					{sorted.map((c) => (
						<Row
							key={c.id}
							title={c.name}
							subtitle={[
								codeSubtitle(c),
								...placementLines(rowsOfCode(c.id, receivers), receivers)
							].join(' · ')}
							inactive={c.archived}
							navigates
							onPress={() => open(c)}
						/>
					))}
				</div>
			)}
			{hasEmployment ? (
				<div>
					<Button variant="text" isDisabled={!online} onPress={() => open(null)}>
						Lägg till intern tidkod
					</Button>
				</div>
			) : (
				<p className="kh-text-item-subtitle dampad">
					Lägg till anställningens omfattning och spara först. Flexen för intern tid räknas mot den.
				</p>
			)}
			<KodArk
				sheet={sheet}
				onChange={setSheet}
				listed={listed}
				saved={listed}
				receivers={receivers}
				listedRows={listed ? rowsOfCode(listed.id, receivers) : {}}
				pending={save.pending}
				enabled={online && !save.pending}
				onApply={apply}
				onArchive={() =>
					listed && store({ before: listed, after: { ...listed, archived: !listed.archived } })
				}
				onDelete={async (id) => {
					const refused = await onDelete(id);
					if (refused === null) setSheet(null);
					return refused;
				}}
			/>
		</section>
	);
}
