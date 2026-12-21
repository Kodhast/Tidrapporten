// An employer or a customer (ADR 0019, mockup "Inställningar – arbetsgivare och kunder"): the
// name, and for the employer the suggestion its report starts with in a new assignment. A new
// name is not copied to receivers that already exist.
import { Button, SegmentedChoice, SwitchRow, TextField, TopBar } from '@kodhast/web-ui-react';
import { useState } from 'react';
import { formatHours, nameError, newId, parseHours } from '../../domain/installningar.ts';
import type { Periods } from '../../domain/perioder.ts';
import { dateOf } from '../../domain/tid.ts';
import type { Customer, Employer, IsoDate, Receiver, SuggestionMode } from '../../domain/types.ts';
import { goBackTo } from '../rutter.ts';
import { ArchiveDelete, OfflineNotice, SaveFailed, useSave } from './delar';
import { InternaKoder, type InternaKoderProps } from './InternaKoder';
import { Perioder } from './Perioder';
import { RapportRader, type RapportRaderProps } from './RapportRader';
import { SUGGESTION_LABELS } from './UppdragVy';

type PartyProps<T> = {
	value: T | null;
	/** The order a new one gets. */
	nextOrder: number;
	online: boolean;
	/** Today by default; where a new period of the employment starts. */
	today?: IsoDate;
	onSave: (before: T | null, after: T) => Promise<void>;
	/** Deletes it; gives the reason when it may not (it has assignments). */
	onDelete: (id: string) => Promise<string | null>;
};

/** The employer's internal codes (ADR 0024) and how they are saved. */
export type InternalCodes = Pick<InternaKoderProps, 'codes' | 'onSave' | 'onDelete'>;

/** The party's report when the account has receivers on the top level (ADR 0024). */
export type EmployerReport = Pick<RapportRaderProps, 'receiver' | 'sources' | 'onSave'>;

/** The customer's report: it gets one only when the owner turns it on. */
export interface CustomerReport extends Pick<RapportRaderProps, 'sources' | 'onSave'> {
	/** The customer's receiver, archived when the report is turned off; null when it never had one. */
	receiver: Receiver | null;
	onToggle: (on: boolean) => Promise<void>;
}

export type PartVyProps =
	| ({ kind: 'employer'; internal?: InternalCodes; report?: EmployerReport } & PartyProps<Employer>)
	| ({ kind: 'customer'; report?: CustomerReport } & PartyProps<Customer>);

const TITLES = {
	employer: {
		new: 'Ny arbetsgivare',
		label: 'Arbetsgivare',
		noun: 'arbetsgivaren',
		a: 'arbetsgivare',
		The: 'Arbetsgivaren'
	},
	customer: { new: 'Ny kund', label: 'Kund', noun: 'kunden', a: 'kund', The: 'Kunden' }
} as const;

