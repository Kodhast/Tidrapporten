// An assignment (mockup "Uppdrag"): name, the periods of scope (ADR 0021), opening balance, the internal
// codes with billable, the employer and customer (ADR 0019), and the receivers in the chain.
import {
	Button,
	buttonClass,
	Notice,
	Pill,
	Row,
	SwitchRow,
	TextField,
	TopBar
} from '@kodhast/web-ui-react';
import { useState } from 'react';
import {
	assignmentAfter,
	assignmentForm,
	fullDate,
	newId,
	plural,
	readAssignmentForm,
	receiversForNewAssignment,
	unmappedCodes,
	type AssignmentForm
} from '../../domain/installningar.ts';
import { receiversOfAssignment, withCodePlaced } from '../../domain/mottagare.ts';
import { DEFAULT_WORKDAY_MINUTES } from '../../domain/norm.ts';
import { termsIn, type Periods } from '../../domain/perioder.ts';
import { leaveHoldsEmployer } from '../../domain/sjukskrivning.ts';
import { slotProblems } from '../../domain/standarddag.ts';
import type {
	Assignment,
	Id,
	Customer,
	Employer,
	IsoDate,
	LegacyReceiver,
	Receiver,
	SickLeave,
	StandardDaySlot,
	TimeCode
} from '../../domain/types.ts';
import type { CodeChange } from '../../data/installningar.ts';
import type { ReceiverChange } from '../../data/periodrapporter.ts';
import { InfoIcon, WarningIcon } from '../ikoner';
import { goBackTo, href } from '../rutter.ts';
import { ArkiveraArk, type LastDay } from './ArkiveraArk';
import { ArchiveDelete, ChoiceRow, OfflineNotice, SaveFailed, useSave } from './delar';
import {
	codeFromSheet,
	codeSubtitle,
	KodArk,
	placementLines,
	rowsOfCode,
	type CodeSheet
} from './KodArk';
import { Perioder } from './Perioder';
import { Standarddag } from './Standarddag';

export const SUGGESTION_LABELS = {
	fillNorm: 'Fyll mot normen',
	actualQuarter: 'Faktisk tid'
} as const;

export interface UppdragVyProps {
	assignment: Assignment | null;
	codes: readonly TimeCode[];
	receivers: readonly LegacyReceiver[];
	employers: readonly Employer[];
	customers: readonly Customer[];
	/** A sick leave holds the assignment's employer (ADR 0025). */
	sickLeaves: readonly SickLeave[];
	/** The order a new assignment gets. */
	nextOrder: number;
	today: IsoDate;
	online: boolean;
	/**
	 * The receivers on the top level when the account has them (ADR 0024): the codes then show
	 * and choose their rows at the receivers, and the chain of receivers is not shown.
	 */
	scoped?: readonly Receiver[];
	/**
	 * `receivers`: a new assignment's first receivers, from its employer and customer. `scoped`:
	 * the receivers on the top level whose rows for the codes changed.
	 */
	onSave: (
		before: Assignment | null,
		after: Assignment,
		codes: CodeChange[],
		receivers: LegacyReceiver[],
		scoped: ReceiverChange[]
	) => Promise<void>;
	/** The last day with time on the assignment, suggested as its end. */
	onLastDay: (assignment: Assignment) => Promise<LastDay>;
	/** Deletes the assignment and all of it; gives the reason when it may not be deleted. */
	onDelete: (id: Id) => Promise<string | null>;
	/** Deletes a saved code that nothing uses (issue 80); gives the reason when it may not. */
	onDeleteCode: (id: Id) => Promise<string | null>;
}

/** The first and last day the periods give the assignment. */
const assignmentSpan = ({ terms, endDate }: Periods) => ({ startDate: terms[0]!.from, endDate });

const sameForm = (a: AssignmentForm, b: AssignmentForm) =>
	(Object.keys(a) as (keyof AssignmentForm)[]).every((k) => a[k] === b[k]);

