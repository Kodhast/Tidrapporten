// The sheet where an interval is changed, added or deleted (mockup "Ändra intervall"): start and
// end, the assignment as segments, the time code or absence type as chips, and "Hela dagen" for
// absence, or "Resten av dagen" with a length for sickness (issue 187) and beside a sick leave's time
// (issue 196). In a sent week the change needs a reason and is logged (issue 29, ADR 0012). A new
// whole-day absence can be added on several workdays at once (issue 118).
import {
	BottomSheet,
	Button,
	Chevron,
	FilterChips,
	Notice,
	Row,
	SegmentedChoice,
	Stepper,
	SwitchRow,
	TextField,
	TimeField
} from '@kodhast/web-ui-react';
import { useState } from 'react';
import {
	ABSENCE_DAYS_MAX,
	absenceAssignments,
	absenceDays,
	ACTUAL_TIME_STEP,
	datesLabel,
	dayName,
	endWheelStart,
	isOnDay,
	listed,
	minutesLabel,
	overlapFix,
	overlapping,
	parseSpan,
	spanLabel
} from '../../domain/dag.ts';
import type { DaysAhead } from '../../data/dag.ts';
import type { Span } from '../../domain/intervall.ts';
import { besidePauses } from '../../domain/pausefterhand.ts';
import { entryChange, type LockSource } from '../../domain/lasning.ts';
import { clockOf, clockToMinutes, dateOf, minutesToClock } from '../../domain/tid.ts';
import { PAUSE_NAMES, type CodeGroup, type PauseKind } from '../../domain/timer.ts';
import { absenceInMinutes, restOfDay, SICK_TYPE_ID, employedTogether } from '../../domain/sjuk.ts';
import { normMinutes } from '../../domain/norm.ts';
import { isDerived, partSickOn, storedOnly } from '../../domain/sjukskrivning.ts';
import type { AbsenceType, Assignment, Entry, Id, IsoDate } from '../../domain/types.ts';
import { ErrandIcon, LunchIcon, WarningIcon } from '../ikoner';
import { SkickadTid } from './SkickadTid';

export interface IntervallArkProps {
	isOpen: boolean;
	onOpenChange: (open: boolean) => void;
	date: IsoDate;
	/** The entry that is changed; null for a new one. */
	entry: Entry | null;
	/** A new entry's id, made by the caller. */
	newId: Id;
	/** A new entry's time, e.g. a gap that is filled. */
	span: Span | null;
	/** `span` is a gap the owner pressed, not only a suggestion. */
	fillsGap?: boolean;
	/** A new entry's assignment and code. */
	choice: { assignmentId: Id; codeId: Id } | null;
	groups: readonly CodeGroup[];
	absenceTypes: readonly AbsenceType[];
	/** The day's entries, for the overlap warning. */
	entries: readonly Entry[];
	reports: LockSource;
	online: boolean;
	/** The id the second part of a split interval gets (issue 117). */
	splitId?: Id;
	/** The pauses of their own around the day: an interval with a code is saved beside them (issue 210). */
	breaks?: readonly Span[];
	/** An id for each part after the first of an interval saved beside pauses. */
	newPartId?: () => Id;
	/** A saved entry's day has part of its time from a sick leave (issue 196). */
	besideSick?: boolean;
	/** The running timer's entry among `entries`, which an overlap cannot change. */
	runningId?: Id | null;
	/** The change, and the changes of the other interval an overlap's button made (issue 117). */
	onSave: (
		before: Entry | null,
		after: Entry | null,
		reason: string,
		others: [Entry | null, Entry][]
	) => void;
	/**
	 * For a new entry: the days ahead, to add whole-day absence on several workdays (issue 118).
	 * Without it, or while it loads, the sheet adds one day.
	 */
	ahead?: (Omit<DaysAhead, 'reports'> & { reports: LockSource }) | null;
	/**
	 * Adds whole-day absence as several entries, one per day and assignment, with the reason when
	 * a week or a period is sent. The entries carry the new entry's id; the caller gives each its
	 * own.
	 */
	onSaveDays?: (entries: Entry[], reason: string) => void;
	/**
	 * Every assignment, for an account whose absence is on the employment (ADR 0024): a new
	 * whole-day absence then goes on each of the employer's assignments with a norm that day.
	 */
	employment?: readonly Assignment[];
	/** Goes to a new sick leave with a grade from the day (ADR 0025), offered for new sickness. */
	onSickLeave?: () => void;
	/**
	 * Puts a lunch or an errand into the saved interval (issue 168); the sheet closes and the
	 * pause's sheet opens. Without it, no pause is offered.
	 */
	onPause?: (kind: PauseKind) => void;
}

