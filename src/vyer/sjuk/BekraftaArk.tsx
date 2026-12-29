// The question before a sick leave is saved (mockup "Semester i perioden", issue 187): which days
// with other absence become sick days, and the reason when a sent day changes. Worked time is never
// touched.
import { BottomSheet, Button, CheckRow, Notice, TextField } from '@kodhast/web-ui-react';
import { useState } from 'react';
import { dayName, minutesLabel } from '../../domain/dag.ts';
import { plural } from '../../domain/installningar.ts';
import type { LeaveConflict } from '../../domain/sjukskrivning.ts';
import type { AbsenceType, IsoDate } from '../../domain/types.ts';
import { WarningIcon } from '../ikoner';

export interface BekraftaArkProps {
	conflicts: readonly LeaveConflict[];
	/** The days ticked from the start. */
	replaced: readonly IsoDate[];
	absenceTypes: readonly AbsenceType[];
	/** Whether the change moves time on a sent day, with these days replaced. */
	isLocked: (replaced: readonly IsoDate[]) => boolean;
	online: boolean;
	onSave: (replaced: IsoDate[], reason: string) => void;
	onClose: () => void;
}

const days = (n: number) => plural(n, 'dag', 'dagar');

export function BekraftaArk(props: BekraftaArkProps) {
	const { conflicts } = props;
	const [chosen, setChosen] = useState(props.replaced);
	const [reason, setReason] = useState('');
	const locked = props.isLocked(chosen);
	const names = (c: LeaveConflict) => [
		...new Set(
			c.entries.map((e) =>
				e.subject.kind === 'absence'
					? (props.absenceTypes.find(
							(t) => e.subject.kind === 'absence' && t.id === e.subject.absenceTypeId
						)?.name ?? 'Frånvaro')
					: ''
			)
		)
	];
	const all = [...new Set(conflicts.flatMap(names))];
	const what = all.length === 1 ? all[0]! : 'Frånvaro';
	return (
		<BottomSheet
			isOpen
			onOpenChange={(open) => !open && props.onClose()}
			title={conflicts.length > 0 ? `${what} i perioden` : 'Tiden är skickad'}
			subtitle={
				conflicts.length > 0
					? `${days(conflicts.length)} har redan ${what.toLowerCase()}. Välj vilka som blir sjukdagar.`
					: undefined
			}
			footer={
				<div className="ark-fot">
					<Button variant="text" onPress={props.onClose}>
						Avbryt
					</Button>
					<Button
						variant="primary"
						isDisabled={!props.online || (locked && reason.trim() === '')}
						onPress={() => props.onSave([...chosen], reason.trim())}
					>
						{chosen.length > 0 ? `Byt ut ${days(chosen.length)}` : 'Spara'}
					</Button>
				</div>
			}
		>
			{conflicts.length > 0 && (
				<>
					<div className="radlista">
						{conflicts.map((c) => (
							<CheckRow
								key={c.date}
								plain
								title={dayName(c.date)}
								subtitle={`${names(c).join(' och ')} blir sjuk ${minutesLabel(c.sick)}`}
								isSelected={chosen.includes(c.date)}
								onChange={(on) =>
									setChosen((d) => (on ? [...d, c.date] : d.filter((x) => x !== c.date)))
								}
							/>
						))}
					</div>
					<p className="kh-text-item-subtitle dampad">
						{`En dag du inte väljer behåller ${what === 'Semester' ? 'semestern' : 'frånvaron'}. Arbetad tid ändras aldrig.`}
					</p>
				</>
			)}
			{locked && (
				<>
					<Notice
						tone="ton-las"
						icon={<WarningIcon />}
						title={conflicts.length > 0 ? 'Tiden är skickad' : 'En dag ligger i en skickad rapport'}
						detail="Ändringen skrivs i ändringsloggen med skälet. Flexen ändras, rapporten inte."
					/>
					<TextField label="Skäl" value={reason} onChange={setReason} />
				</>
			)}
		</BottomSheet>
	);
}
