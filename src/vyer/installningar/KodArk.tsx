// The sheet where a time code is added or changed: its name, whether it is billable, and for a
// saved code archiving and deleting. Shared by an assignment's codes and an employer's internal
// codes (ADR 0024).
import { BottomSheet, Button, SwitchRow, TextField } from '@kodhast/web-ui-react';
import { nameError, newId, nextNumber } from '../../domain/installningar.ts';
import type { Id, TimeCode } from '../../domain/types.ts';
import { ArchiveDelete } from './delar';

/** What the sheet holds: a new code (id null) or one in the list being changed. */
export interface CodeSheet {
	id: Id | null;
	name: string;
	billable: boolean;
}

/** The code the sheet gives: the listed one changed, or a new one last in `codes`. */
export const codeFromSheet = (
	sheet: CodeSheet,
	codes: readonly TimeCode[],
	assignmentId: Id
): TimeCode => {
	const values = { name: sheet.name.trim(), billable: sheet.billable };
	const listed = codes.find((c) => c.id === sheet.id);
	return listed
		? { ...listed, ...values }
		: {
				id: newId(),
				assignmentId,
				...values,
				archived: false,
				order: nextNumber(codes.map((c) => c.order))
			};
};

export interface KodArkProps {
	sheet: CodeSheet | null;
	onChange: (sheet: CodeSheet | null) => void;
	/** The code as the list has it; undefined for a new one. */
	listed: TimeCode | undefined;
	/** The code as it is stored: only a saved code can be archived or deleted. */
	saved: TimeCode | undefined;
	/** Shown under a code that is changed: when the change is saved. */
	changeHint?: string;
	/** The footer's button is waiting for a save. */
	pending?: boolean;
	/** Whether archiving and deleting can be used: online and nothing else saving. */
	enabled: boolean;
	onApply: () => void;
	onArchive: (id: Id) => void;
	/** Deletes the code; gives the reason when it may not. */
	onDelete: (id: Id) => Promise<string | null>;
}

export function KodArk({
	sheet,
	onChange,
	listed,
	saved,
	changeHint,
	pending = false,
	enabled,
	onApply,
	onArchive,
	onDelete
}: KodArkProps) {
	const dirty =
		sheet !== null &&
		(!listed || listed.name !== sheet.name.trim() || listed.billable !== sheet.billable);
	return (
		<BottomSheet
			title={sheet?.id ? 'Ändra tidkod' : 'Ny tidkod'}
			isOpen={sheet !== null}
			onOpenChange={(open) => !open && onChange(null)}
			footer={
				<Button
					variant="primary"
					block
					isDisabled={!sheet || nameError(sheet.name) !== null || !dirty}
					isPending={pending}
					onPress={onApply}
				>
					{sheet?.id ? 'Klar' : 'Lägg till'}
				</Button>
			}
		>
			{sheet && (
				<>
					<TextField
						label="Namn"
						value={sheet.name}
						onChange={(name) => onChange({ ...sheet, name })}
					/>
					<SwitchRow
						title="Debiterbar"
						isSelected={sheet.billable}
						onChange={(billable) => onChange({ ...sheet, billable })}
					/>
					{sheet.id && changeHint && <p className="kh-text-item-subtitle dampad">{changeHint}</p>}
					{saved && listed && (
						<ArchiveDelete
							noun="tidkoden"
							archived={listed.archived}
							hint={
								listed.archived
									? 'Arkiverad: koden går inte att välja för ny tid.'
									: 'En arkiverad kod går inte att välja för ny tid. Tiden som har den finns kvar.'
							}
							confirmText="Tidkoden raderas och tas bort ur mottagarnas koppling. Det går inte att ångra. En kod med tid kan bara arkiveras."
							enabled={enabled}
							onArchive={() => onArchive(saved.id)}
							onDelete={() => onDelete(saved.id)}
						/>
					)}
				</>
			)}
		</BottomSheet>
	);
}

/** A code's row in a settings list: its name, and whether it is archived and billable. */
export const codeSubtitle = (code: TimeCode): string =>
	[...(code.archived ? ['Arkiverad'] : []), code.billable ? 'Debiterbar' : 'Inte debiterbar'].join(
		' · '
	);
