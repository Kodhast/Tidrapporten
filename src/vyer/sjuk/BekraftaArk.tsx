// The question before a sick leave is saved (mockup "Semester i perioden", issues 187 and 196): which
// days with other absence make room for the sick time, which follow with a change, and the reason
// when a sent day changes. Worked time is never touched.
import { BottomSheet, Button, CheckRow, Notice, Row, TextField } from '@kodhast/web-ui-react';
import { useState } from 'react';
import { dayName, listed, minutesLabel } from '../../domain/dag.ts';
import { plural } from '../../domain/installningar.ts';
import { lengthAfter, type LeaveEffect } from '../../domain/sjukplats.ts';
import { lengthOf, type SickLeaveContext } from '../../domain/sjukskrivning.ts';
import type { AbsenceType, IsoDate, Minutes } from '../../domain/types.ts';
import { WarningIcon } from '../ikoner';

export interface BekraftaArkProps {
	/** Days that get sick time where there is other absence: the owner chooses for each. */
	conflicts: readonly LeaveEffect[];
	/** Days whose absence follows with the change (ADR 0027). */
	adjusted: readonly LeaveEffect[];
	context: SickLeaveContext;
	absenceTypes: readonly AbsenceType[];
	/** Whether the change moves time on a sent day, with these days chosen. */
	isLocked: (chosen: readonly IsoDate[]) => boolean;
	online: boolean;
	onSave: (chosen: IsoDate[], reason: string) => void;
	onClose: () => void;
}

const days = (n: number) => plural(n, 'dag', 'dagar');

export function BekraftaArk(props: BekraftaArkProps) {
	const { conflicts, adjusted, context } = props;
	const [chosen, setChosen] = useState<readonly IsoDate[]>(() => conflicts.map((c) => c.date));
	const [reason, setReason] = useState('');
	const locked = props.isLocked(chosen);
	/** The day's absence by type: its minutes before and after. */
	const parts = (c: LeaveEffect) => {
		const byName = new Map<string, { was: Minutes; is: Minutes }>();
		for (const e of c.entries) {
			if (e.subject.kind !== 'absence') continue;
			const id = e.subject.absenceTypeId;
			const name = props.absenceTypes.find((t) => t.id === id)?.name ?? 'Frånvaro';
			const sum = byName.get(name) ?? { was: 0, is: 0 };
			byName.set(name, {
				was: sum.was + Math.floor(lengthOf([e], context)),
				is: sum.is + lengthAfter(c, e, context)
			});
		}
		return [...byName].map(([name, length]) => ({ name, ...length }));
	};
	/** Whether some of the absence stays, so that the day is shortened and not replaced. */
	const stays = (c: LeaveEffect) => parts(c).some((p) => p.is > 0);
	const becomes = (c: LeaveEffect) =>
		stays(c)
			? listed([
					...parts(c).map((p) => `${p.name} ${p.is > 0 ? minutesLabel(p.is) : 'tas bort'}`),
					`sjuk ${minutesLabel(c.sick)}`
				])
			: `${parts(c)
					.map((p) => p.name)
					.join(' och ')} blir sjuk ${minutesLabel(c.sick)}`;
	const moves = (c: LeaveEffect) =>
		parts(c)
			.filter((p) => p.was !== p.is)
			.map(
				(p) =>
					`${p.name} ${minutesLabel(p.was)} ${p.is > 0 ? `blir ${minutesLabel(p.is)}` : 'tas bort'}`
			)
			.join(', ');
	const goes = (c: LeaveEffect) => parts(c).some((p) => p.is === 0);
	/** The word for a set of days: `shorten` when nothing goes, `replace` when nothing stays. */
	const byKind = (
		of: readonly LeaveEffect[],
		words: { shorten: string; replace: string; both: string }
	) => (!of.some(goes) ? words.shorten : of.some(stays) ? words.both : words.replace);

	const all = [...new Set([...conflicts, ...adjusted].flatMap((c) => parts(c).map((p) => p.name)))];
	const what = all.length === 1 ? all[0]! : 'Frånvaro';
	const picked = conflicts.filter((c) => chosen.includes(c.date));
	const keeps = what === 'Semester' ? 'semestern' : 'frånvaron';
	const title =
		conflicts.length > 0
			? `${what} i perioden`
			: adjusted.length > 0
				? `${what} räknas om`
				: 'Tiden är skickad';
	const subtitle =
		conflicts.length > 0
			? `${days(conflicts.length)} har redan ${what.toLowerCase()}. ${byKind(conflicts, {
					shorten: 'Välj vilka som ska kortas så att sjuktiden får plats.',
					replace: 'Välj vilka som blir sjukdagar.',
					both: 'Välj vilka som ger plats åt sjuktiden.'
				})}`
			: adjusted.length > 0
				? `Sjuktiden ändras ${days(adjusted.length)} med ${what.toLowerCase()}, som följer med.`
				: undefined;
	return (
		<BottomSheet
			isOpen
			onOpenChange={(open) => !open && props.onClose()}
			title={title}
			subtitle={subtitle}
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
						{picked.length > 0
							? `${byKind(picked, { shorten: 'Korta', replace: 'Byt ut', both: 'Ändra' })} ${days(picked.length)}`
							: 'Spara'}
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
								subtitle={becomes(c)}
								isSelected={chosen.includes(c.date)}
								onChange={(on) =>
									setChosen((d) => (on ? [...d, c.date] : d.filter((x) => x !== c.date)))
								}
							/>
						))}
					</div>
					<p className="kh-text-item-subtitle dampad">
						{`En dag du inte väljer behåller hela ${keeps} och får ingen sjuktid. Arbetad tid ändras aldrig.`}
					</p>
				</>
			)}
			{adjusted.length > 0 && (
				<section className="sektion">
					{conflicts.length > 0 && <span className="kh-text-caption dampad">RÄKNAS OM</span>}
					<div className="radlista">
						{adjusted.map((c) => (
							<Row key={c.date} title={dayName(c.date)} subtitle={moves(c)} />
						))}
					</div>
				</section>
			)}
			{locked && (
				<>
					<Notice
						tone="ton-las"
						icon={<WarningIcon />}
						title={
							conflicts.length + adjusted.length > 0
								? 'Tiden är skickad'
								: 'En dag ligger i en skickad rapport'
						}
						detail="Ändringen skrivs i ändringsloggen med skälet. Flexen ändras, rapporten inte."
					/>
					<TextField label="Skäl" value={reason} onChange={setReason} />
				</>
			)}
		</BottomSheet>
	);
}
