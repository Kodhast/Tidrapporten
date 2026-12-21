// A receiver's report (ADR 0024, mockup "Inställningar: arbetsgivaren"): the rows of its time
// report in the receiver's order, which time lands on each row, a warning for what has no row,
// and how the period's suggestion is made. Each change is saved at once.
import {
	BottomSheet,
	Button,
	Notice,
	ReorderList,
	SegmentedChoice,
	SwitchRow,
	TextField
} from '@kodhast/web-ui-react';
import { useState } from 'react';
import { genitive, nameError, newId } from '../../domain/installningar.ts';
import {
	rowOf,
	sourceLabel,
	sourcesOfRow,
	unmappedSources,
	withoutRow,
	withRow,
	withRowOrder,
	type RowSource
} from '../../domain/mottagare.ts';
import type { Id, Receiver, SuggestionMode } from '../../domain/types.ts';
import { WarningIcon } from '../ikoner';
import { SaveFailed, useSave } from './delar';
import { SUGGESTION_LABELS } from './UppdragVy';

export interface RapportRaderProps {
	receiver: Receiver;
	/** What can land on the rows: the codes in the receiver's scope and the absence types. */
	sources: readonly RowSource[];
	online: boolean;
	onSave: (after: Receiver) => Promise<void>;
}

/** The row sheet: a new row (id null) or one of the receiver's, and what lands on it. */
interface RowSheet {
	id: Id | null;
	name: string;
	sourceIds: readonly Id[];
}

export function RapportRader({ receiver, sources, online, onSave }: RapportRaderProps) {
	const [sheet, setSheet] = useState<RowSheet | null>(null);
	const save = useSave();
	const owner = genitive(receiver.name);
	const missing = unmappedSources(receiver, sources);
	const enabled = online && !save.pending;

	const store = (after: Receiver) =>
		void save.run(() => onSave(after)).then((saved) => saved && setSheet(null));
	const listed = receiver.rows.find((r) => r.id === sheet?.id);
	const before = listed ? sourcesOfRow(receiver, listed.id, sources).map((s) => s.id) : [];
	const dirty =
		sheet !== null &&
		(listed?.name !== sheet.name.trim() ||
			[...before].sort().join() !== [...sheet.sourceIds].sort().join());
	const apply = () => {
		if (!sheet) return;
		// What lands on the row from outside the list (an archived code) stays on it.
		const hidden = Object.keys(receiver.mapping).filter(
			(id) => receiver.mapping[id] === sheet.id && !sources.some((s) => s.id === id)
		);
		store(
			withRow(receiver, { id: sheet.id ?? newId(), name: sheet.name.trim() }, [
				...hidden,
				...sheet.sourceIds
			])
		);
	};
	const toggle = (sourceId: Id, on: boolean) =>
		setSheet(
			(s) =>
				s && {
					...s,
					sourceIds: on ? [...s.sourceIds, sourceId] : s.sourceIds.filter((id) => id !== sourceId)
				}
		);

	return (
		<>
			<section className="sektion">
				<h2 className="kh-text-section-title">{`Rader i ${owner} tidrapport`}</h2>
				<p className="kh-text-item-subtitle dampad">
					Som de står i {owner} system, i samma ordning. Varje rad säger vilken tid som hamnar där.
					Dra för att flytta.
				</p>
				<SaveFailed failed={save.failed} />
				{receiver.rows.length > 0 && (
					<ReorderList
						aria-label={`Rader i ${owner} tidrapport`}
						items={receiver.rows.map((row) => {
							const landing = sourcesOfRow(receiver, row.id, sources).map(sourceLabel);
							return {
								id: row.id,
								title: row.name,
								subtitle: landing.length > 0 ? `← ${landing.join(', ')}` : 'Ingen tid hamnar här',
								textValue: row.name
							};
						})}
						onReorder={(ids) => enabled && store(withRowOrder(receiver, ids))}
						onAction={(id) => {
							const row = receiver.rows.find((r) => r.id === id);
							if (!row) return;
							setSheet({
								id,
								name: row.name,
								sourceIds: sourcesOfRow(receiver, id, sources).map((s) => s.id)
							});
						}}
					/>
				)}
				{missing.length > 0 && (
					<Notice
						tone="ton-varning"
						icon={<WarningIcon />}
						title={
							missing.length === 1
								? `${sourceLabel(missing[0]!)} har ingen rad`
								: `${missing.length} har ingen rad: ${missing.map(sourceLabel).join(', ')}`
						}
						detail="Tiden kommer inte med i rapporten förrän den fått en rad."
					/>
				)}
				<div>
					<Button
						variant="text"
						isDisabled={!online}
						onPress={() => setSheet({ id: null, name: '', sourceIds: [] })}
					>
						Lägg till rad
					</Button>
				</div>
			</section>

			<section className="sektion">
				<h2 className="kh-text-section-title">{`Förslag i ${owner} rapport`}</h2>
				<SegmentedChoice
					aria-label="Förslag för perioden"
					options={(['fillNorm', 'actualQuarter'] as const).map((value) => ({
						value,
						label: SUGGESTION_LABELS[value]
					}))}
					value={receiver.suggestionMode}
					onChange={(value) =>
						enabled && store({ ...receiver, suggestionMode: value as SuggestionMode })
					}
				/>
				<div className="kh-card radlista">
					<SwitchRow
						title="Bryt perioden vid månadsskifte"
						subtitle="En period slutar på månadens sista dag när den kommer före söndagen"
						isSelected={receiver.breakAtMonthEnd}
						isDisabled={!enabled}
						onChange={(breakAtMonthEnd) => store({ ...receiver, breakAtMonthEnd })}
					/>
				</div>
			</section>

			<BottomSheet
				title={sheet?.id ? 'Ändra rad' : 'Ny rad'}
				subtitle={`Som den heter hos ${receiver.name}`}
				isOpen={sheet !== null}
				onOpenChange={(open) => !open && setSheet(null)}
				footer={
					<Button
						variant="primary"
						block
						isDisabled={!sheet || nameError(sheet.name) !== null || !dirty || !online}
						isPending={save.pending}
						onPress={apply}
					>
						{sheet?.id ? 'Klar' : 'Lägg till'}
					</Button>
				}
			>
				{sheet && (
					<>
						<TextField
							label="Kod och namn"
							value={sheet.name}
							onChange={(name) => setSheet({ ...sheet, name })}
						/>
						{sources.length > 0 && (
							<>
								<h3 className="kh-text-section-title">Tid som hamnar på raden</h3>
								<div className="kh-card radlista">
									{sources.map((source) => {
										const other = rowOf(receiver, source.id);
										return (
											<SwitchRow
												key={source.id}
												title={sourceLabel(source)}
												subtitle={
													other && other.id !== sheet.id ? `Nu på ${other.name}` : undefined
												}
												isSelected={sheet.sourceIds.includes(source.id)}
												onChange={(on) => toggle(source.id, on)}
											/>
										);
									})}
								</div>
							</>
						)}
						{listed && (
							<>
								<p className="kh-text-item-subtitle dampad">
									Skickade rapporter behåller raden som den skickades.
								</p>
								<div>
									<Button
										variant="destructiveText"
										isDisabled={!enabled}
										onPress={() => store(withoutRow(receiver, listed.id))}
									>
										Ta bort raden
									</Button>
								</div>
							</>
						)}
					</>
				)}
			</BottomSheet>
		</>
	);
}