/** The longest note the rules take (ADR 0012). */
const NOTE_MAX = 500;

const sameSpan = (a: Span, b: Span) => a.start === b.start && a.end === b.end;

const subjectKey = (entry: Entry) =>
	entry.subject.kind === 'code'
		? `code:${entry.subject.codeId}`
		: `absence:${entry.subject.absenceTypeId}`;

interface Form {
	assignmentId: Id;
	subject: string;
	allDay: boolean;
	/**
	 * Absence in minutes, without clock times (ADR 0025); null until it is chosen, when it follows
	 * whether a sick leave has part of the day (issue 196).
	 */
	rest: boolean | null;
	/** Its length as "HH:MM"; null while it follows what is left of the day's norm. */
	length: string | null;
	start: string;
	end: string;
	note: string;
	reason: string;
	/** Workdays of whole-day absence; 1 is the day itself, as before. */
	days: number;
}

const initialForm = ({ entry, span, fillsGap, choice, groups }: IntervallArkProps): Form => {
	if (entry) {
		const time = entry.time.kind === 'interval' ? entry.time : null;
		return {
			assignmentId: entry.assignmentId,
			subject: subjectKey(entry),
			allDay: entry.time.kind === 'allDay',
			rest: entry.time.kind === 'duration',
			length: entry.time.kind === 'duration' ? minutesToClock(entry.time.minutes) : null,
			start: time ? clockOf(time.start) : '',
			end: time ? clockOf(time.end) : '',
			note: entry.note,
			reason: '',
			days: 1
		};
	}
	const group = groups[0];
	return {
		assignmentId: choice?.assignmentId ?? group?.assignment.id ?? '',
		subject: `code:${choice?.codeId ?? group?.codes[0]?.id ?? ''}`,
		allDay: false,
		// A gap that is filled keeps its clock times.
		rest: fillsGap ? false : null,
		length: null,
		start: span ? clockOf(span.start) : '',
		end: span ? clockOf(span.end) : '',
		note: '',
		reason: '',
		days: 1
	};
};

