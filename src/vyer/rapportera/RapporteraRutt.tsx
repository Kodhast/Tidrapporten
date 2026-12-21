// Connects the guide for a period to Firestore (ADR 0024, issue 149). The cells changed by hand
// and the chosen mode are saved as a draft at once, so that the period looks the same on every
// device; the rest of the table follows the suggestion until the report is marked as sent.
import { Notice, TopBar } from '@kodhast/web-ui-react';
import type { Firestore } from 'firebase/firestore';
import { useEffect, useState } from 'react';
import { employerCodec } from '../../data/dokument.ts';
import { employersPath, watchCollection } from '../../data/installningar.ts';
import { PeriodTakenError, saveDraft, sendPeriodReport } from '../../data/periodrapporter.ts';
import { watchEntries, watchReports } from '../../data/timer.ts';
import { absenceCountings, timeByDay } from '../../domain/flex.ts';
import { flexLabel, overview } from '../../domain/oversikt.ts';
import { rowSources } from '../../domain/mottagare.ts';
import {
	draftReport,
	periodReport,
	scopeAssignments,
	sentReport,
	setOverride,
	suggestedMinutes,
	suggestPeriod
} from '../../domain/periodforslag.ts';
import {
	isWholeWeek,
	reconcileDays,
	reportedMinutes,
	reportTitle,
	rowClipboard,
	shortDay,
	tableGroups
} from '../../domain/rapportera.ts';
import { isClosed, openPeriods, periodDates, periodLabel } from '../../domain/rapportperiod.ts';
import { dateOf, isoWeekOf } from '../../domain/tid.ts';
import type {
	Employer,
	Entry,
	Id,
	IsoDate,
	LegacyReport,
	ReportOverride,
	SuggestionMode,
	UtcMillis
} from '../../domain/types.ts';
import { subjectName } from '../../domain/vecka.ts';
import { OfflineIcon, WarningIcon } from '../ikoner';
import { useNow, useReceivers } from '../lyssnare.ts';
import { goBackTo, href, type Route } from '../rutter.ts';
import { cellKey } from './PeriodTabell';
import { daysSubtitle, RapporteraVy, type GuideStep } from './RapporteraVy';
import { useRapportera, type PeriodData } from './useRapportera';

export interface RapporteraRuttProps {
	db: Firestore;
	uid: Id;
	receiverId: Id;
	from: IsoDate;
	online: boolean;
}

/** How long "Kopierat" shows. */
const COPIED_MS = 3000;

/**
 * The flex balance as it is now, as the start page counts it: every entry and report. Null until
 * they have come.
 */
function useBalance(
	db: Firestore,
	uid: Id,
	data: PeriodData | null,
	wanted: boolean,
	now: UtcMillis
) {
	const [entries, setEntries] = useState<Entry[] | null>(null);
	const [reports, setReports] = useState<LegacyReport[] | null>(null);
	const [employers, setEmployers] = useState<Employer[] | null>(null);
	useEffect(() => {
		if (!wanted) return;
		const stops = [
			watchEntries(db, uid, setEntries, () => undefined),
			watchReports(db, uid, setReports, () => undefined),
			watchCollection(db, uid, employersPath, employerCodec, setEmployers)
		];
		return () => stops.forEach((stop) => stop());
	}, [db, uid, wanted]);
	const ids = wanted && data ? data.assignments.map((a) => a.id) : [];
	const receivers = useReceivers(db, uid, ids);
	if (!data || !entries || !reports || !employers) return null;
	if (!ids.every((id) => receivers[id] !== undefined)) return null;
	return overview({
		scopedReceivers: data.receivers,
		periodReports: data.reports,
		assignments: data.assignments,
		employers,
		receivers,
		entries,
		reports,
		freeDays: data.freeDays,
		countings: absenceCountings(data.absenceTypes),
		timer: null,
		now
	}).total;
}