export function PartVy(props: PartVyProps) {
	const { kind, value, nextOrder, online, onDelete } = props;
	const [today] = useState(() => props.today ?? dateOf(Date.now()));
	const employer = props.kind === 'employer' ? props.value : null;
	// What the stored value gives the form. The employment (ADR 0021): its periods and opening
	// balance.
	const initial = {
		name: value?.name ?? '',
		mode: employer?.suggestionMode ?? 'fillNorm',
		periods: { terms: employer?.terms ?? [], endDate: employer?.endDate ?? null } as Periods,
		openingFlex: employer?.openingFlex ?? 0
	};
	const [name, setName] = useState(initial.name);
	const [mode, setMode] = useState<SuggestionMode>(initial.mode);
	const [periods, setPeriods] = useState<Periods>(initial.periods);
	const [opening, setOpening] = useState(formatHours(initial.openingFlex, true));
	const openingFlex = parseHours(opening === '' ? '0' : opening, true);
	// A newer stored value (the server after the cache, or another device) replaces each field
	// the owner has not touched, as in UppdragVy.
	const [shown, setShown] = useState(initial);
	if (JSON.stringify(initial) !== JSON.stringify(shown)) {
		if (name === shown.name) setName(initial.name);
		if (mode === shown.mode) setMode(initial.mode);
		if (JSON.stringify(periods) === JSON.stringify(shown.periods)) setPeriods(initial.periods);
		if (openingFlex === shown.openingFlex) setOpening(formatHours(initial.openingFlex, true));
		setShown(initial);
	}
	const save = useSave();

	const error = name !== (value?.name ?? '') ? nameError(name) : null;
	const base = {
		id: value?.id ?? newId(),
		name: name.trim(),
		archived: value?.archived ?? false,
		order: value?.order ?? nextOrder
	};
	const dirty =
		name.trim() !== initial.name ||
		(props.kind === 'employer' &&
			(mode !== initial.mode ||
				JSON.stringify(periods) !== JSON.stringify(initial.periods) ||
				openingFlex !== initial.openingFlex));
	const canSave =
		online && nameError(name) === null && openingFlex !== null && dirty && !save.pending;

	const submit = () =>
		void save.run(() =>
			props.kind === 'employer'
				? props.onSave(props.value, {
						...base,
						suggestionMode: mode,
						terms: [...periods.terms],
						endDate: periods.endDate,
						openingFlex: openingFlex ?? 0
					})
				: props.onSave(props.value, base)
		);
	// Archiving saves what is stored with the flag turned, not what the form has.
	// The same call twice: the narrowing ties the value's type to its onSave.
	const toggleArchived = () =>
		void save.run(() =>
			props.kind === 'employer'
				? props.onSave(props.value, { ...props.value!, archived: !props.value!.archived })
				: props.onSave(props.value, { ...props.value!, archived: !props.value!.archived })
		);

	return (
		<>
			<TopBar
				title={value?.name ?? TITLES[kind].new}
				onBack={() => goBackTo({ view: 'installningar' })}
				actions={
					<Button
						variant="primary"
						compact
						isDisabled={!canSave}
						isPending={save.pending}
						onPress={submit}
					>
						Spara
					</Button>
				}
			/>
			<div className="innehall">
				<OfflineNotice online={online} />
				<SaveFailed failed={save.failed} />
				<section className="sektion">
					<TextField
						label={TITLES[kind].label}
						value={name}
						onChange={setName}
						errorMessage={error ?? undefined}
					/>
					{props.kind === 'employer' && (
						<>
							<TextField
								label="Ingående flexsaldo"
								suffix="h"
								value={opening}
								onChange={setOpening}
								description="Flexen hos arbetsgivaren i början av veckan då första perioden börjar"
								errorMessage={openingFlex === null ? 'Till exempel 4, -2,5 eller 1:30' : undefined}
							/>
							{/* With receivers on the top level the suggestion is chosen with the report's rows. */}
							{!props.report && (
								<>
									<h2 className="kh-text-section-title">Veckorapporten till arbetsgivaren</h2>
									<SegmentedChoice
										aria-label="Förslag i veckorapporten"
										options={(['fillNorm', 'actualQuarter'] as const).map((v) => ({
											value: v,
											label: SUGGESTION_LABELS[v]
										}))}
										value={mode}
										onChange={(v) => setMode(v as SuggestionMode)}
									/>
								</>
							)}
						</>
					)}
					<p className="kh-text-item-subtitle dampad">
						{props.report
							? kind === 'employer'
								? 'Arbetsgivaren får all tid i anställningen, och flexen räknas mot dess rapport.'
								: 'En kund kan ha uppdrag via flera arbetsgivare.'
							: kind === 'employer'
								? 'Arbetsgivaren blir första mottagare i varje nytt uppdrag, och flexen räknas mot den.'
								: 'En kund kan ha uppdrag via flera arbetsgivare.'}{' '}
						Ett nytt namn ändrar inte mottagare som redan finns.
					</p>
				</section>
				{kind === 'employer' && (
					<Perioder
						periods={periods}
						onChange={setPeriods}
						today={today}
						optional
						logged={employer !== null}
						title="Anställningens omfattning"
						hint={
							periods.terms.length === 0
								? 'Utan omfattning räknas flexen bara per uppdrag. Lägg till en period för att få flexen mot anställningen.'
								: 'Normen för hela anställningen. Det uppdragen inte täcker räknas också: tid på interna tidkoder eller frånvaro fyller ut det.'
						}
					/>
				)}
				{props.kind === 'employer' && props.value && props.internal && (
					<InternaKoder
						{...props.internal}
						hasEmployment={props.value.terms.length > 0}
						online={online}
						receiver={props.report?.receiver}
					/>
				)}
				{props.kind === 'employer' && props.value && props.report && (
					<RapportRader {...props.report} online={online} />
				)}
				{props.kind === 'customer' && props.value && props.report && (
					<CustomerReportSection report={props.report} online={online} />
				)}
				{value && (
					<section className="sektion">
						<ArchiveDelete
							noun={TITLES[kind].noun}
							archived={value.archived}
							hint={
								value.archived
									? `Arkiverad: ${TITLES[kind].noun} går inte att välja i ett nytt uppdrag.`
									: `En arkiverad ${TITLES[kind].a} går inte att välja i ett nytt uppdrag. Uppdragen som har den ändras inte.`
							}
							confirmText={`${TITLES[kind].The} raderas. Mottagare som gjorts av den behåller sitt namn. Det går inte att ångra. Har den uppdrag kan den bara arkiveras.`}
							enabled={online && !save.pending}
							onArchive={toggleArchived}
							onDelete={() => onDelete(value.id)}
						/>
					</section>
				)}
			</div>
		</>
	);
}

/** Whether the customer gets a report of its own, and then its rows (ADR 0024). */
function CustomerReportSection({ report, online }: { report: CustomerReport; online: boolean }) {
	const save = useSave();
	const { receiver } = report;
	const on = receiver !== null && !receiver.archived;
	return (
		<>
			<section className="sektion">
				<h2 className="kh-text-section-title">Kundens tidrapport</h2>
				<SaveFailed failed={save.failed} />
				<div className="kh-card radlista">
					<SwitchRow
						title="Kunden får en egen rapport"
						subtitle="Tiden i kundens uppdrag rapporteras också till kunden, med kundens rader"
						isSelected={on}
						isDisabled={!online || save.pending}
						onChange={(next) => void save.run(() => report.onToggle(next))}
					/>
				</div>
			</section>
			{on && (
				<RapportRader
					receiver={receiver}
					sources={report.sources}
					online={online}
					onSave={report.onSave}
				/>
			)}
		</>
	);
}
