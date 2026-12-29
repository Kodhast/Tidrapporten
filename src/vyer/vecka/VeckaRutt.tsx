// Connects the week and its reports to Firestore (issue 20). VeckaRutt shows the week; RapportRutt
// one receiver's report and its transcript. Both report routes render RapportRutt in the same
// place, so the changes made to a suggestion stay while going to the transcript and back. They are
// kept on the device until the report is sent: a draft is not stored, so that it cannot go stale
// when the week's time changes.
import { Notice, TopBar } from '@kodhast/web-ui-react';
import type { Firestore } from 'firebase/firestore';
import { useEffect, useState } from 'react';
import { watchBreaksIn, watchEntriesIn } from '../../data/dag.ts';
import { saveDraft } from '../../data/periodrapporter.ts';
import { unlockReport } from '../../data/reports.ts';
import { watchTimer } from '../../data/timer.ts';
import { absenceCountings } from '../../domain/flex.ts';
import { usesReceivers } from '../../domain/mottagare.ts';
import { draftReport, periodReportId } from '../../domain/periodforslag.ts';
import {
	endedCount,
	openSince,
	pendingPeriod,
	pendingTitle,
	periodLine,
	receiverPeriods,
	reconcileDays,
	reportTitle,
	workedIn
} from '../../domain/rapportera.ts';
import type { Span } from '../../domain/rapportperiod.ts';
import { withSickLeaves } from '../../domain/sjukskrivning.ts';
import { addDays, dateOf, daysOfWeek, isoWeekOf } from '../../domain/tid.ts';
import type {
	Break,
	Entry,
	Id,
	IsoDate,
	IsoWeek,
	LegacyReportLine,
	Receiver,
	SuggestionMode,
	Timer
} from '../../domain/types.ts';
import {
	changeWeek,
	codeName,
	editableLines,
	listNames,
	mappedFrom,
	otherWeek,
	sentLabel,
	storedLines,
	subjectName,
	weekLabel,
	workdaysOf
} from '../../domain/vecka.ts';
import { checksPreviousWeek } from '../../domain/sammanfattning.ts';
import { suggestWeek } from '../../domain/veckoforslag.ts';
import { OfflineIcon, WarningIcon } from '../ikoner';
import { useNow, usePeriodData } from '../lyssnare.ts';
import { PeriodArk } from '../rapportera/PeriodArk';
import { goBackTo, href, replaceRoute, type Route } from '../rutter.ts';
import { AvskriftVy } from './AvskriftVy';
import { sendReceiverWeek } from './skicka.ts';
import { PeriodVeckaVy } from './PeriodVeckaVy';
import { RapportVy } from './RapportVy';
import { useVecka } from './useVecka';
import { VeckaVy } from './VeckaVy';

export interface VeckaRuttProps {
	db: Firestore;
	uid: Id;
	/** Null: the current week. */
	week: IsoWeek | null;
}

