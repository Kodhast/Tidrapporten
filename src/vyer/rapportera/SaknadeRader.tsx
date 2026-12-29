// Time in the period without a row at the receiver (issue 208): the warning, and a sheet that
// gives a code or an absence type a new row or one the receiver has. The row is saved on the
// receiver at once, as in the settings, so the report follows and later reports have it too.
import { BottomSheet, Button, Notice, Row, TextField } from '@kodhast/web-ui-react';
import { useState } from 'react';
import { genitive, nameError, newId } from '../../domain/installningar.ts';
import { withRow, withSourceOn } from '../../domain/mottagare.ts';
import type { Id, Receiver } from '../../domain/types.ts';
import { WarningIcon } from '../ikoner';
import { ChoiceRow, SaveFailed, useSave } from '../installningar/delar';

/** A time code or an absence type with time in the period but no row. */
export interface MissingRow {
	id: Id;
	name: string;
	/** The name with where it comes from: `Uppdrag A · Utveckling`. */
	label: string;
}

export interface SaknadeRaderProps {
	receiver: Receiver;
	missing: readonly MissingRow[];
	/** The rows with hours changed by hand in the period: those stay as they are (ADR 0024). */
	changedRows: ReadonlySet<Id>;
	online: boolean;
	onSave: (after: Receiver) => Promise<void>;
}

export function SaknadeRader({
	receiver,
	missing,
	changedRows,
	online,
	onSave
}: SaknadeRaderProps) {
	// `rowId` is '' for a new row, which gets the name.
	const [sheet, setSheet] = useState<{ source: MissingRow; rowId: Id | ''; name: string } | null>(
		null
	);
	const save = useSave();
	// It got a row meanwhile, here or on another device: nothing left to ask.
	const open = sheet !== null && missing.some((m) => m.id === sheet.source.id);
	// The chosen row may have been taken away on another device.
	const rowId = receiver.rows.some((r) => r.id === sheet?.rowId) ? sheet!.rowId : '';
	const apply = () => {
		if (!sheet) return;
		const { source } = sheet;
		const after =
			rowId === ''
				? withRow(receiver, { id: newId(), name: sheet.name.trim() }, [source.id])
				: withSourceOn(receiver, source.id, rowId);
		void save.run(() => onSave(after)).then((saved) => saved && setSheet(null));
	};

	return (
		<>
			{missing.length > 0 && (
				<section className="sektion">
					<Notice
						tone="ton-varning"
						icon={<WarningIcon />}
						title={`Tid utan rad hos ${receiver.name}`}
						detail="Kommer inte med i rapporten förrän den fått en rad."
					/>
					<div className="kh-card radlista">
						{missing.map((source) => (
							<Row
								key={source.id}
								title={source.label}
								trailing={
									<Button
										aria-label={`Lägg till rad för ${source.label}`}
										isDisabled={!online || save.pending}
										onPress={() => {
											save.clear();
											setSheet({ source, rowId: '', name: source.name });
										}}
									>
										Lägg till rad
									</Button>
								}
							/>
						))}
					</div>
				</section>
			)}
			<BottomSheet
				title={`Rad för ${sheet?.source.name ?? ''}`}
				subtitle="Gäller också kommande rapporter"
				isOpen={open}
				onOpenChange={(next) => !next && setSheet(null)}
				footer={
					<Button
						variant="primary"
						block
						isDisabled={!sheet || !online || (rowId === '' && nameError(sheet.name) !== null)}
						isPending={save.pending}
						onPress={apply}
					>
						{rowId === '' ? 'Lägg till raden' : 'Spara'}
					</Button>
				}
			>
				{sheet && (
					<>
						<SaveFailed failed={save.failed} />
						{receiver.rows.length > 0 && (
							<ChoiceRow
								label={`Rad hos ${receiver.name}`}
								options={receiver.rows}
								value={rowId}
								onChange={(next) => setSheet({ ...sheet, rowId: next })}
								noneLabel="Ny rad"
							/>
						)}
						{rowId === '' ? (
							<TextField
								label="Kod och namn"
								description={`Som den står i ${genitive(receiver.name)} system`}
								value={sheet.name}
								onChange={(name) => setSheet({ ...sheet, name })}
							/>
						) : changedRows.has(rowId) ? (
							<Notice
								tone="ton-varning"
								icon={<WarningIcon />}
								title="Raden har timmar du ändrat för hand"
								detail={`De ligger fast. Se efter i rapporten att tiden för ${sheet.source.name} är med de dagarna.`}
							/>
						) : (
							<p className="kh-text-item-subtitle dampad">
								{`${sheet.source.name} räknas ihop med den tid som redan hamnar på raden.`}
							</p>
						)}
					</>
				)}
			</BottomSheet>
		</>
	);
}
