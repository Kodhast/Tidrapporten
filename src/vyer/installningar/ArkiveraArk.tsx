// The sheet that gives an assignment its last day when it is archived (issue 217, mockup "Arkivering
// med slutdatum"). An archived assignment without an end still counts in the norm.
import { BottomSheet, Button, TextField } from '@kodhast/web-ui-react';
import { useState } from 'react';
import { endError, fullDate, suggestedEnd } from '../../domain/installningar.ts';
import type { Assignment, IsoDate } from '../../domain/types.ts';

export interface LastDay {
	/** The last day with time on the assignment, or null without any. */
	day: IsoDate | null;
	/** The last sick day it may share with another assignment, which is not counted in `day`. */
	sharedSickTo: IsoDate | null;
}

export interface ArkiveraArkProps {
	assignment: Assignment;
	/** Null when it could not be read. */
	last: LastDay | null;
	today: IsoDate;
	/** Periods changed in the form but not saved; they are not saved with the end. */
	unsavedPeriods: boolean;
	enabled: boolean;
	onClose: () => void;
	/** Saves the end; an assignment that is not archived is archived in the same write. */
	onEnd: (endDate: IsoDate) => void;
}

const SUGGESTED_FROM = {
	time: 'Senaste dagen med tid på uppdraget.',
	today: 'Uppdraget har ingen tid, så dagens datum föreslås.',
	period: 'Dagen då sista perioden börjar.'
} as const;

export function ArkiveraArk({
	assignment,
	last,
	today,
	unsavedPeriods,
	enabled,
	onClose,
	onEnd
}: ArkiveraArkProps) {
	const suggested = last && suggestedEnd(assignment, last.day, today);
	const [end, setEnd] = useState<string>(suggested?.date ?? '');
	const error = endError(assignment, end);
	const sharedSickTo = last?.sharedSickTo ?? null;
	return (
		<BottomSheet
			title={assignment.archived ? 'Sätt slutdatum' : 'Arkivera uppdraget'}
			subtitle={
				assignment.archived
					? `${assignment.name} är arkiverat. Tiden och rapporterna finns kvar.`
					: `${assignment.name} går inte att välja för ny tid. Tiden och rapporterna finns kvar.`
			}
			isOpen
			onOpenChange={(open) => !open && onClose()}
			footer={
				<Button
					variant="primary"
					block
					isDisabled={!enabled || error !== null}
					onPress={() => onEnd(end)}
				>
					{assignment.archived ? 'Spara' : 'Arkivera'}
				</Button>
			}
		>
			<TextField
				label="Sista dag"
				type="date"
				value={end}
				onChange={setEnd}
				description={
					suggested
						? SUGGESTED_FROM[suggested.from]
						: 'Senaste dagen med tid gick inte att läsa. Välj datum.'
				}
				errorMessage={end !== '' ? (error ?? undefined) : undefined}
			/>
			{suggested && sharedSickTo !== null && sharedSickTo > suggested.date && (
				<p className="kh-text-item-subtitle">
					Sjukskrivningen till och med {fullDate(sharedSickTo)} delas med ett annat uppdrag. Gällde
					det här uppdraget också då, välj en senare dag. Annars räknas inte de sjukdagarna på
					uppdraget, och saldot kan bli fel.
				</p>
			)}
			<p className="kh-text-item-subtitle dampad">
				Från dagen efter räknas uppdraget inte in i normen, rapporten eller sjuktiden. Flexen för de
				veckorna räknas om, och ändringen skrivs i ändringsloggen.
			</p>
			{unsavedPeriods && (
				<p className="kh-text-item-subtitle">
					Ändringarna du inte sparat under Omfattning försvinner.
				</p>
			)}
		</BottomSheet>
	);
}