export function UppdragVy({
	assignment,
	codes,
	receivers,
	employers,
	customers,
	sickLeaves,
	scoped,
	nextOrder,
	today,
	online,
	onSave,
	onLastDay,
	onDelete,
	onDeleteCode
}: UppdragVyProps) {
	// Archived ones are not offered, except the one already chosen.
	const offered = <T extends { id: string; archived: boolean; order: number }>(
		items: readonly T[],
		chosen: string | null | undefined
	) => items.filter((i) => !i.archived || i.id === chosen).sort((a, b) => a.order - b.order);
	const employerOptions = offered(employers, assignment?.employerId);
	const customerOptions = offered(customers, assignment?.customerId);
	// A new assignment starts with the employer when there is only one to choose.
	const initialForm = assignmentForm(
		assignment,
		today,
		employerOptions.length === 1 ? employerOptions[0]!.id : ''
	);
	const [form, setForm] = useState(initialForm);
	const sortedCodes = [...codes].sort((a, b) => a.order - b.order);
	const [codeList, setCodeList] = useState<TimeCode[]>(sortedCodes);
	const initialSlots = assignment?.standardDay ?? [];
	const [slots, setSlots] = useState<StandardDaySlot[]>(initialSlots);
	// The periods of scope (ADR 0021). A new assignment starts today with the employer's workday.
	const chosenEmployer = employers.find((e) => e.id === initialForm.employerId);
	const initialPeriods: Periods = assignment
		? { terms: assignment.terms, endDate: assignment.endDate }
		: {
				terms: [
					{
						from: today,
						scopePercent: 100,
						workdayMinutes:
							(chosenEmployer && termsIn(chosenEmployer, today)?.workdayMinutes) ??
							DEFAULT_WORKDAY_MINUTES
					}
				],
				endDate: null
			};
	const [periods, setPeriods] = useState<Periods>(initialPeriods);
	// What the form and the list started from. The first values can come from the local cache and
	// the server's a moment later: what the user has not touched follows the newer values.
	const [shown, setShown] = useState({
		form: initialForm,
		codes: sortedCodes,
		slots: initialSlots,
		periods: initialPeriods
	});
	const formMoved = !sameForm(initialForm, shown.form);
	const codesMoved = JSON.stringify(sortedCodes) !== JSON.stringify(shown.codes);
	const slotsMoved = JSON.stringify(initialSlots) !== JSON.stringify(shown.slots);
	const periodsMoved = JSON.stringify(initialPeriods) !== JSON.stringify(shown.periods);
	if (formMoved || codesMoved || slotsMoved || periodsMoved) {
		if (formMoved && sameForm(form, shown.form)) setForm(initialForm);
		if (codesMoved && JSON.stringify(codeList) === JSON.stringify(shown.codes))
			setCodeList(sortedCodes);
		if (slotsMoved && JSON.stringify(slots) === JSON.stringify(shown.slots)) setSlots(initialSlots);
		if (periodsMoved && JSON.stringify(periods) === JSON.stringify(shown.periods))
			setPeriods(initialPeriods);
		setShown({
			form: initialForm,
			codes: sortedCodes,
			slots: initialSlots,
			periods: initialPeriods
		});
	}
	// The code sheet: a new code (id null) or one in the list being changed.
	const [codeSheet, setCodeSheet] = useState<CodeSheet | null>(null);
	const [customerReceives, setCustomerReceives] = useState(true);
	// The rows chosen in the code sheet, by code and receiver; saved with the assignment.
	const [rowChoice, setRowChoice] = useState<Record<Id, Readonly<Record<Id, Id | ''>>>>({});
	const reportedTo = scoped
		? receiversOfAssignment(scoped, {
				id: assignment?.id ?? '',
				employerId: form.employerId || null,
				customerId: form.customerId || null
			})
		: [];
	const rowsOf = (codeId: Id) => ({ ...rowsOfCode(codeId, reportedTo), ...rowChoice[codeId] });
	const rowsChanged = codeList.some((c) =>
		reportedTo.some((r) => rowsOf(c.id)[r.id] !== rowsOfCode(c.id, [r])[r.id])
	);
	const save = useSave();

	// A new assignment needs an employer; one from before ADR 0019 may stay without.
	const read = readAssignmentForm(form, !assignment || assignment.employerId !== null);
	const changedCodes: CodeChange[] = codeList.flatMap((after) => {
		const before = codes.find((c) => c.id === after.id) ?? null;
		return before &&
			before.name === after.name &&
			before.billable === after.billable &&
			before.archived === after.archived
			? []
			: [{ before, after }];
	});
	const slotsChanged = JSON.stringify(slots) !== JSON.stringify(initialSlots);
	const periodsChanged = JSON.stringify(periods) !== JSON.stringify(initialPeriods);
	const dirty =
		!sameForm(form, initialForm) ||
		changedCodes.length > 0 ||
		slotsChanged ||
		periodsChanged ||
		rowsChanged;
	// A pause left outside its pass when the pass changed is put right before saving (issue 104).
	const slotsValid = slotProblems(slots).every((p) => p === null);
	const employerHeld =
		assignment !== null &&
		// The days as saved, and as they become when the periods change too.
		[assignment, { ...assignment, ...assignmentSpan(periods) }].some((a) =>
			leaveHoldsEmployer(a, form.employerId || null, sickLeaves)
		);
	const canSave =
		online && !employerHeld && read.values !== null && dirty && slotsValid && !save.pending;
	const set = (field: keyof AssignmentForm) => (value: string) =>
		setForm((f) => ({ ...f, [field]: value }));
	// Errors show once a field differs from where it started, so a new form is not all red.
	const error = (field: keyof AssignmentForm) =>
		form[field] !== initialForm[field] ? read.errors?.[field] : undefined;

	const submit = () => {
		if (!read.values) return;
		const id = assignment?.id ?? newId();
		const after = {
			...assignmentAfter(assignment, { ...read.values, periods }, today, id, nextOrder),
			standardDay: slots
		};
		const withParent = changedCodes.map((c) => ({
			...c,
			after: { ...c.after, assignmentId: after.id }
		}));
		const employer = employers.find((e) => e.id === after.employerId);
		const customer = customers.find((c) => c.id === after.customerId);
		const scopedChanges = reportedTo.flatMap((receiver): ReceiverChange[] => {
			const placed = codeList.reduce(
				(r, code) =>
					withCodePlaced(
						r,
						code,
						after,
						rowChoice[code.id]?.[receiver.id],
						!code.archived && !codes.some((c) => c.id === code.id),
						newId()
					),
				receiver
			);
			return JSON.stringify(placed) === JSON.stringify(receiver)
				? []
				: [{ before: receiver, after: placed }];
		});
		const firstReceivers =
			!scoped && !assignment && employer
				? receiversForNewAssignment(
						after.id,
						withParent.map((c) => c.after),
						employer,
						customerReceives ? (customer ?? null) : null
					)
				: [];
		void save
			.run(() => onSave(assignment, after, withParent, firstReceivers, scopedChanges))
			.then((saved) => saved && setRowChoice({}));
	};

	const applyCode = () => {
		if (!codeSheet) return;
		const code = codeFromSheet(codeSheet, codeList, assignment?.id ?? '');
		setCodeList((list) =>
			codeSheet.id === null ? [...list, code] : list.map((c) => (c.id === code.id ? code : c))
		);
		if (codeSheet.rows) setRowChoice((choice) => ({ ...choice, [code.id]: codeSheet.rows! }));
		setCodeSheet(null);
	};
	const sheetCode = codeList.find((c) => c.id === codeSheet?.id);
	// Only a saved code can be archived or deleted; a new one is just not added.
	const savedCode = codes.find((c) => c.id === codeSheet?.id);
	const archiveCode = (id: Id) => {
		setCodeList((list) => list.map((c) => (c.id === id ? { ...c, archived: !c.archived } : c)));
		setCodeSheet(null);
	};
	const deleteCode = async (id: Id) => {
		const refused = await onDeleteCode(id);
		if (refused === null) {
			setCodeList((list) => list.filter((c) => c.id !== id));
			setSlots((list) => list.filter((s) => s.codeId !== id));
			setCodeSheet(null);
		}
		return refused;
	};
	// Archiving gives the assignment an end when it has none (issue 217). The internal assignment
	// follows its employer.
	const needsEnd = assignment !== null && !assignment.internal && assignment.endDate === null;
	const [endSheet, setEndSheet] = useState<{ last: LastDay | null } | null>(null);
	const [readingLastDay, setReadingLastDay] = useState(false);
	const openEndSheet = async (ending: Assignment) => {
		setReadingLastDay(true);
		// Without the last day the owner chooses one; nothing is suggested in its place.
		const last = await onLastDay(ending).catch(() => null);
		setReadingLastDay(false);
		setEndSheet({ last });
	};
	const saveEnd = (before: Assignment, endDate: IsoDate) => {
		setEndSheet(null);
		void save
			.run(() => onSave(before, { ...before, archived: true, endDate }, [], [], []))
			// Periods changed but not saved would take the end away again at the next save.
			.then((saved) => saved && setPeriods({ terms: before.terms, endDate }));
	};
	const ended =
		assignment !== null &&
		!assignment.archived &&
		assignment.endDate !== null &&
		assignment.endDate < today;
	// Archived ones too, so that they can be restored; the first still counts for flex.
	const sortedReceivers = [...receivers].sort((a, b) => a.position - b.position);

	return (
		<>
			<TopBar
				title={assignment?.name ?? 'Nytt uppdrag'}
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
				{needsEnd && assignment.archived && (
					<Notice
						tone="ton-varning"
						icon={<WarningIcon />}
						title="Slutdatum saknas"
						detail="Det arkiverade uppdraget räknas fortfarande in i normen, rapporten och sjuktiden."
						action={
							<Button
								variant="text"
								isDisabled={!online || save.pending}
								isPending={readingLastDay}
								onPress={() => void openEndSheet(assignment)}
							>
								Sätt slutdatum
							</Button>
						}
					/>
				)}
				{ended && (
					<Notice
						tone="ton-las"
						icon={<InfoIcon />}
						title={`Uppdraget slutade ${fullDate(assignment.endDate!)}`}
						detail="Det går inte att välja för tid efter den dagen. Ändra slutet under Omfattning."
					/>
				)}
				<section className="sektion">
					<TextField
						label="Namn"
						value={form.name}
						onChange={set('name')}
						errorMessage={error('name')}
					/>
					{employerOptions.length > 0 ? (
						<ChoiceRow
							label="Arbetsgivare"
							placeholder="Välj arbetsgivare"
							options={employerOptions}
							value={form.employerId}
							onChange={set('employerId')}
							error={
								employerHeld
									? 'Uppdraget har en sjukskrivning. Skapa ett nytt uppdrag för den nya arbetsgivaren.'
									: error('employerId')
							}
						/>
					) : (
						<p className="kh-text-item-subtitle">
							Ett uppdrag hör till en arbetsgivare.{' '}
							<a href={href({ view: 'arbetsgivare', id: null })}>Lägg till arbetsgivaren först</a>.
						</p>
					)}
					<ChoiceRow
						label="Kund"
						options={customerOptions}
						value={form.customerId}
						onChange={set('customerId')}
						noneLabel="Ingen kund"
					/>
					<TextField
						label="Ingående flexsaldo"
						suffix="h"
						value={form.openingFlex}
						onChange={set('openingFlex')}
						description="Flex du hade innan du började med appen"
						errorMessage={error('openingFlex')}
					/>
					{assignment && read.values && dirty && (
						<p className="kh-text-item-subtitle dampad">
							Ändringar som påverkar flexen skrivs i ändringsloggen.
						</p>
					)}
				</section>

				<Perioder
					periods={periods}
					onChange={setPeriods}
					today={today}
					logged={assignment !== null}
					title="Omfattning"
					hint="Uppdraget gäller från första periodens start till sista periodens slut. Perioderna ligger kant i kant; ett uppehåll är en period med 0 %."
				/>

				<section className="sektion">
					<h2 className="kh-text-section-title">Tidkoder</h2>
					{codeList.length > 0 && (
						<div className="kh-card radlista">
							{codeList.map((c) => {
								const isNew = !codes.some((saved) => saved.id === c.id);
								const lines = placementLines(rowsOf(c.id), reportedTo, isNew);
								// A saved code without a row at the employer is left out of its report.
								const employer = reportedTo.find((r) => r.scope.kind === 'employer');
								const noRow =
									!c.archived && !isNew && employer !== undefined && !rowsOf(c.id)[employer.id];
								return (
									<Row
										key={c.id}
										title={c.name}
										subtitle={
											<>
												{codeSubtitle(c)}
												{lines.map((line) => (
													<span key={line}>
														<br />
														{line}
													</span>
												))}
											</>
										}
										inactive={c.archived}
										trailing={noRow ? <Pill tone="ton-varning">Välj rad</Pill> : undefined}
										navigates={!noRow}
										onPress={() =>
											setCodeSheet({
												id: c.id,
												name: c.name,
												billable: c.billable,
												rows: rowsOf(c.id)
											})
										}
									/>
								);
							})}
						</div>
					)}
					<div>
						<Button
							variant="text"
							onPress={() => setCodeSheet({ id: null, name: '', billable: true, rows: {} })}
						>
							Lägg till tidkod
						</Button>
					</div>
				</section>

				<Standarddag slots={slots} codes={codeList} onChange={setSlots} />

				{scoped ? (
					<section className="sektion">
						<h2 className="kh-text-section-title">Vem får rapporten</h2>
						{reportedTo.length > 0 && (
							<div className="kh-card radlista">
								{reportedTo.map((r) =>
									r.scope.kind === 'employer' ? (
										<Row
											key={r.id}
											title={r.name}
											subtitle="Arbetsgivaren får alltid all tid"
											trailing={<span className="kh-text-item-subtitle dampad">Alltid</span>}
										/>
									) : (
										<Row
											key={r.id}
											href={href({ view: 'kund', id: r.scope.id })}
											title={r.name}
											subtitle="Egen rapport med kundens rader"
											navigates
										/>
									)
								)}
							</div>
						)}
						<p className="kh-text-item-subtitle dampad">
							Om kunden får en egen rapport väljs under kunden, och gäller kundens alla uppdrag.
						</p>
					</section>
				) : (
					<section className="sektion">
						<h2 className="kh-text-section-title">Mottagare i ordning</h2>
						{!assignment ? (
							<>
								{form.customerId !== '' && (
									<div className="kh-card radlista">
										<SwitchRow
											title="Kunden får också veckorapporten"
											subtitle="Blir mottagare 2, efter arbetsgivaren"
											isSelected={customerReceives}
											onChange={setCustomerReceives}
										/>
									</div>
								)}
								<p className="kh-text-item-subtitle dampad">
									Arbetsgivaren blir mottagare 1, och flexen räknas mot den. Fler mottagare lägger
									du till när uppdraget är sparat.
								</p>
							</>
						) : (
							<>
								{sortedReceivers.length > 0 && (
									<div className="kh-card radlista">
										{sortedReceivers.map((r, i) => {
											const missing = unmappedCodes(codes, r).length;
											const parts: string[] = [SUGGESTION_LABELS[r.suggestionMode]];
											if (r.archived) parts.unshift('Arkiverad');
											if (i === 0) parts.push('flexen räknas härifrån');
											if (missing > 0) parts.push(plural(missing, 'omappad', 'omappade'));
											else parts.push(plural(r.codes.length, 'kod', 'koder'));
											return (
												<Row
													key={r.id}
													href={href({
														view: 'mottagare',
														assignmentId: assignment.id,
														id: r.id
													})}
													title={`${i + 1} · ${r.name}`}
													subtitle={parts.join(' · ')}
													inactive={r.archived}
													navigates
												/>
											);
										})}
									</div>
								)}
								<div>
									<a
										className={buttonClass({ variant: 'text' })}
										href={href({ view: 'mottagare', assignmentId: assignment.id, id: null })}
									>
										Lägg till mottagare
									</a>
								</div>
							</>
						)}
					</section>
				)}

				{assignment && (
					<section className="sektion">
						<ArchiveDelete
							noun="uppdraget"
							archived={assignment.archived}
							hint={
								assignment.archived
									? 'Arkiverat: uppdraget går inte att välja för ny tid.'
									: needsEnd
										? 'Ett arkiverat uppdrag får ett slutdatum och går inte att välja för ny tid. Tiden och rapporterna finns kvar.'
										: 'Ett arkiverat uppdrag går inte att välja för ny tid. Tiden och rapporterna finns kvar.'
							}
							confirmText="Uppdraget raderas med sina tidkoder, mottagare, tider och rapportutkast. Det går inte att ångra. Ett uppdrag med skickade veckor kan bara arkiveras."
							enabled={online && !save.pending}
							archiving={readingLastDay}
							onArchive={() =>
								needsEnd && !assignment.archived
									? void openEndSheet(assignment)
									: void save.run(() =>
											onSave(
												assignment,
												{ ...assignment, archived: !assignment.archived },
												[],
												[],
												[]
											)
										)
							}
							onDelete={() => onDelete(assignment.id)}
						/>
					</section>
				)}
			</div>

			{assignment && endSheet && (
				<ArkiveraArk
					assignment={assignment}
					last={endSheet.last}
					today={today}
					unsavedPeriods={periodsChanged}
					enabled={online && !save.pending}
					onClose={() => setEndSheet(null)}
					onEnd={(endDate) => saveEnd(assignment, endDate)}
				/>
			)}

			<KodArk
				sheet={codeSheet}
				onChange={setCodeSheet}
				listed={sheetCode}
				saved={savedCode}
				receivers={reportedTo}
				listedRows={sheetCode ? rowsOf(sheetCode.id) : {}}
				changeHint={
					scoped ? 'Sparas med uppdraget.' : 'Sparas med uppdraget. Mottagarnas koder ändras inte.'
				}
				enabled={online && !save.pending}
				onApply={applyCode}
				onArchive={archiveCode}
				onDelete={deleteCode}
			/>
		</>
	);
}