export function IntervallArk(props: IntervallArkProps) {
	const { isOpen, onOpenChange, date, entry, newId, groups, absenceTypes, entries } = props;
	const [form, setForm] = useState(() => initialForm(props));
	const set = <K extends keyof Form>(key: K, value: Form[K]) =>
		setForm((f) => ({ ...f, [key]: value }));

	// Clock times that were set are not hidden by the rest of the day once the days ahead are read.
	const setClock = (time: Partial<Pick<Form, 'start' | 'end'>>) =>
		setForm((f) => ({
			...f,
			...time,
			rest: f.rest ?? false
		}));

	const group = groups.find((g) => g.assignment.id === form.assignmentId);
	const absence = form.subject.startsWith('absence:');
	const allDay = absence && form.allDay;
	const subjectId = form.subject.slice(form.subject.indexOf(':') + 1);
	const typeName = absenceTypes.find((t) => t.id === subjectId)?.name ?? 'Frånvaro';
	const sickness = subjectId === SICK_TYPE_ID;
	const own = group ? employedTogether(group.assignment, props.employment) : [];
	// Other absence is put beside the sick leave's time on the day, which sickness of its own replaces.
	const beside = absence && !sickness && !entry && group && props.ahead ? props.ahead : null;
	/** The day's time with the sick leave's part of it, and the timer's on the day itself. */
	const timeOnDay = (d: IsoDate): readonly Entry[] =>
		beside ? (d === date ? [...entries, ...beside.entries.filter(isDerived)] : beside.entries) : [];
	const partSick = (d: IsoDate) => partSickOn(timeOnDay(d), own, d);
	const restOn = (d: IsoDate) => (beside ? restOfDay(own, timeOnDay(d), d, beside.freeDays) : 0);
	const leaveTime = partSick(date);
	// The rest of the day is offered for sickness and beside a sick leave's time, and stays for an
	// entry that already is one.
	const offersRest = absence && (sickness || leaveTime > 0 || entry?.time.kind === 'duration');
	// The rest of a day shared over assignments has a part on each: one alone does not become the day.
	const sharedRest =
		props.besideSick === true &&
		entry?.time.kind === 'duration' &&
		entries.some(
			(e) => e.id !== entry.id && subjectKey(e) === subjectKey(entry) && isOnDay(e, date)
		);
	const rest = offersRest && !allDay && (form.rest ?? (leaveTime > 0 && restOn(date) > 0));
	// A saved interval keeps the day it starts on: one from the evening before, opened on its
	// second day, must not move a day on.
	const startDay = entry?.time.kind === 'interval' ? dateOf(entry.time.start) : date;
	const parsed = allDay || rest ? null : parseSpan(startDay, form.start, form.end);
	const span = parsed && 'span' in parsed ? parsed.span : null;
	// An empty field is not wrong yet; Spara stays off until both are times.
	const fieldError = (field: 'start' | 'end') =>
		parsed && 'error' in parsed && parsed.error.field === field && form[field].trim() !== ''
			? parsed.error.message
			: undefined;
	const overlap = span && overlapping(entries, span, entry?.id ?? null);
	// The button in the overlap's notice makes room in the other interval when saved (issue 117).
	// The interval the button was pressed for: times moved onto another need a new press.
	const [fixing, setFixing] = useState<Id | null>(null);
	const fix =
		span && props.splitId
			? overlapFix(entries, span, entry?.id ?? null, props.splitId, props.runningId ?? null)
			: null;
	const fixes = fix && fixing === fix.other.id ? fix.changes : [];
	const parts = span && !absence ? besidePauses(span, props.breaks ?? []) : [];
	const cut = parts.length > 1 || (span && parts[0] && !sameSpan(parts[0], span));

	// A new absence that is a whole day or the rest of one reads the days ahead: the days off, the
	// entries and what locks them.
	const daysAhead = !entry && (allDay || rest) ? (props.ahead ?? null) : null;
	const left =
		!rest || !daysAhead
			? 0
			: beside
				? restOn(date)
				: restOfDay(own, entries, date, daysAhead.freeDays);
	const length = form.length ?? (left > 0 ? minutesToClock(left) : '');
	const minutes = rest && length ? clockToMinutes(length) : 0;

	// Several days: a new whole day, or the rest of days a sick leave has part of, once the days ahead
	// are known.
	const ahead = allDay || (rest && beside) ? daysAhead : null;
	const days = ahead ? form.days : 1;

	const after: Entry | null =
		group && subjectId && (allDay || days > 1 || minutes > 0 || span)
			? {
					id: entry?.id ?? newId,
					assignmentId: form.assignmentId,
					subject: absence
						? { kind: 'absence', absenceTypeId: subjectId }
						: { kind: 'code', codeId: subjectId },
					// With several days it is only what they have in common.
					time:
						allDay || days > 1
							? { kind: 'allDay', date: startDay }
							: rest
								? { kind: 'duration', date: startDay, minutes }
								: { kind: 'interval', ...span! },
					note: form.note.trim()
				}
			: null;

	// On the employment (ADR 0024) the absence belongs to the employer's assignments together.
	const employerId = group?.assignment.employerId ?? null;
	const sharing = daysAhead !== null && props.employment !== undefined && employerId !== null;
	// The whole day, chosen on a day that a sick leave has part of, goes before its time on them all.
	const replacing = allDay && leaveTime > 0;
	const several =
		ahead && group && days > 1
			? absenceDays(date, days, own, ahead.freeDays, ahead.entries, (d) =>
					!beside
						? false
						: replacing
							? timeOnDay(d).every((e) => isDerived(e) || !isOnDay(e, d))
							: partSick(d) > 0 && restOn(d) > 0
				)
			: null;
	// A day's absence goes on each of them with a norm that day. Another assignment than the
	// chosen one is passed over when it already has an entry the day, so nothing is doubled.
	const sharedOn = (d: IsoDate): readonly Assignment[] =>
		!group || !sharing
			? own
			: absenceAssignments(own, group.assignment, d, daysAhead.freeDays).filter(
					(a) =>
						a.id === group.assignment.id ||
						!storedOnly(daysAhead.entries).some((e) => e.assignmentId === a.id && isOnDay(e, d))
				);
	// With one employer there is nothing to choose once the absence is shared.
	const noChoice = sharing && groups.every((g) => g.assignment.employerId === employerId);
	// One entry per day and assignment.
	const inMinutes = (template: Entry, d: IsoDate, length: number): Entry[] =>
		sharing
			? absenceInMinutes({
					template,
					minutes: length,
					chosen: group!.assignment,
					assignments: own,
					entries: beside ? timeOnDay(d) : entries,
					date: d,
					freeDays: daysAhead.freeDays,
					newId: () => newId,
					byRest: beside !== null
				})
			: [{ ...template, time: { kind: 'duration', date: d, minutes: length } }];
	const many = !after
		? null
		: several
			? several.dates.flatMap((d) =>
					!replacing && partSick(d) > 0
						? inMinutes(after, d, restOn(d))
						: wholeDay(after, d, sharedOn(d))
				)
			: sharing
				? rest
					? inMinutes(after, date, minutes)
					: wholeDay(after, date, sharedOn(date))
				: null;
	// With several days, what the absence comes to when some of them are only the rest of a day.
	const inAll = many?.some((e) => e.time.kind === 'duration')
		? many.reduce((sum, e) => {
				if (e.time.kind === 'duration') return sum + e.time.minutes;
				const on = own.find((a) => a.id === e.assignmentId);
				return e.time.kind === 'allDay' && on
					? sum + normMinutes(on, e.time.date, daysAhead!.freeDays)
					: sum;
			}, 0)
		: null;

	const logged = (target: Entry | null) => entryChange(entry, target, props.reports).logged;
	// A change in a sent week is logged with a reason, and needs the network so that the log goes
	// with it (the batch would otherwise be queued without anyone knowing).
	// What locks the days: the sent weeks they fall in, so that the sheet can say which need the
	// reason, and whether a sent period does (ADR 0024).
	const dayChanges = many ? many.map((e) => entryChange(null, e, daysAhead!.reports)) : [];
	const sentWeeks = [...new Set(dayChanges.flatMap((c) => (c.week ? [c.week] : [])))];
	const locked = many
		? dayChanges.some((c) => c.logged)
		: logged(after) ||
			(entry !== null && logged(null)) ||
			fixes.some(([before, target]) => entryChange(before, target, props.reports).logged);
	const blocked = locked && !props.online;
	const reasonMissing = locked && form.reason.trim() === '';

	// The assignments the absence is added on, over all the days.
	const sharedNames = sharing
		? own.filter((a) => many?.some((e) => e.assignmentId === a.id)).map((a) => a.name)
		: [];
	// On the employment, which assignments get the absence is known once the days ahead are.
	const waiting = !entry && (allDay || rest) && props.employment !== undefined && !props.ahead;

	const save = (target: Entry | null) => {
		if (many && target) props.onSaveDays?.(many, form.reason.trim());
		else if (target && cut) {
			const part = (at: Span): Entry => ({ ...target, time: { kind: 'interval', ...at } });
			const later = parts
				.slice(1)
				.map((p): [null, Entry] => [null, { ...part(p), id: props.newPartId!(), note: '' }]);
			props.onSave(entry, part(parts[0]!), form.reason.trim(), [...later, ...fixes]);
		} else props.onSave(entry, target, form.reason.trim(), target ? fixes : []);
		onOpenChange(false);
	};
	const count = several?.dates.length ?? 1;

	return (
		<BottomSheet
			isOpen={isOpen}
			onOpenChange={onOpenChange}
			title={entry ? 'Ändra intervall' : 'Nytt intervall'}
			subtitle={dayName(startDay)}
			footer={
				<div className="ark-fot">
					{entry ? (
						<Button
							variant="destructiveText"
							isDisabled={blocked || reasonMissing}
							onPress={() => save(null)}
						>
							Radera
						</Button>
					) : (
						<span />
					)}
					<Button
						variant="primary"
						isDisabled={!after || count === 0 || blocked || reasonMissing || waiting}
						onPress={() => save(after)}
					>
						{several ? `Lägg in ${count} ${count === 1 ? 'dag' : 'dagar'}` : 'Spara'}
					</Button>
				</div>
			}
		>
			{absence && !sharedRest && (
				<SwitchRow
					title="Hela dagen"
					subtitle={
						leaveTime > 0 || (props.besideSick && !sickness)
							? 'Ersätter dagens sjuktid'
							: 'Räknas som dagens norm'
					}
					isSelected={form.allDay}
					onChange={(on) => setForm((f) => ({ ...f, allDay: on, rest: false }))}
				/>
			)}
			{offersRest && (
				<SwitchRow
					title="Resten av dagen"
					subtitle={
						sickness
							? 'Sjuktid utan klockslag'
							: leaveTime > 0 || props.besideSick
								? 'Sjuktiden ligger kvar'
								: 'Tid utan klockslag'
					}
					isSelected={rest}
					onChange={(on) => setForm((f) => ({ ...f, rest: on, allDay: false }))}
				/>
			)}
			{rest && !several && (
				<TimeField
					label={`${sickness ? 'Sjuktid' : typeName}, timmar och minuter`}
					step={ACTUAL_TIME_STEP}
					pickerStart="04:00"
					pickLabel={sickness ? 'Välj sjuktid' : 'Välj tid'}
					value={length}
					onChange={(v) => set('length', v)}
					description={
						leaveTime > 0
							? `${minutesLabel(leaveTime)} av dagen är redan sjuktid`
							: left > 0
								? `${minutesLabel(left)} återstår av dagens norm`
								: undefined
					}
				/>
			)}
			{props.onSickLeave && absence && subjectId === SICK_TYPE_ID && (
				<Row
					title="Sjukskrivning"
					subtitle="Flera dagar, helt eller delvis"
					trailing={<Chevron />}
					onPress={props.onSickLeave}
				/>
			)}
			{ahead && (
				<Row
					title="Antal arbetsdagar"
					subtitle={
						several?.dates.length
							? `Till och med ${lowerFirst(dayName(several.dates.at(-1)!))}`
							: rest
								? 'Bara den här dagen'
								: undefined
					}
					trailing={
						<Stepper
							label="arbetsdagar"
							value={form.days}
							onChange={(n) => set('days', Number.isFinite(n) ? n : 1)}
							min={1}
							max={ABSENCE_DAYS_MAX}
						/>
					}
				/>
			)}
			{several && (
				<p className="kh-text-body">
					{daysText(several)}
					{inAll !== null &&
						` Varje dag får ${lowerFirst(typeName)} för den tid som inte är sjuktid, ${minutesLabel(inAll)} sammanlagt.`}
					{sentWeeks.length > 0 &&
						` Skäl krävs för ${sentWeeks.length === 1 ? 'vecka' : 'veckorna'} ${sentWeeks
							.map((w) => Number(w.slice(6)))
							.join(', ')}, som är skickad${sentWeeks.length === 1 ? '' : 'e'}.`}
					{locked && sentWeeks.length === 0 && ' Skäl krävs: en dag ligger i en skickad period.'}
				</p>
			)}
			{sharedNames.length > 1 && (
				<p className="kh-text-item-subtitle dampad">
					Läggs på {listed(sharedNames)}, efter omfattningen.
				</p>
			)}
			{!allDay && !rest && (
				<div className="falt-par">
					<TimeField
						label="Start"
						step={ACTUAL_TIME_STEP}
						value={form.start}
						onChange={(v) => setClock({ start: v })}
						errorMessage={
							fieldError('start') ??
							(overlap && !fix ? `Överlappar ${spanLabel(overlap)}` : undefined)
						}
					/>
					<TimeField
						label="Slut"
						step={ACTUAL_TIME_STEP}
						pickerStart={endWheelStart(form.start)}
						value={form.end}
						onChange={(v) => setClock({ end: v })}
						errorMessage={fieldError('end')}
					/>
				</div>
			)}
			{cut && listed(parts.map(spanLabel)) !== spanLabel(span!) && (
				<p className="kh-text-item-subtitle dampad" role="status">
					Pausen räknas av: det blir {listed(parts.map(spanLabel))}.
				</p>
			)}
			{props.onPause && (
				<section className="sektion">
					<span className="kh-text-caption dampad">PAUS I INTERVALLET</span>
					<div className="knapprad">
						{(['lunch', 'errand'] as const).map((kind) => (
							<Button
								key={kind}
								icon={kind === 'lunch' ? <LunchIcon /> : <ErrandIcon />}
								onPress={() => {
									onOpenChange(false);
									props.onPause!(kind);
								}}
							>
								{PAUSE_NAMES[kind]}
							</Button>
						))}
					</div>
				</section>
			)}
			{fix && (
				<Notice
					tone="ton-fel"
					icon={<WarningIcon />}
					title={`Överlappar ${spanLabel(fix.other.time as Span)}`}
					detail={
						fixes.length > 0
							? `Det blir ${fix.changes.map(([, part]) => spanLabel(part.time as Span)).join(' och ')} när du sparar.`
							: fix.kind === 'split'
								? 'Dela det i två runt det här intervallet.'
								: 'Korta det så att det slutar där det här börjar, eller börjar där det slutar.'
					}
					action={
						<Button
							compact
							variant={fixes.length > 0 ? 'text' : 'outlined'}
							onPress={() => setFixing(fixes.length > 0 ? null : fix.other.id)}
						>
							{fixes.length > 0 ? 'Ångra' : fix.kind === 'split' ? 'Dela det' : 'Korta det'}
						</Button>
					}
				/>
			)}
			{groups.length > 1 && !noChoice && (
				<section className="sektion">
					<span className="kh-text-caption dampad" id="uppdrag-rubrik">
						UPPDRAG
					</span>
					<SegmentedChoice
						aria-labelledby="uppdrag-rubrik"
						options={groups.map((g) => ({ value: g.assignment.id, label: g.assignment.name }))}
						value={form.assignmentId}
						onChange={(id) => {
							const codes = groups.find((g) => g.assignment.id === id)?.codes ?? [];
							// The code belongs to the assignment; absence types belong to every one.
							setForm((f) => ({
								...f,
								assignmentId: id,
								subject: f.subject.startsWith('absence:') ? f.subject : `code:${codes[0]?.id ?? ''}`
							}));
						}}
					/>
				</section>
			)}
			<SubjectChips
				caption="TIDKOD"
				prefix="code:"
				options={(group?.codes ?? []).map((c) => ({ value: c.id, label: c.name }))}
				selected={form.subject}
				onChange={(key) => set('subject', key)}
			/>
			<SubjectChips
				caption="FRÅNVARO"
				prefix="absence:"
				options={absenceTypes.map((t) => ({ value: t.id, label: t.name }))}
				selected={form.subject}
				onChange={(key) => set('subject', key)}
			/>
			<TextField
				label="Anteckning"
				value={form.note}
				onChange={(v) => set('note', v)}
				maxLength={NOTE_MAX}
				description="Frivillig. Syns i underlaget, inte i rapporten."
			/>
			{locked && (
				<SkickadTid online={props.online} reason={form.reason} onReason={(v) => set('reason', v)} />
			)}
		</BottomSheet>
	);
}

