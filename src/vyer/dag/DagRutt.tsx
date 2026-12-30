// Connects the day view to Firestore (issue 29): follows the day's entries and pauses, the
// assignments with their codes, the absence types and the reports from the day's week, and saves
// through saveEntry, which logs a change in a sent week.
import type { Firestore } from 'firebase/firestore';
import { useEffect, useState } from 'react';
import { newBreakId, newEntryId, watchDayEntries, watchDayPauses } from '../../data/dag.ts';
import { absenceTypeCodec, assignmentCodec, freeDayCodec } from '../../data/dokument.ts';
import {
	absenceTypesPath,
	assignmentsPath,
	freeDaysPath,
	watchCollection
} from '../../data/installningar.ts';
import { addEntries } from '../../data/skrivning.ts';
import { watchReportsFrom, watchTimer } from '../../data/timer.ts';
import {
	dayRows,
	daySum,
	entryName,
	firstOverlap,
	isOnDay,
	newIntervalSpan
} from '../../domain/dag.ts';
import { freeDaysByDate } from '../../domain/helgdagar.ts';
import { codeColour } from '../../domain/hjul.ts';
import { gapsOnDay, subtract, type Span } from '../../domain/intervall.ts';
import {
	markedDay,
	NO_PAUSES,
	pauseSpans,
	timerBreak,
	type DayPauses
} from '../../domain/pauser.ts';
import { withSickLeaves } from '../../domain/sjukskrivning.ts';
import {
	standardDayPauses,
	standardDayRest,
	standardDaySuggestion
} from '../../domain/standarddag.ts';
import { addDays, dateOf, isoWeekOf } from '../../domain/tid.ts';
import {
	isPaused,
	runningEntry,
	startChoice,
	timerCodeGroups,
	type CodeChoice
} from '../../domain/timer.ts';
import type {
	AbsenceType,
	Assignment,
	Entry,
	FreeDay,
	Id,
	IsoDate,
	IsoWeek,
	LegacyReport,
	Timer
} from '../../domain/types.ts';
import { useCodes, useLocks, useNow, useSickLeaves } from '../lyssnare.ts';
import { replaceRoute } from '../rutter.ts';
import { DagVy } from './DagVy';
import { useIntervallArk } from './useIntervallArk';
import { useNyPaus } from './useNyPaus';
import { newPause, usePausEfterhand } from './usePausEfterhand';
import { useRadera } from './useRadera';

export interface DagRuttProps {
	db: Firestore;
	uid: Id;
	date: IsoDate;
	online: boolean;
}

