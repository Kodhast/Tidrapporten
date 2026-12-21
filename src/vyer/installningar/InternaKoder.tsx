// The employer's internal time codes (ADR 0024, mockup "Inställningar: arbetsgivaren"): codes for
// work at the employer that belongs to no assignment. They are the codes of the employer's
// built-in internal assignment, and each change is saved at once.
import { Button, Row } from '@kodhast/web-ui-react';
import { useState } from 'react';
import type { Id, TimeCode } from '../../domain/types.ts';
import type { CodeChange } from '../../data/installningar.ts';
import { SaveFailed, useSave } from './delar';
import { codeFromSheet, codeSubtitle, KodArk, type CodeSheet } from './KodArk';

export interface InternaKoderProps {
	codes: readonly TimeCode[];
	/** The employment has periods: internal time counts against them (ADR 0021). */
	hasEmployment: boolean;
	online: boolean;
	/** Saves one code, and with the first one the internal assignment. */
	onSave: (change: CodeChange) => Promise<void>;
	/** Deletes a code that nothing uses; gives the reason when it may not. */
	onDelete: (id: Id) => Promise<string | null>;
}

export function InternaKoder({
	codes,
	hasEmployment,
	online,
	onSave,
	onDelete
}: InternaKoderProps) {
	const [sheet, setSheet] = useState<CodeSheet | null>(null);
	const save = useSave();
	const sorted = [...codes].sort((a, b) => a.order - b.order);
	const listed = codes.find((c) => c.id === sheet?.id);

	const store = (change: CodeChange) =>
		void save.run(() => onSave(change)).then((saved) => saved && setSheet(null));
	const apply = () => {
		// The assignment's id is set when the code is saved: the first code creates the assignment.
		if (sheet) store({ before: listed ?? null, after: codeFromSheet(sheet, codes, '') });
	};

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
							subtitle={codeSubtitle(c)}
							inactive={c.archived}
							navigates
							onPress={() => setSheet({ id: c.id, name: c.name, billable: c.billable })}
						/>
					))}
				</div>
			)}
			{hasEmployment ? (
				<div>
					<Button
						variant="text"
						isDisabled={!online}
						onPress={() => setSheet({ id: null, name: '', billable: false })}
					>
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