/** One choice among codes and absence types, shown as two rows of chips. */
function SubjectChips({
	caption,
	prefix,
	options,
	selected,
	onChange
}: {
	caption: string;
	prefix: string;
	options: { value: Id; label: string }[];
	selected: string;
	onChange: (key: string) => void;
}) {
	if (options.length === 0) return null;
	const id = `${prefix.slice(0, -1)}-rubrik`;
	return (
		<section className="sektion">
			<span className="kh-text-caption dampad" id={id}>
				{caption}
			</span>
			<FilterChips
				aria-labelledby={id}
				options={options.map((o) => ({ value: prefix + o.value, label: o.label }))}
				selected={selected.startsWith(prefix) ? [selected] : []}
				// The chips allow several; a new press replaces the choice, and the chosen one stays.
				onChange={(keys) => {
					const pressed = keys.find((k) => k !== selected);
					if (pressed) onChange(pressed);
				}}
			/>
		</section>
	);
}

/** Whole-day absence on each of the assignments. */
const wholeDay = (template: Entry, date: IsoDate, on: readonly Assignment[]): Entry[] =>
	on.map((a) => ({ ...template, assignmentId: a.id, time: { kind: 'allDay', date } }));

const lowerFirst = (text: string) => text.charAt(0).toLowerCase() + text.slice(1);

/** What the days are, and which were passed over and why (issue 118). */
const daysText = ({ dates, taken, outside, ended }: ReturnType<typeof absenceDays>): string => {
	const parts = [
		dates.length === 0
			? 'Inga arbetsdagar att lägga in.'
			: `${dates.length} ${dates.length === 1 ? 'arbetsdag läggs' : 'arbetsdagar läggs'} in: ${datesLabel(dates)}.`,
		'Helger, helgdagar och dina lediga dagar hoppas över, liksom dagar som redan har tid.'
	];
	if (taken.length > 0) parts.push(`Har redan tid: ${datesLabel(taken)}.`);
	if (outside.length > 0) parts.push(`Före uppdragets start: ${datesLabel(outside)}.`);
	if (ended) parts.push(`Uppdraget slutar ${datesLabel([ended])}.`);
	return parts.join(' ');
};
