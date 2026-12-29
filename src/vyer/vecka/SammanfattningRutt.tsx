// Connects the week's summary (issue 141) to Firestore: the week as the week view has it, every
// receiver's transcript, and the flex balance after the week, which needs every week's entries
// and reports as on the start page.
import { Notice } from '@kodhast/web-ui-react';
import type { Firestore } from 'firebase/firestore';
import { useEffect, useState } from 'react';
import { employerCodec } from '../../data/dokument.ts';
import { employersPath, watchCollection } from '../../data/installningar.ts';
import { watchEntries, watchReports } from '../../data/timer.ts';
import { absenceCountings } from '../../domain/flex.ts';
import { overview } from '../../domain/oversikt.ts';
import {
	balanceMoment,
	reportedMinutes,
	rowClipboardText,
	summaryAssignments,
	transcriptDays
} from '../../domain/sammanfattning.ts';
import { SICK_LEAVE_AHEAD, withSickLeaves } from '../../domain/sjukskrivning.ts';
import { addDays, dateOf, daysOfWeek } from '../../domain/tid.ts';
import type { Employer, Entry, Id, IsoWeek, LegacyReport } from '../../domain/types.ts';
import {
	codeName,
	editableLines,
	noReceiversText,
	storedLines,
	subjectName
} from '../../domain/vecka.ts';
import { OfflineIcon, WarningIcon } from '../ikoner';
import { useNow, usePeriodData } from '../lyssnare.ts';
import { href } from '../rutter.ts';
import type { AvskriftRow } from './AvskriftTabell';
import { SammanfattningVy, type SummaryAssignment, type SummaryCard } from './SammanfattningVy';
import { sendReceiverWeek } from './skicka.ts';
import { useVecka } from './useVecka';

export interface SammanfattningRuttProps {
	db: Firestore;
	uid: Id;
	week: IsoWeek;
	online: boolean;
}

/** How long "Kopierat" shows. */
const COPIED_MS = 3000;

export function SammanfattningRutt({ db, uid, week, online }: SammanfattningRuttProps) {
	const now = useNow();
	const data = useVecka(db, uid, week, now);
	const [entries, setEntries] = useState<Entry[] | null>(null);
	const [reports, setReports] = useState<LegacyReport[] | null>(null);
	const [employers, setEmployers] = useState<Employer[] | null>(null);
	const [sending, setSending] = useState<string | null>(null);
	const [problem, setProblem] = useState<'send' | 'copy' | null>(null);
	const [copied, setCopied] = useState<string | null>(null);
	// The balance counts every week, as on the start page; without it the figure waits.
	useEffect(() => watchEntries(db, uid, setEntries, () => undefined), [db, uid]);
	useEffect(() => watchReports(db, uid, setReports, () => undefined), [db, uid]);
	useEffect(() => watchCollection(db, uid, employersPath, employerCodec, setEmployers), [db, uid]);
	const periodData = usePeriodData(db, uid);
	useEffect(() => {
		if (copied === null) return;
		const timeout = setTimeout(() => setCopied(null), COPIED_MS);
		return () => clearTimeout(timeout);
	}, [copied]);

	const view = data.view;
	const balance =
		view && entries && data.sickLeaves && reports && employers && periodData
			? overview({
					scopedReceivers: periodData.receivers,
					periodReports: periodData.reports,
					assignments: data.assignments,
					employers,
					receivers: data.receivers,
					entries: withSickLeaves(
						entries,
						data.sickLeaves,
						{ assignments: data.assignments, freeDays: data.freeDays },
						// The balance takes off every sent period, also one after the week.
						[addDays(dateOf(now), SICK_LEAVE_AHEAD), daysOfWeek(week)[6]!].sort()[1]!
					),
					reports,
					freeDays: data.freeDays,
					countings: absenceCountings(data.absenceTypes),
					timer: null,
					now: balanceMoment(week, now)
				}).total
			: null;

	const shown = view ? summaryAssignments(view) : null;
	const assignments: SummaryAssignment[] | null =
		shown?.map((a) => {
			const codes = data.codes[a.assignment.id] ?? [];
			return {
				key: a.assignment.id,
				name: a.assignment.name,
				actual: a.actual,
				empty: noReceiversText(a.assignment),
				cards: a.receivers.map((r): SummaryCard => {
					const rows = storedLines(r.lines).map((line) => ({
						line,
						name: codeName(r.receiver, r.report, line.receiverCodeId)
					}));
					const status =
						r.report?.status === 'sent' || r.report?.status === 'unlocked'
							? r.report.status
							: 'open';
					return {
						key: `${a.assignment.id}_${r.receiver.id}`,
						assignmentId: a.assignment.id,
						receiverId: r.receiver.id,
						title: `${r.receiver.position} · ${r.receiver.name}`,
						reportHref: href({
							view: 'rapport',
							week,
							assignmentId: a.assignment.id,
							receiverId: r.receiver.id,
							transcript: status === 'sent'
						}),
						status,
						sentAt: r.report?.snapshot?.sentAt ?? null,
						rows,
						days: transcriptDays(rows.map((row) => row.line)),
						// A sent report is as it was sent: what is unmapped now does not change it.
						unmapped:
							status === 'sent'
								? []
								: r.unmapped.map((id) => subjectName(id, codes, data.absenceTypes))
					};
				})
			};
		}) ?? null;

	const send = (card: SummaryCard) => {
		const a = shown?.find((x) => x.assignment.id === card.assignmentId);
		const r = a?.receivers.find((x) => x.receiver.id === card.receiverId);
		if (!a || !r) return;
		const mode = r.report?.status === 'unlocked' ? r.report.mode : r.receiver.suggestionMode;
		setSending(card.key);
		setProblem(null);
		sendReceiverWeek(db, uid, week, a, r, mode, editableLines(r.receiver, r.lines), now)
			.catch(() => setProblem('send'))
			.finally(() => setSending(null));
	};

	const copyRow = (card: SummaryCard, row: AvskriftRow) => {
		setProblem(null);
		navigator.clipboard
			.writeText(rowClipboardText(row.line, card.days))
			.then(() => setCopied(`Kopierat: ${row.name}`))
			.catch(() => setProblem('copy'));
	};

	return (
		<SammanfattningVy
			title={`Sammanfattning · vecka ${Number(week.slice(6))}`}
			back={{ view: 'vecka', week }}
			figures={
				view && {
					actual: view.actual,
					reported: reportedMinutes(view),
					flex: view.flex,
					balance
				}
			}
			assignments={assignments}
			online={online}
			sending={sending}
			onSend={send}
			onCopyRow={copyRow}
			copied={copied}
			notices={
				<>
					{!online && (
						<Notice
							tone="ton-las"
							icon={<OfflineIcon />}
							title="Ingen anslutning"
							detail="Rapporterna kan markeras som skickade när nätet är tillbaka."
						/>
					)}
					{data.failed && (
						<Notice
							tone="ton-fel"
							icon={<WarningIcon />}
							title="Det gick inte att läsa veckan"
							detail="Det som visas är det senaste kända läget."
						/>
					)}
					{problem && (
						<Notice
							tone="ton-fel"
							icon={<WarningIcon />}
							title={problem === 'send' ? 'Det gick inte att skicka' : 'Det gick inte att kopiera'}
							detail={
								problem === 'send' ? 'Inget har ändrats. Försök igen.' : 'Skriv av raden i stället.'
							}
						/>
					)}
				</>
			}
		/>
	);
}
