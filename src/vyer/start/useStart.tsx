// Connects the start page to Firestore (issues 18 and 19): follows the timer, the assignments with
// their codes and receivers, the entries, the reports, the absence types, the free days and
// today's pause mark, and gives the start page and the tab row's main button. The writes go
// through src/data/skrivning.ts and src/data/dag.ts.
import type { ToolbarAction } from '@kodhast/web-ui-react';
import type { Firestore } from 'firebase/firestore';
import { useEffect, useState, type ReactNode } from 'react';
import { entryChange, type LockSource } from '../../domain/lasning.ts';
import { newEntryId, watchDayPauses } from '../../data/dag.ts';
import {
	absenceTypeCodec,
	assignmentCodec,
	employerCodec,
	freeDayCodec
} from '../../data/dokument.ts';
import {
	absenceTypesPath,
	assignmentsPath,
	employersPath,
	freeDaysPath,
	watchCollection
} from '../../data/installningar.ts';
import {
	moveTimerStart,
	pauseTimer,
	savePause,
	startOpenPause,
	startTimer,
	stopPausedTimer,
	stopSick,
	stopTimer,
	switchTimer,
	undoStopSick,
	type SickStop
} from '../../data/skrivning.ts';
import { watchEntries, watchReports, watchTimer } from '../../data/timer.ts';
import { dayRows, entryName, isOnDay, minutesLabel, newIntervalSpan } from '../../domain/dag.ts';
import { billing } from '../../domain/debitering.ts';
import { absenceCountings } from '../../domain/flex.ts';
import { freeDaysByDate, type FreeDays } from '../../domain/helgdagar.ts';
import { codeColour, spanArc, wheelArc } from '../../domain/hjul.ts';
import {
	isTimerForgotten,
	suggestTimerEnd,
	timerWorkday,
	type Span
} from '../../domain/intervall.ts';
import { overview } from '../../domain/oversikt.ts';
import { absenceInMinutes, restOfDay, SICK_TYPE_ID, employedTogether } from '../../domain/sjuk.ts';
import {
	coversDate,
	gradeOn,
	inLeaveScope,
	overSchedule,
	SICK_LEAVE_AHEAD,
	storedOnly,
	withSickLeaves
} from '../../domain/sjukskrivning.ts';
import { sickDay, sickDayLabels, sickWhen } from '../../domain/sjukdag.ts';
import { scopeNameOf } from '../../domain/sjuklista.ts';
import { addDays, clockOf, dateOf, startOfDay } from '../../domain/tid.ts';
import {
	choiceNames,
	DEFAULT_PAUSE,
	elapsedLabel,
	entryBefore,
	pauseSplit,
	isOpenPause,
	isPaused,
	pauseName,
	parsePause,
	pausesAtOnce,
	runningEntry as runningTimerEntry,
	startChoice,
	stopBlockedOffline,
	stopsWithoutEntry,
	suggestStart,
	timerCodeGroups,
	frontCodes,
	FRONT_DAYS,
	timerEnd,
	timerEntry,
	type CodeChoice,
	type PauseKind
} from '../../domain/timer.ts';
import type {
	AbsenceType,
	Assignment,
	Entry,
	Employer,
	FreeDay,
	Id,
	LegacyReport,
	TimeCode,
	Timer,
	UtcMillis
} from '../../domain/types.ts';
import { useCodes, useLocks, useNow, useReceivers, useSickLeaves } from '../lyssnare.ts';
import { employmentOf, useIntervallArk } from '../dag/useIntervallArk';
import { useNyPaus } from '../dag/useNyPaus';
import { newPause, usePausEfterhand } from '../dag/usePausEfterhand';
import { useRadera } from '../dag/useRadera';
import { markedDay, NO_PAUSES, timerBreak, type DayPauses } from '../../domain/pauser.ts';
import { AndraPaus } from './AndraPaus';
import type { HjulArc } from './Hjul';
import type { PendingShortcut } from '../genvagar';
import { href } from '../rutter.ts';
import { PlayIcon, StopIcon } from '../ikoner';
import { AndraStart } from './AndraStart';
import { PausArk } from './PausArk';
import { StartVy, type StartDay, type TimerProblem } from './StartVy';

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
/** How long the notice after a stop shows (issue 117). */
export const STOPPED_NOTICE = 6000;