export function VeckaRutt({ db, uid, week }: VeckaRuttProps) {
	const now = useNow();
	const today = dateOf(now);
	const current = isoWeekOf(today);
	const [periodsFailed, setPeriodsFailed] = useState(false);
	const periods = usePeriodData(db, uid, () => setPeriodsFailed(true));
	// An account with receivers on the top level reports per period (ADR 0024).
	const moved = periods !== null && usesReceivers(periods.receivers);
	// The tab on Monday and Tuesday looks at the week before first, and stays there while it has a
	// report that is not sent (issue 141). With periods the tab's card says what waits instead.
	const [previousDone, setPreviousDone] = useState(false);
	const looking = week === null && !moved && checksPreviousWeek(today) && !previousDone;
	const shown = week ?? (looking ? otherWeek(current, -1) : current);
	const data = useVecka(db, uid, shown, now);
	const since = moved ? openSince(periods.receivers, periods.reports, today) : null;
	const extras = usePeriodWeek(db, uid, moved ? shown : null, since, today);
	// The period the sheet changes the end of.
	const [changing, setChanging] = useState<(Span & { receiver: Receiver }) | null>(null);
	const [problem, setProblem] = useState(false);
	const previousSent = looking && data.view !== null && data.view.toSend === 0;
	// Set while rendering, as React allows for state that follows other state.
	if (previousSent) setPreviousDone(true);
	const label = weekLabel(shown, today);
	const onWeek = (step: -1 | 1) => replaceRoute({ view: 'vecka', week: otherWeek(shown, step) });
	if (!moved || !periods) {
		return (
			<VeckaVy
				week={shown}
				label={label}
				// Until the receivers are known the week waits; when they cannot be read it shows as before.
				view={previousSent || (periods === null && !periodsFailed) ? null : data.view}
				failed={data.failed}
				onWeek={onWeek}
			/>
		);
	}

	const dates = daysOfWeek(shown);
	const span = { from: dates[0]!, to: dates[6]! };
	// Which periods have time, and so wait for a report; null until the entries have come.
	const worked =
		extras.openEntries &&
		data.sickLeaves &&
		workedIn(
			data.assignments,
			withSickLeaves(
				extras.openEntries,
				data.sickLeaves,
				{ assignments: data.assignments, freeDays: data.freeDays },
				today,
				since ?? today
			)
		);
	const pending = worked && pendingPeriod(periods.receivers, periods.reports, today, worked);
	const stored = (period: Span & { receiver: Receiver }) =>
		periods.reports.find(
			(r) => r.id === periodReportId(period.receiver.id, period.from) && r.status === 'draft'
		) ?? null;
	return (
		<PeriodVeckaVy
			label={label}
			onWeek={onWeek}
			failed={data.failed || periodsFailed || extras.failed}
			figures={data.view && { actual: data.view.actual, norm: data.view.norm }}
			pending={
				pending && {
					title: pendingTitle(pending, today),
					action: reportTitle(pending, today),
					detail: `Till ${pending.receiver.name}. Stäm av dagarna och gå igenom rapporten.`,
					href: href({ view: 'rapportera', receiverId: pending.receiver.id, from: pending.from }),
					onChange: () => setChanging(pending)
				}
			}
			toReport={worked ? endedCount(periods.receivers, periods.reports, today, worked) : 0}
			periods={
				worked &&
				receiverPeriods(periods.receivers, periods.reports, span, today, worked).map((period) => ({
					period,
					line: periodLine(period, today, sentLabel)
				}))
			}
			days={
				data.view && extras.breaks && extras.timer !== undefined
					? reconcileDays({
							dates,
							assignments: data.view.perAssignment.map((a) => a.assignment),
							entries: data.entries,
							breaks: extras.breaks,
							freeDays: data.freeDays,
							countings: absenceCountings(data.absenceTypes),
							timerStart: extras.timer?.start ?? null,
							today
						})
					: null
			}
		>
			{problem && (
				<Notice
					tone="ton-fel"
					icon={<WarningIcon />}
					title="Det gick inte att ändra perioden"
					detail="Inget har ändrats. Försök igen."
				/>
			)}
			{changing && (
				<PeriodArk
					receiverName={changing.receiver.name}
					from={changing.from}
					to={changing.to}
					breakAtMonthEnd={changing.receiver.breakAtMonthEnd}
					today={today}
					onClose={() => setChanging(null)}
					onSave={(to) => {
						const draft = stored(changing);
						setChanging(null);
						setProblem(false);
						if (to === changing.to) return;
						// A plain write, kept offline and synced later.
						saveDraft(
							db,
							uid,
							draftReport(
								changing.receiver,
								changing.from,
								to,
								draft?.mode ?? changing.receiver.suggestionMode,
								draft?.overrides ?? []
							),
							draft !== null
						).catch(() => setProblem(true));
					}}
				/>
			)}
		</PeriodVeckaVy>
	);
}

/**
 * What the week needs beside `useVecka` when the account reports per period: the week's pauses and
 * the timer, for the days that need looking over. Follows nothing for a null week.
 */