export function DagRutt({ db, uid, date, online }: DagRuttProps) {
	const [day, setDay] = useState<{ date: IsoDate; entries: Entry[] } | null>(null);
	const [dayPauses, setDayPauses] = useState<{ date: IsoDate; pauses: DayPauses } | null>(null);
	const [assignments, setAssignments] = useState<Assignment[] | null>(null);
	const [absenceTypes, setAbsenceTypes] = useState<AbsenceType[]>([]);
	const [freeDays, setFreeDays] = useState<FreeDay[] | null>(null);
	const [reports, setReports] = useState<{ week: IsoWeek; values: LegacyReport[] } | null>(null);
	const [today] = useState(() => dateOf(Date.now()));
	const now = useNow();
	// Today's rest of the standard day waits for the timer to stop (issue 117).
	const [timer, setTimer] = useState<Timer | null | undefined>(undefined);
	useEffect(() => watchTimer(db, uid, setTimer, () => setTimer(null)), [db, uid]);
	const [problem, setProblem] = useState<'read' | 'save' | null>(null);
	const fail = () => setProblem('read');

	useEffect(
		() => watchDayEntries(db, uid, date, (entries) => setDay({ date, entries }), fail),
		[db, uid, date]
	);
	useEffect(
		() => watchDayPauses(db, uid, date, (pauses) => setDayPauses({ date, pauses }), fail),
		[db, uid, date]
	);
	useEffect(
		() => watchCollection(db, uid, assignmentsPath, assignmentCodec, setAssignments),
		[db, uid]
	);
	useEffect(
		() => watchCollection(db, uid, absenceTypesPath, absenceTypeCodec, setAbsenceTypes),
		[db, uid]
	);
	useEffect(() => watchCollection(db, uid, freeDaysPath, freeDayCodec, setFreeDays), [db, uid]);
	// From the week of the day before: an interval from Sunday evening shown on Monday touches the
	// week before, and one over Sunday midnight the week after (where >= reaches).
	const week = isoWeekOf(addDays(date, -1));
	useEffect(
		() => watchReportsFrom(db, uid, week, (values) => setReports({ week, values }), fail),
		[db, uid, week]
	);
	const codes = useCodes(
		db,
		uid,
		(assignments ?? []).map((a) => a.id)
	);

	const leaves = useSickLeaves(db, uid, fail);
	// The day's entries and a sick leave's time on it (ADR 0025).
	const entries =
		day?.date === date && leaves !== null && assignments !== null && freeDays !== null
			? withSickLeaves(
					day.entries.filter((e) => isOnDay(e, date)),
					leaves,
					{ assignments, freeDays: freeDaysByDate(freeDays) },
					date,
					date
				)
			: null;
	const weekReports = reports?.week === week ? reports.values : null;
	const { locks: knownReports } = useLocks(db, uid, weekReports, assignments, fail);
	const loading = entries === null || assignments === null || knownReports === null;
	const shown = entries ?? [];
	const pauses = dayPauses?.date === date ? dayPauses.pauses : NO_PAUSES;
	const pauseDay = { date, entries: shown, pauses };

	const groups = timerCodeGroups(assignments ?? [], codes, date);
	const assignmentName = (id: Id) => (assignments ?? []).find((a) => a.id === id)?.name ?? '';
	const describe = (entry: Entry) => entryName(entry, assignments ?? [], codes, absenceTypes);

	// A new interval takes the code of the one before it, else the start's choice.
	const choiceBefore = (at: number | null): CodeChoice | null =>
		startChoice(
			groups,
			shown.filter((e) => e.time.kind === 'interval' && (at === null || e.time.end <= at))
		);

	const write = (save: () => Promise<void>) => {
		setProblem(null);
		save().catch(() => setProblem('save'));
	};
	const running = runningEntry(timer ?? null, now);
	const sheet = useIntervallArk({
		db,
		uid,
		assignments: assignments ?? [],
		codes,
		absenceTypes,
		sickLeaves: leaves ?? [],
		// With the running timer's time, as on the start page: the day's rest is counted from it.
		entries: day?.date === date ? [...day.entries, ...(running ? [running] : [])] : [],
		runningId: running?.id ?? null,
		reports: knownReports ?? [],
		online,
		write,
		pauseDay
	});

	const fill = (gap: Span) => sheet.open(date, null, gap, choiceBefore(gap.start), true);
	const pauseSheet = usePausEfterhand({
		db,
		uid,
		reports: knownReports ?? [],
		online,
		day: pauseDay,
		write,
		onFill: fill
	});
	const addPause = useNyPaus({
		db,
		uid,
		reports: knownReports ?? [],
		online,
		// With the running timer's time: on a day with the old mark, the gap before it is a pause.
		day:
			running && isOnDay(running, date) ? { ...pauseDay, entries: [...shown, running] } : pauseDay,
		timer: timer ?? null,
		now,
		write
	});
	const radera = useRadera({
		db,
		uid,
		reports: knownReports ?? [],
		online,
		describe,
		day: pauseDay,
		write
	});
	// The pause the timer is in is the start page's to change, with the timer (ADR 0022).
	const current = timer && isPaused(timer, now) ? timerBreak(timer.start, pauses.breaks) : null;
	const rows = dayRows(shown, date, {
		...pauses,
		breaks: pauses.breaks.filter((b) => b !== current)
	});
	const daysPauses = pauseSpans(shown, pauses, date);

	// The standard day as intervals, with their ids set when they are added.
	const suggestionInput =
		loading || freeDays === null || dayPauses?.date !== date
			? null
			: {
					date,
					today,
					assignments,
					codes,
					entries: shown,
					pauses: daysPauses,
					freeDays: freeDaysByDate(freeDays),
					reports: knownReports
				};
	// An empty day gets the whole standard day, a begun one what is left of it (issue 117), also when
	// it only has a pause (issue 210).
	const rest = shown.length > 0 || daysPauses.length > 0;
	const suggested = !suggestionInput
		? []
		: (rest
				? timer === undefined
					? []
					: standardDayRest({ ...suggestionInput, timerStart: timer?.start ?? null })
				: standardDaySuggestion(suggestionInput)
			).map((s, i): Entry => ({
				id: `forslag-${i}`,
				assignmentId: s.assignmentId,
				subject: { kind: 'code', codeId: s.codeId },
				time: { kind: 'interval', start: s.start, end: s.end },
				note: ''
			}));
	// The standard day's pauses, and the gaps between passes, become pauses once added (issue 104,
	// ADR 0022). For the rest of a begun day, the gaps left between its time and the suggestion
	// (issue 117), less what is a pause already.
	const standardPauses = suggestionInput && !rest ? standardDayPauses(suggestionInput) : [];
	const suggestedPauses =
		suggested.length === 0
			? []
			: [
					...standardPauses,
					...gapsOnDay(rest ? [...shown, ...suggested] : suggested, date)
						.filter((g) => !standardPauses.some((p) => p.start < g.end && g.start < p.end))
						.flatMap((g) => subtract(g, daysPauses))
				];
	const suggestion =
		suggested.length > 0
			? {
					rows: [
						...suggested.map((e) => ({ span: e.time as Span, name: describe(e) })),
						...suggestedPauses.map((span) => ({ span, name: null }))
					].sort((a, b) => a.span.start - b.span.start),
					sum: daySum(rest ? [...shown, ...suggested] : suggested, date).total,
					rest
				}
			: null;
	const acceptSuggestion = () =>
		write(() =>
			addEntries(
				db,
				uid,
				suggested.map((e) => ({ ...e, id: newEntryId(db, uid) })),
				suggestedPauses.map((span) => ({
					...span,
					id: newBreakId(db, uid),
					kind: 'other' as const
				})),
				suggestedPauses.length > 0 ? markedDay(shown, pauses, date, null) : null
			)
		);

	return (
		<DagVy
			date={date}
			rows={rows}
			describe={describe}
			accent={(entry) => `accent-kod-${codeColour(entry, codes)}`}
			assignmentName={assignmentName}
			overlap={firstOverlap(shown, date)}
			sum={daySum(shown, date)}
			online={online}
			problem={problem}
			loading={loading}
			previous={addDays(date, -1)}
			next={addDays(date, 1)}
			onDay={(other) => replaceRoute({ view: 'dag', date: other })}
			onOpen={(entry) => sheet.open(date, entry)}
			onFill={fill}
			onPause={(gap) => write(() => newPause(db, uid, gap, pauseDay))}
			onOpenPause={(row) => pauseSheet.open(rows, row)}
			onDelete={radera.ask}
			onAdd={() => {
				const choice = choiceBefore(null);
				sheet.open(
					date,
					null,
					newIntervalSpan({
						date,
						now: Date.now(),
						entries: shown,
						assignment: assignments?.find((a) => a.id === choice?.assignmentId)
					}),
					choice
				);
			}}
			onAddPause={addPause.open}
			// What the pause is taken from is known once the timer and the day's pauses are read.
			addPauseDisabled={loading || timer === undefined || dayPauses?.date !== date}
			addDisabled={loading || groups.length === 0}
			sheet={radera.dialog ?? sheet.sheet ?? pauseSheet.sheet ?? addPause.sheet}
			suggestion={suggestion}
			onAcceptSuggestion={acceptSuggestion}
		/>
	);
}