export interface Start {
	view: ReactNode;
	/** The tab row's main button; none until there is something to start. */
	action: ToolbarAction | undefined;
}

export function useStart(
	db: Firestore,
	uid: Id,
	online: boolean,
	banner: ReactNode,
	/**
	 * The action from the app icon's shortcuts (issue 59), done once when the data has come and
	 * then emptied.
	 */
	shortcut: PendingShortcut | null = null
): Start {
	const now = useNow();
	const today = dateOf(now);
	const [timer, setTimer] = useState<Timer | null | undefined>(undefined);
	const [loadedAssignments, setAssignments] = useState<Assignment[] | null>(null);
	const assignments = loadedAssignments ?? [];
	const [entries, setEntries] = useState<Entry[] | null>(null);
	const [weekReports, setReports] = useState<LegacyReport[] | null>(null);
	const [absenceTypes, setAbsenceTypes] = useState<AbsenceType[] | null>(null);
	const [freeDays, setFreeDays] = useState<FreeDay[] | null>(null);
	const [employers, setEmployers] = useState<Employer[] | null>(null);
	const [dayPauses, setDayPauses] = useState<{ date: string; pauses: DayPauses } | null>(null);
	// The running timer whose start is being moved in the dialog (issue 78).
	const [moving, setMoving] = useState<UtcMillis | null>(null);
	// The pause sheet (issue 95): a new lunch or errand, or 'change' for the pause the timer is in.
	const [pausing, setPausing] = useState<PauseKind | 'change' | null>(null);
	const [picked, setPicked] = useState<CodeChoice | null>(null);
	const [problem, setProblem] = useState<TimerProblem>(null);
	// The timer whose ten-hour question was answered "Jag jobbar fortfarande", until the app is
	// opened again.
	const [dismissed, setDismissed] = useState<UtcMillis | null>(null);
	// The interval the last stop wrote (issue 117), or going home sick (issue 187), while the notice
	// shows.
	const [stopped, setStopped] = useState<{ id: Id; end: UtcMillis } | { sick: SickStop } | null>(
		null
	);
	useEffect(() => {
		if (!stopped) return;
		const hide = setTimeout(() => setStopped(null), STOPPED_NOTICE);
		return () => clearTimeout(hide);
	}, [stopped]);

	// A listener that fails (a refused read, an ended session) leaves the page loading; the notice
	// says why.
	const failed = () => setProblem('failed');
	useEffect(() => watchTimer(db, uid, setTimer, failed), [db, uid]);
	useEffect(
		() => watchCollection(db, uid, assignmentsPath, assignmentCodec, setAssignments),
		[db, uid]
	);
	// All entries and reports: flex counts every week. Listening from the start, the reports of the
	// timer's weeks are known before the app goes offline.
	// A failed read leaves no entries rather than a page that waits for them, and the notice says why.
	useEffect(
		() =>
			watchEntries(db, uid, setEntries, () => {
				setEntries((known) => known ?? []);
				failed();
			}),
		[db, uid]
	);
	useEffect(() => watchReports(db, uid, setReports, failed), [db, uid]);
	useEffect(
		() => watchCollection(db, uid, absenceTypesPath, absenceTypeCodec, setAbsenceTypes),
		[db, uid]
	);
	useEffect(() => watchCollection(db, uid, freeDaysPath, freeDayCodec, setFreeDays), [db, uid]);
	useEffect(() => watchCollection(db, uid, employersPath, employerCodec, setEmployers), [db, uid]);
	useEffect(
		() => watchDayPauses(db, uid, today, (pauses) => setDayPauses({ date: today, pauses }), failed),
		[db, uid, today]
	);
	useEffect(() => {
		const shown = () => {
			if (document.visibilityState === 'visible') setDismissed(null);
		};
		document.addEventListener('visibilitychange', shown);
		return () => document.removeEventListener('visibilitychange', shown);
	}, []);

	const leaves = useSickLeaves(db, uid, failed);
	const assignmentIds = assignments.map((a) => a.id);
	const codes = useCodes(db, uid, assignmentIds);
	const receivers = useReceivers(db, uid, assignmentIds);
	const groups = timerCodeGroups(assignments, codes, today);
	const { locks: reports, periodData } = useLocks(db, uid, weekReports, loadedAssignments, failed);
	// Until the timer, the assignments and their codes have come, nothing is offered: no empty
	// state that is not true, and no start with the wrong code.
	const loading =
		timer === undefined ||
		loadedAssignments === null ||
		reports === null ||
		entries === null ||
		assignments.some((a) => codes[a.id] === undefined);
	const front = frontCodes(groups, entries ?? [], startOfDay(addDays(today, -FRONT_DAYS)));
	const next = picked && choiceNames(groups, picked) ? picked : startChoice(groups, entries ?? []);

	const write = (save: () => Promise<unknown>) => {
		setProblem(null);
		// Offline the promise waits for the server; a refusal comes later and is shown then.
		save().catch(() => setProblem('failed'));
	};

	const blocked = (running: Timer, end: UtcMillis) => {
		if (!stopBlockedOffline(running, end, reports ?? [], online)) return false;
		setProblem('blocked');
		return true;
	};

	// In a pause (issues 95 and 115) the interval before it is written, so the stop only empties the
	// timer.
	const stopTimerAt = (running: Timer, end: UtcMillis, known: LockSource) =>
		stopsWithoutEntry(running, end)
			? stopPausedTimer(db, uid, running, end, currentBreak, timerMark)
			: stopTimer(db, uid, running, end, known);

	const stopAt = (running: Timer, end: UtcMillis) => {
		if (blocked(running, end)) return;
		setDismissed(null);
		setPicked(null);
		// The interval the stop writes can be corrected from the notice (issue 117).
		setStopped(
			stopsWithoutEntry(running, end)
				? null
				: { id: timerEntry(running, end).id, end: timerEnd(running, end) }
		);
		write(() =>
			stopTimerAt(running, end, reports ?? []).catch((error: unknown) => {
				// A refused stop wrote no interval to change.
				setStopped(null);
				throw error;
			})
		);
	};

	// A change in a sent week or period waits for the network, so that its log entry goes with it.
	const sickBlocked = ({ timer: running, at, sick }: SickStop) => {
		if (blocked(running, at)) return true;
		if (online || !sick.some((e) => entryChange(null, e, reports ?? []).logged)) return false;
		setProblem('blocked');
		return true;
	};

	// Going home sick (issue 187): the timer stops and the rest of the day's norm becomes sick time.
	const goHomeSick = (running: Timer, chosen: Assignment, free: FreeDays, at: UtcMillis) => {
		// The day the work began: a timer over midnight fills the day before, not the new one.
		const date = dateOf(Math.min(running.start, at));
		const own = employedTogether(chosen, employmentOf(reports ?? [], assignments));
		const worked = stopsWithoutEntry(running, at) ? [] : [timerEntry(running, at)];
		const known = [...(entries ?? []), ...worked];
		const sick = absenceInMinutes({
			template: { subject: { kind: 'absence', absenceTypeId: SICK_TYPE_ID }, note: '' },
			minutes: restOfDay(own, known, date, free),
			chosen,
			assignments: own,
			entries: known,
			date,
			freeDays: free,
			newId: () => newEntryId(db, uid)
		});
		const stop: SickStop = { timer: running, at, sick, current: currentBreak };
		if (sickBlocked(stop)) return;
		setDismissed(null);
		setPicked(null);
		setStopped({ sick: stop });
		write(() =>
			stopSick(db, uid, stop, reports ?? [], timerMark).catch((error: unknown) => {
				// Nothing was written, so there is nothing to take back.
				setStopped(null);
				throw error;
			})
		);
	};

	const start = (choice: CodeChoice) => {
		setPicked(null);
		write(() =>
			startTimer(db, uid, {
				assignmentId: choice.assignmentId,
				subject: { kind: 'code', codeId: choice.codeId },
				start: Date.now()
			})
		);
	};

	const choose = (choice: CodeChoice, from: UtcMillis | null = null) => {
		if (!timer) return setPicked(choice);
		// A forgotten timer asks when the work ended first, as the stop does.
		if (isTimerForgotten(timer, Date.now())) return setDismissed(null);
		const at = from ?? Date.now();
		if (blocked(timer, at)) return;
		write(() =>
			switchTimer(
				db,
				uid,
				timer,
				{ assignmentId: choice.assignmentId, subject: { kind: 'code', codeId: choice.codeId } },
				at,
				reports ?? []
			)
		);
	};

	const canBeSick = (absenceTypes ?? []).some((t) => t.id === SICK_TYPE_ID && !t.archived);
	const timerAssignment = timer && assignments.find((a) => a.id === timer.assignmentId);
	// An open pause over ten hours asks when it ended (issue 115); its stop writes nothing, so it
	// is not held back.
	const forgotten = timer ? isTimerForgotten(timer, now) : false;
	const openPause = timer ? isOpenPause(timer) : false;
	const asking = timer && forgotten && dismissed !== timer.start;
	const workday = timerAssignment ? timerWorkday(timerAssignment, dateOf(timer.start)) : 8 * 60;
	const names = timer && timerNames(assignments, codes, timer);

	// The running timer counts as an interval up to now: on the wheel, in today's list and in flex.
	// In a pause nothing runs (issue 95).
	const runningEntry = runningTimerEntry(timer ?? null, now);
	const paused = timer ? isPaused(timer, now) : false;
	const pauses = dayPauses?.date === today ? dayPauses.pauses : NO_PAUSES;
	// The pause of its own the timer is in (a pause with an end, ADR 0022): shown at the top, not
	// among the day's rows.
	const currentBreak = timer && paused ? timerBreak(timer.start, pauses.breaks) : null;
	const beforePause = timer && paused ? entryBefore(timer, entries ?? []) : null;
	const pauseFrom = openPause
		? timer!.start
		: beforePause?.time.kind === 'interval'
			? beforePause.time.end
			: timer
				? timer.start
				: now;
	// The sick leaves' days count as entries everywhere time is summed or shown (ADR 0025); what is
	// written is worked out from the stored ones.
	const sickContext = { assignments, freeDays: freeDaysByDate(freeDays ?? []) };
	const counted =
		leaves !== null && freeDays !== null
			? withSickLeaves(entries ?? [], leaves, sickContext, addDays(today, SICK_LEAVE_AHEAD))
			: (entries ?? []);
	const withTimer = [...counted, ...(runningEntry ? [runningEntry] : [])];
	const known =
		!loading &&
		absenceTypes !== null &&
		freeDays !== null &&
		leaves !== null &&
		employers !== null &&
		assignments.every((a) => receivers[a.id] !== undefined);
	const summary =
		known &&
		overview({
			assignments,
			employers,
			receivers,
			entries: counted,
			reports: weekReports ?? [],
			scopedReceivers: periodData?.receivers,
			periodReports: periodData?.reports,
			freeDays: freeDaysByDate(freeDays),
			countings: absenceCountings(absenceTypes),
			timer: timer ?? null,
			now
		});
	// The billing rate (issue 23) needs the codes, which have come when the page is no longer loading.
	const billed =
		!loading && entries !== null
			? billing({ assignments, codes, entries, timer: timer ?? null, now })
			: null;
	const colourOf = (entry: Pick<Entry, 'assignmentId' | 'subject'>) => codeColour(entry, codes);
	const todays = withTimer.filter((e) => isOnDay(e, today));
	const over = overSchedule(withTimer, leaves ?? [], sickContext, today);
	// What the day asks for in a sick leave, with the sick time last on the day (issue 200).
	// A timer just started already counts a minute, so the work goes on from its entry's end.
	const resumes =
		runningEntry?.time.kind === 'interval'
			? runningEntry.time.end
			: timer
				? Math.max(now, timer.start)
				: null;
	const partSick = known ? sickDay(withTimer, sickContext, today, resumes) : null;
	const sickArc =
		partSick !== null && partSick.from !== null
			? spanArc({ start: partSick.from, end: partSick.from + partSick.part * MINUTE }, today)
			: null;
	const sickView = partSick && {
		labels: sickDayLabels(partSick),
		arc: sickArc,
		when: sickWhen(partSick, timer !== null)
	};
	const todaysLeaves = (leaves ?? []).filter((l) => coversDate(l, today));
	// The way from a sick day to a new leave (issue 187).
	const sickToday = storedOnly(todays).find(
		(e) => e.subject.kind === 'absence' && e.subject.absenceTypeId === SICK_TYPE_ID
	);
	const sickAssignment = assignments.find((a) => a.id === sickToday?.assignmentId);
	const covered =
		sickAssignment !== undefined &&
		(leaves ?? []).some((l) => coversDate(l, today) && inLeaveScope(l, sickAssignment));
	const sickLink =
		leaves !== null && sickToday && !covered
			? { text: 'Sjuk längre än idag?', href: href({ view: 'sjuk', id: null, date: today }) }
			: null;
	// Today's old mark, which goes when the timer writes the pause it is in on today (ADR 0022).
	const pauseStart = timer?.pausedSince ?? currentBreak?.start ?? null;
	const timerMark =
		pauseStart !== null && dateOf(pauseStart) === today
			? markedDay(todays, pauses, today, null)
			: null;
	const day: StartDay | null = loading
		? null
		: {
				// Newest first, as the mockup shows the day.
				rows: dayRows(todays, today, {
					...pauses,
					breaks: pauses.breaks.filter((b) => b !== currentBreak)
				}).reverse(),
				arcs: todays.flatMap((entry): HjulArc[] => {
					const arc = wheelArc(entry, today);
					return arc
						? [{ ...arc, colour: colourOf(entry), running: entry.id === runningEntry?.id }]
						: [];
				}),
				runningId: runningEntry?.id ?? null,
				timerPause:
					timer && paused && dateOf(pauseFrom) === today
						? {
								start: pauseFrom,
								end: openPause ? null : timer.start,
								name: pauseName(timer),
								onPress: () => setPausing('change')
							}
						: null,
				describe: (entry) => entryName(entry, assignments, codes, absenceTypes ?? []),
				accent: (entry) => `accent-kod-${colourOf(entry)}`
			};
	const chipColour = timer
		? colourOf(timer)
		: next &&
			colourOf({ assignmentId: next.assignmentId, subject: { kind: 'code', codeId: next.codeId } });

	// The shortcut does what the main button would do, once: it is marked done, so that neither a
	// rerender, StrictMode's second effect run nor a new sign-in in the same tab does it again. A forgotten timer is not stopped; its question shows as on any start. A
	// stop the network blocks waits for the network (the app starts as offline until it knows).
	useEffect(() => {
		const action = shortcut?.action;
		if (!shortcut || !action || loading) return;
		const at = Date.now();
		const known = reports ?? [];
		// A stop, or a lunch now, that the network blocks waits for the network.
		const ends = action === 'stoppa' || (action === 'lunch' && pausesAtOnce('lunch', at));
		if (ends && timer && stopBlockedOffline(timer, at, known, online)) return;
		shortcut.done();
		let save: (() => Promise<unknown>) | null = null;
		if (action === 'starta' && !timer && next) {
			const { assignmentId, codeId } = next;
			save = () =>
				startTimer(db, uid, { assignmentId, subject: { kind: 'code', codeId }, start: at });
		}
		if (action === 'stoppa' && timer && (isOpenPause(timer) || !isTimerForgotten(timer, at))) {
			save = () =>
				stopsWithoutEntry(timer, at)
					? stopPausedTimer(db, uid, timer, at, currentBreak, timerMark)
					: stopTimer(db, uid, timer, at, known);
		}
		// The timer notice's buttons (issue 169): what the pause's Tillbaka and the Lunch button do.
		if (action === 'tillbaka' && timer && isPaused(timer, at)) {
			const back = Math.max(at, timer.pausedSince ?? 0);
			save = () => moveTimerStart(db, uid, timer, back, currentBreak, timerMark);
		}
		if (action === 'lunch' && timer && !isPaused(timer, at) && !isTimerForgotten(timer, at)) {
			// Outside lunchtime the sheet asks when, opened after the effect like a write's result.
			if (!pausesAtOnce('lunch', at))
				save = () => Promise.resolve().then(() => setPausing('lunch'));
			else save = () => startOpenPause(db, uid, timer, 'lunch', at, known);
		}
		save?.().catch(() => setProblem('failed'));
	}, [db, uid, shortcut, loading, timer, next, reports, online, currentBreak, timerMark]);

	const code = names?.code ?? '';
	const pauseArc =
		timer && paused
			? spanArc(
					{
						start: pauseFrom,
						end: openPause ? Math.max(now, pauseFrom + MINUTE) : timer.start
					},
					today
				)
			: null;

	// Lunch inside its window, and an errand, start an open pause with one press (issue 115); a
	// lunch outside it has been, and the sheet asks when.
	const pauseNow = (running: Timer, kind: PauseKind) => {
		const at = Date.now();
		if (!pausesAtOnce(kind, at)) return setPausing(kind);
		if (blocked(running, at)) return;
		write(() => startOpenPause(db, uid, running, kind, at, reports ?? []));
	};

	const sheetInput = {
		db,
		uid,
		reports: reports ?? [],
		online,
		write
	};
	const pauseDay = { date: today, entries: todays, pauses };
	const intervalSheet = useIntervallArk({
		...sheetInput,
		pauseDay,
		assignments,
		codes,
		absenceTypes: absenceTypes ?? [],
		sickLeaves: leaves ?? [],
		entries: todays,
		runningId: runningEntry?.id ?? null
	});
	const fill = (gap: Span) =>
		intervalSheet.open(
			today,
			null,
			gap,
			// The code of the interval before the gap, as the day view does.
			startChoice(
				groups,
				(entries ?? []).filter((e) => e.time.kind === 'interval' && e.time.end <= gap.start)
			),
			true
		);
	const pauseSheet = usePausEfterhand({
		...sheetInput,
		timer: timer ?? null,
		day: pauseDay,
		onFill: fill
	});
	const addPause = useNyPaus({ ...sheetInput, day: pauseDay, timer: timer ?? null, now });
	const radera = useRadera({
		...sheetInput,
		describe: (entry) => entryName(entry, assignments, codes, absenceTypes ?? []),
		timer: timer ?? null,
		entries: entries ?? [],
		day: pauseDay,
		timerBreak: currentBreak
	});

	let action: ToolbarAction | undefined;
	if (loading) {
		action = undefined;
	} else if (timer) {
		action = {
			label: 'Stoppa timern',
			icon: <StopIcon />,
			// A forgotten timer asks when the work ended instead of stopping now.
			onPress: () => (forgotten && !openPause ? setDismissed(null) : stopAt(timer, Date.now()))
		};
	} else if (next) {
		action = { label: 'Starta timern', icon: <PlayIcon />, onPress: () => start(next) };
	}

	return {
		action,
		view: (
			<StartVy
				today={today}
				now={now}
				timer={timer ?? null}
				timerNames={names ?? null}
				groups={groups}
				front={front}
				loading={loading}
				next={next}
				online={online}
				// The block is about the network; once it is back the stop can be pressed again.
				problem={problem === 'blocked' && online ? null : problem}
				onChoose={choose}
				banner={banner}
				overview={summary || null}
				billing={billed}
				day={day}
				chipColour={chipColour}
				over={over}
				sickLink={sickLink}
				sickLeaves={todaysLeaves.map((l) => ({
					id: l.id,
					label: `Sjuk ${gradeOn(l, today)} %${todaysLeaves.length > 1 ? ` · ${scopeNameOf(l, assignments, employers ?? [])}` : ''}`
				}))}
				sickDay={sickView}
				onPause={(gap) => write(() => newPause(db, uid, gap, pauseDay))}
				onFill={fill}
				onAdd={
					groups.length > 0
						? () => {
								// The running timer's interval ends now and is no end to start from.
								const done = todays.filter((e) => e.id !== runningEntry?.id);
								const choice = startChoice(groups, done);
								intervalSheet.open(
									today,
									null,
									newIntervalSpan({
										date: today,
										now: Date.now(),
										entries: done,
										assignment: assignments.find((a) => a.id === choice?.assignmentId)
									}),
									choice
								);
							}
						: null
				}
				onAddPause={dayPauses?.date === today ? addPause.open : null}
				onSick={
					timer && !forgotten && timerAssignment && freeDays && canBeSick
						? () => goHomeSick(timer, timerAssignment, freeDaysByDate(freeDays), Date.now())
						: null
				}
				stopped={
					!stopped
						? null
						: 'sick' in stopped
							? {
									text: sickNotice(stopped.sick),
									action: 'Ångra',
									onAction: () => {
										const { sick } = stopped;
										if (sickBlocked(sick)) return;
										setStopped(null);
										write(() => undoStopSick(db, uid, sick, reports ?? []));
									}
								}
							: {
									text: `Timern stoppad ${clockOf(stopped.end)}`,
									action: 'Ändra sluttid',
									onAction: () => {
										const entry = (entries ?? []).find((e) => e.id === stopped.id);
										setStopped(null);
										if (entry) intervalSheet.open(today, entry);
									}
								}
				}
				onMoveStart={() => timer && setMoving(timer.start)}
				onOpenEntry={(entry) => intervalSheet.open(today, entry)}
				onOpenPause={(row) => day && pauseSheet.open(day.rows, row)}
				onPauseTimer={
					timer && !paused && !forgotten ? (kind: PauseKind) => pauseNow(timer, kind) : null
				}
				pause={
					timer && paused
						? {
								label: openPause
									? `${pauseName(timer)} sedan ${clockOf(timer.start)}`
									: `Paus till ${clockOf(timer.start)}`,
								shown: openPause
									? elapsedLabel(timer.start, now)
									: beforePause?.time.kind === 'interval'
										? elapsedLabel(beforePause.time.start, beforePause.time.end)
										: '0 min',
								counting: openPause,
								arc: pauseArc,
								online,
								// Not before where the pause began, which a press in the timer's first minute puts ahead.
								onResume: () =>
									write(() =>
										moveTimerStart(
											db,
											uid,
											timer,
											Math.max(Date.now(), timer.pausedSince ?? 0),
											currentBreak,
											timerMark
										)
									),
								onChange: () => setPausing('change')
							}
						: null
				}
				onDelete={radera.ask}
				sheet={
					radera.dialog ??
					(timer && pausing === 'change' && paused ? (
						<AndraPaus
							key={`andra-${timer.start}`}
							timer={timer}
							before={beforePause}
							from={pauseFrom}
							now={now}
							code={code}
							online={online}
							onSave={(from, until) =>
								write(() =>
									savePause(
										db,
										uid,
										timer,
										beforePause,
										from,
										until,
										reports ?? [],
										currentBreak,
										timerMark
									)
								)
							}
							onDelete={
								pauseSplit(timer, entries ?? [])
									? () => radera.ask({ kind: 'timerPause' })
									: undefined
							}
							onClose={() => setPausing(null)}
						/>
					) : timer && pausing && pausing !== 'change' && !paused ? (
						<PausArk
							key={`${pausing}-${timer.start}`}
							kind={pausing}
							start={now}
							subtitle={`Räknas av från ${code || 'timern'}. Timern fortsätter själv när pausen är slut.`}
							parse={(start, minutes) => parsePause(start, minutes, timer, now)}
							onSave={(pause) => {
								if (blocked(timer, pause.from)) return;
								const kind = pausing;
								const marked =
									dateOf(pause.from) === today ? markedDay(todays, pauses, today, null) : null;
								write(() => pauseTimer(db, uid, timer, pause, kind, reports ?? [], marked));
							}}
							onClose={() => setPausing(null)}
						/>
					) : timer && moving === timer.start ? (
						<AndraStart
							timer={timer}
							now={now}
							name={names ? [names.assignment, names.code].filter(Boolean).join(' · ') : ''}
							suggestion={suggestStart(timer, entries ?? [])}
							entries={entries ?? []}
							online={online}
							onSave={(start) => write(() => moveTimerStart(db, uid, timer, start))}
							onClose={() => setMoving(null)}
						/>
					) : (
						(intervalSheet.sheet ?? pauseSheet.sheet ?? addPause.sheet)
					))
				}
				forgotten={
					timer && asking
						? openPause
							? {
									name: pauseName(timer),
									pause: true,
									suggestion: Math.min(
										timer.start + DEFAULT_PAUSE[timer.pauseKind ?? 'lunch'] * MINUTE,
										now
									),
									workday,
									// The rules move a start at most a day back; a pause older than that only
									// empties the timer, and the work before it is already saved.
									onStop: (end) =>
										write(() =>
											end > Date.now() - DAY + MINUTE
												? moveTimerStart(db, uid, timer, end, currentBreak, timerMark)
												: stopPausedTimer(db, uid, timer, end, currentBreak, timerMark)
										),
									onDismiss: () => setDismissed(timer.start)
								}
							: {
									name: names ? [names.assignment, names.code].filter(Boolean).join(' · ') : '',
									suggestion: timerAssignment
										? suggestTimerEnd(timer, timerAssignment, now)
										: Math.min(timer.start + workday * MINUTE, now),
									workday,
									onStop: (end) => stopAt(timer, end),
									onDismiss: () => setDismissed(timer.start)
								}
						: null
				}
			/>
		)
	};
}

/** What going home sick did: "Timern stoppad, 5 h sjuk". */
const sickNotice = ({ sick }: SickStop): string => {
	const minutes = sick.reduce(
		(sum, e) => sum + (e.time.kind === 'duration' ? e.time.minutes : 0),
		0
	);
	return minutes > 0
		? `Timern stoppad, ${minutesLabel(minutes)} sjuk`
		: 'Timern stoppad. Inget kvar av dagens norm';
};

/** The running timer's code and assignment, also when the code is archived or the assignment ended. */
const timerNames = (
	assignments: readonly Assignment[],
	codes: Readonly<Record<Id, readonly TimeCode[]>>,
	timer: Timer
): { code: string; assignment: string } => {
	const codeId = timer.subject.kind === 'code' ? timer.subject.codeId : '';
	return {
		assignment: assignments.find((a) => a.id === timer.assignmentId)?.name ?? '',
		code: (codes[timer.assignmentId] ?? []).find((c) => c.id === codeId)?.name ?? ''
	};
};