function usePeriodWeek(
	db: Firestore,
	uid: Id,
	week: IsoWeek | null,
	since: IsoDate | null,
	today: IsoDate
) {
	const [breaks, setBreaks] = useState<{ week: IsoWeek; value: Break[] } | null>(null);
	const [timer, setTimer] = useState<Timer | null | undefined>(undefined);
	const [failed, setFailed] = useState(false);
	// The entries of the periods that are not closed, which say what waits for a report.
	const [open, setOpen] = useState<{ key: string; value: Entry[] } | null>(null);
	const key = `${since}_${today}`;
	useEffect(() => {
		if (since === null) return;
		return watchEntriesIn(
			db,
			uid,
			since,
			addDays(today, 1),
			(value) => setOpen({ key, value }),
			() => setFailed(true)
		);
		// `key` holds `since` and `today`.
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [db, uid, key]);
	useEffect(() => {
		if (week === null) return;
		const dates = daysOfWeek(week);
		return watchBreaksIn(
			db,
			uid,
			dates[0]!,
			dates[6]!,
			(value) => setBreaks({ week, value }),
			() => setFailed(true)
		);
	}, [db, uid, week]);
	const wanted = week !== null;
	useEffect(() => {
		if (!wanted) return;
		return watchTimer(db, uid, setTimer, () => setTimer(null));
	}, [db, uid, wanted]);
	return {
		breaks: breaks?.week === week ? breaks.value : null,
		timer,
		failed,
		openEntries: since !== null && open?.key === key ? open.value : null
	};
}

export interface RapportRuttProps {
	db: Firestore;
	uid: Id;
	week: IsoWeek;
	assignmentId: Id;
	receiverId: Id;
	transcript: boolean;
	online: boolean;
}

export function RapportRutt(props: RapportRuttProps) {
	const { db, uid, week, assignmentId, receiverId, online } = props;
	const now = useNow();
	const data = useVecka(db, uid, week, now);
	// The mode chosen here, and the lines once changed; null follows the suggestion or the
	// unlocked report.
	const [mode, setMode] = useState<SuggestionMode | null>(null);
	const [edits, setEdits] = useState<LegacyReportLine[] | null>(null);
	const [busy, setBusy] = useState(false);
	const [problem, setProblem] = useState<'send' | 'unlock' | null>(null);

	const weekRoute: Route = { view: 'vecka', week };
	const a = data.view?.perAssignment.find((x) => x.assignment.id === assignmentId);
	const r = a?.receivers.find((x) => x.receiver.id === receiverId);
	if (!data.view || !a || !r) {
		return (
			<>
				<TopBar title="Rapporten" onBack={() => goBackTo(weekRoute)} />
				<div className="innehall">
					{data.view && <p className="kh-text-body">Rapporten finns inte.</p>}
				</div>
			</>
		);
	}

	const { assignment, days } = a;
	const { receiver, report } = r;
	const codes = data.codes[assignment.id] ?? [];
	const chosen = mode ?? (report?.status === 'unlocked' ? report.mode : receiver.suggestionMode);
	const base =
		report?.status === 'unlocked' && mode === null
			? report.lines
			: suggestWeek({ assignment, receiver, week, days, freeDays: data.freeDays, mode: chosen })
					.lines;
	const lines = edits ?? editableLines(receiver, base);
	const sent = report?.status === 'sent';
	const name = (line: LegacyReportLine) => codeName(receiver, report, line.receiverCodeId);

	const save = (action: 'send' | 'unlock', write: () => Promise<void>) => {
		setBusy(true);
		setProblem(null);
		write()
			.catch(() => setProblem(action))
			.finally(() => setBusy(false));
	};
	const notices = (
		<>
			{!online && (
				<Notice
					tone="ton-las"
					icon={<OfflineIcon />}
					title="Ingen anslutning"
					detail="Rapporten kan markeras som skickad eller låsas upp när nätet är tillbaka."
				/>
			)}
			{problem && (
				<Notice
					tone="ton-fel"
					icon={<WarningIcon />}
					title={problem === 'send' ? 'Det gick inte att skicka' : 'Det gick inte att låsa upp'}
					detail="Inget har ändrats. Försök igen."
				/>
			)}
			{report?.status === 'unlocked' && (
				<Notice
					tone="ton-varning"
					icon={<WarningIcon />}
					title="Upplåst"
					detail="Ändringarna loggas när rapporten markeras som skickad igen."
				/>
			)}
		</>
	);

	const title = `${receiver.name} · vecka ${Number(week.slice(6))}`;
	if (props.transcript || sent) {
		const shownLines = storedLines(sent ? report.lines : lines);
		return (
			<AvskriftVy
				title={sent ? title : `Avskrift · ${receiver.name}`}
				back={
					sent ? weekRoute : { view: 'rapport', week, assignmentId, receiverId, transcript: false }
				}
				rows={shownLines.map((line) => ({ line, name: name(line) }))}
				sentAt={sent ? (report.snapshot?.sentAt ?? 0) : null}
				online={online}
				busy={busy}
				notices={notices}
				onSend={() => save('send', () => sendReceiverWeek(db, uid, week, a, r, chosen, lines, now))}
				onUnlock={(reason) =>
					save('unlock', async () => {
						await unlockReport(db, uid, report!, reason);
						setMode(null);
						setEdits(null);
						replaceRoute({ view: 'rapport', week, assignmentId, receiverId, transcript: false });
					})
				}
			/>
		);
	}

	const first = a.receivers[0];
	const workdays = workdaysOf(assignment, week, data.freeDays);
	return (
		<RapportVy
			title={title}
			back={weekRoute}
			receiverName={receiver.name}
			assignmentName={assignment.name}
			mode={chosen}
			onMode={(m) => {
				setMode(m);
				setEdits(null);
			}}
			rows={lines.map((line) => ({
				line,
				name: name(line),
				from: (() => {
					const names = mappedFrom(receiver, line.receiverCodeId, codes, data.absenceTypes);
					return names.length > 0 ? `Från ${listNames(names)}` : '';
				})()
			}))}
			onChange={(line, minutes) =>
				setEdits(
					lines.map((l) =>
						l.receiverCodeId === line.receiverCodeId ? changeWeek(l, minutes, workdays) : l
					)
				)
			}
			actual={a.actual}
			norm={a.norm}
			first={
				first && first.receiver.id !== receiverId
					? { name: first.receiver.name, minutes: first.minutes }
					: null
			}
			unmapped={r.unmapped.map((id) => subjectName(id, codes, data.absenceTypes))}
			transcriptHref={href({ view: 'rapport', week, assignmentId, receiverId, transcript: true })}
			notices={notices}
		/>
	);
}
