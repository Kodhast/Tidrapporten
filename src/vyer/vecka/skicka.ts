// Marks a receiver's report for a week as sent: from its transcript (issue 20) and from the week's
// summary (issue 141).
import type { Firestore } from 'firebase/firestore';
import { legacyReportId } from '../../data/dokument.ts';
import { sendReport } from '../../data/reports.ts';
import type {
	Id,
	IsoWeek,
	LegacyReportLine,
	SuggestionMode,
	UtcMillis
} from '../../domain/types.ts';
import { sentReport, type AssignmentWeek, type ReceiverWeek } from '../../domain/vecka.ts';

export const sendReceiverWeek = (
	db: Firestore,
	uid: Id,
	week: IsoWeek,
	a: AssignmentWeek,
	r: ReceiverWeek,
	mode: SuggestionMode,
	lines: readonly LegacyReportLine[],
	now: UtcMillis
): Promise<void> => {
	const { assignment } = a;
	const { receiver, report } = r;
	return sendReport(
		db,
		uid,
		sentReport(
			{
				id: legacyReportId(assignment.id, receiver.id, week),
				assignmentId: assignment.id,
				receiverId: receiver.id,
				week,
				mode,
				lines: [...lines],
				lastChangeId: report?.lastChangeId ?? null
			},
			assignment,
			receiver,
			a.actual,
			now,
			report?.snapshot ?? null
		),
		report
	);
};