export function RapporteraRutt({ db, uid, receiverId, from, online }: RapporteraRuttProps) {
	const now = useNow();
	const today = dateOf(now);
	const { data, failed } = useRapportera(db, uid, receiverId, from);
	// The step the owner has gone to; a sent period opens on the last one.
	const [chosenStep, setStep] = useState<GuideStep | null>(null);
	const [busy, setBusy] = useState(false);
	const [problem, setProblem] = useState<'send' | 'taken' | 'draft' | 'copy' | null>(null);
	const [copied, setCopied] = useState<string | null>(null);
	useEffect(() => {
		if (copied === null) return;
		const timeout = setTimeout(() => setCopied(null), COPIED_MS);
		return () => clearTimeout(timeout);
	}, [copied]);

	const known = data !== null && data !== 'missing' ? data : null;
	const closed = known?.stored ? isClosed(known.stored) : false;
	const isEmployer = known?.receiver.scope.kind === 'employer';
	const balance = useBalance(db, uid, known, closed && isEmployer, now);

	const weekRoute: Route = { view: 'vecka', week: isoWeekOf(from) };
	const leave = () => goBackTo(weekRoute);
	const exists =
		known &&
		(closed ||
			(!known.receiver.archived &&
				openPeriods(known.receiver, known.reports, today).some((p) => p.from === from)));
	if (data === 'missing' || (known && !exists)) {
		return (
			<>
				<TopBar title="Rapportera" onBack={leave} />
				<div className="innehall">
					<p className="kh-text-body">Perioden finns inte.</p>
				</div>
			</>
		);
	}

	const notices = (
		<>
			{!online && (
				<Notice
					tone="ton-las"
					icon={<OfflineIcon />}
					title="Ingen anslutning"
					detail="Rapporten kan markeras som skickad när nätet är tillbaka."
				/>
			)}
			{failed && (
				<Notice
					tone="ton-fel"
					icon={<WarningIcon />}
					title="Det gick inte att läsa perioden"
					detail="Det som visas är det senaste kända läget."
				/>
			)}
			{problem && (
				<Notice
					tone="ton-fel"
					icon={<WarningIcon />}
					title={
						problem === 'taken'
							? 'Perioden är redan skickad till en del'
							: problem === 'send'
								? 'Det gick inte att skicka'
								: problem === 'draft'
									? 'Det gick inte att spara ändringen'
									: 'Det gick inte att kopiera'
					}
					detail={
						problem === 'taken'
							? 'En annan rapport till samma mottagare täcker någon av dagarna. Ändra perioden.'
							: problem === 'copy'
								? 'Skriv av raden i stället.'
								: 'Inget har ändrats. Försök igen.'
					}
				/>
			)}
		</>
	);

	if (!known) {
		return (
			<RapporteraVy
				title="Rapportera"
				subtitle=""
				receiverName="Mottagaren"
				step={0}
				onBack={leave}
				onStep={() => {}}
				onLeave={leave}
				days={null}
				unmapped={[]}
				figures={null}
				mode="fillNorm"
				onMode={() => {}}
				table={null}
				online={online}
				busy={false}
				onSend={() => {}}
				sentAt={null}
				status="open"
				copied={null}
				notices={notices}
				basisHref={null}
			/>
		);
	}

	const { receiver, stored, to } = known;
	const step: GuideStep = closed ? 2 : (chosenStep ?? 0);
	const dates = periodDates(from, to);
	const scope = scopeAssignments(receiver.scope, known.assignments);
	const countings = absenceCountings(known.absenceTypes);
	const mode: SuggestionMode = stored?.mode ?? receiver.suggestionMode;
	const overrides: readonly ReportOverride[] = stored && !closed ? stored.overrides : [];
	const suggestion = suggestPeriod({
		receiver,
		from,
		to,
		assignments: known.assignments,
		days: new Map(scope.map((a) => [a.id, timeByDay(a, known.entries, known.freeDays, countings)])),
		freeDays: known.freeDays,
		mode
	});
	// A sent report is as it was sent; an open one is the suggestion with the changed cells.
	const report =
		stored && closed
			? { lines: stored.lines, byAssignment: stored.byAssignment ?? {} }
			: periodReport(suggestion, receiver, overrides);
	const reported = reportedMinutes(report);
	const actual =
		stored && closed ? (stored.snapshot?.actualMinutes ?? suggestion.actual) : suggestion.actual;
	const sources = rowSources(receiver.scope, known.assignments, known.codes, known.absenceTypes);
	const customerName = (assignmentName: string) => {
		const assignment = scope.find((a) => a.name === assignmentName);
		const customer = known.customers.find((c) => c.id === assignment?.customerId);
		return customer ? `${assignmentName} · ${customer.name}` : assignmentName;
	};
	const groups = tableGroups(receiver, report, sources, customerName, stored?.snapshot?.rowNames);
	const allCodes = Object.values(known.codes).flat();
	// What has time in the period but no row in the receiver's report.
	const unmapped = closed
		? []
		: suggestion.unmapped.map((id) => subjectName(id, allCodes, known.absenceTypes));
	const draft = (next: { mode?: SuggestionMode; overrides?: readonly ReportOverride[] }) => {
		setProblem(null);
		saveDraft(
			db,
			uid,
			draftReport(receiver, from, to, next.mode ?? mode, next.overrides ?? overrides),
			stored !== null
		).catch(() => setProblem('draft'));
	};
	const send = () => {
		setBusy(true);
		setProblem(null);
		sendPeriodReport(
			db,
			uid,
			sentReport(draftReport(receiver, from, to, mode, overrides), receiver, suggestion, now),
			stored
		)
			.then(() => setStep(2))
			.catch((error: unknown) => setProblem(error instanceof PeriodTakenError ? 'taken' : 'send'))
			.finally(() => setBusy(false));
	};

	const label = periodLabel(from, to, today);
	const wholeWeek = isWholeWeek(from, to);
	const name = wholeWeek ? label.split(' · ')[0]! : label;
	return (
		<RapporteraVy
			title={
				step === 2
					? `${wholeWeek ? name : `Perioden ${name}`} är rapporterad`
					: reportTitle({ from, to }, today)
			}
			subtitle={wholeWeek ? label.split(' · ')[1]! : daysSubtitle(dates, receiver.name)}
			receiverName={receiver.name}
			step={step}
			onBack={() => (step === 1 ? setStep(0) : leave())}
			onStep={setStep}
			onLeave={leave}
			days={reconcileDays({
				dates,
				assignments: scope,
				entries: known.entries,
				breaks: known.breaks,
				freeDays: known.freeDays,
				countings,
				timerStart: known.timer?.start ?? null,
				today
			})}
			unmapped={unmapped}
			figures={{ actual, reported, flex: isEmployer ? actual - reported : null }}
			mode={mode}
			onMode={(next) => draft({ mode: next })}
			table={{
				dates,
				groups,
				withDay: !wholeWeek,
				today,
				// Read only once sent, also in the moment before the sent report has come back.
				...(closed || step === 2
					? {}
					: {
							changed: new Set(overrides.map((o) => cellKey(o.rowId, o.date))),
							suggested: (rowId: Id, date: IsoDate) => suggestedMinutes(suggestion, rowId, date),
							onChange: (rowId: Id, date: IsoDate, minutes: number) =>
								draft({ overrides: setOverride(overrides, suggestion, rowId, date, minutes) })
						}),
				onCopyRow: (row, days) => {
					setProblem(null);
					navigator.clipboard
						.writeText(rowClipboard(row.minutes, days))
						.then(() => setCopied(`Kopierat: ${row.name}`))
						.catch(() => setProblem('copy'));
				}
			}}
			online={online}
			busy={busy}
			onSend={send}
			sentAt={stored?.snapshot?.sentAt ?? null}
			status={stored?.status === 'unlocked' ? 'unlocked' : closed ? 'sent' : 'open'}
			balance={closed && isEmployer ? (balance === null ? '…' : flexLabel(balance)) : undefined}
			ongoingUntil={!closed && to > today ? shortDay(to).toLowerCase() : null}
			copied={copied}
			notices={notices}
			basisHref={wholeWeek ? href({ view: 'underlag', week: isoWeekOf(from) }) : null}
		/>
	);
}
