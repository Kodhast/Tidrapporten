// Connects the basis for a week (issue 25) to Firestore: the week as the week view has it, and
// the week's change log, whose entry changes are read back as entries for the before → after. A
// row opens the day view's sheet (issue 102), which logs a change in a sent week.
import type { Firestore } from 'firebase/firestore';
import { useEffect, useMemo, useState } from 'react';
import { entryCodec } from '../../data/dokument.ts';
import { watchWeekChangeLog } from '../../data/reports.ts';
import { watchReportsFrom } from '../../data/timer.ts';
import { entryName } from '../../domain/dag.ts';
import { addDays, dateOf, daysOfWeek, isoWeekOf } from '../../domain/tid.ts';
import type { ChangeLogEntry, Entry, Id, IsoWeek, LegacyReport } from '../../domain/types.ts';
import { changeSubject } from '../../domain/underlag.ts';
import { otherWeek, weekLabel } from '../../domain/vecka.ts';
import { locksOf, useNow, usePeriodData } from '../lyssnare.ts';
import { useIntervallArk } from '../dag/useIntervallArk';
import { replaceRoute } from '../rutter.ts';
import { UnderlagVy, type Change } from './UnderlagVy';
import { useVecka } from './useVecka';

export interface UnderlagRuttProps {
	db: Firestore;
	uid: Id;
	week: IsoWeek;
	online: boolean;
}

const asEntry = (id: string, data: Record<string, unknown> | null): Entry | null =>
	data ? entryCodec.fromData(id, data) : null;

export function UnderlagRutt({ db, uid, week, online }: UnderlagRuttProps) {
	const now = useNow();
	const data = useVecka(db, uid, week, now);
	const [log, setLog] = useState<{ week: IsoWeek; value: ChangeLogEntry[] } | null>(null);
	const [logFailed, setLogFailed] = useState(false);
	useEffect(
		() =>
			watchWeekChangeLog(
				db,
				uid,
				week,
				(value) => setLog({ week, value }),
				() => setLogFailed(true)
			),
		[db, uid, week]
	);

	// From the week before: an interval over Sunday midnight touches the next week, and one from
	// Sunday evening the week before, and a change in either must be logged if that week is sent.
	const from = isoWeekOf(addDays(daysOfWeek(week)[0]!, -1));
	const [reports, setReports] = useState<{ week: IsoWeek; value: LegacyReport[] } | null>(null);
	useEffect(
		() =>
			watchReportsFrom(
				db,
				uid,
				from,
				(value) => setReports({ week: from, value }),
				() => setLogFailed(true)
			),
		[db, uid, from]
	);
	const periodData = usePeriodData(db, uid, () => setLogFailed(true));
	const loaded = data.view !== null;
	const weekReports = reports?.week === from ? reports.value : null;
	// The reports per week with the periods' locks (ADR 0024); null until all of it has come.
	const knownReports = useMemo(
		() =>
			// A period locks a day through the assignment, so the assignments must have come too.
			weekReports === null || periodData === null || !loaded
				? null
				: locksOf(weekReports, data.assignments, periodData),
		[weekReports, data.assignments, periodData, loaded]
	);
	// The week a save failed in, so that another week does not say it.
	const [saveFailed, setSaveFailed] = useState<IsoWeek | null>(null);
	const sheet = useIntervallArk({
		db,
		uid,
		assignments: data.assignments,
		codes: data.codes,
		absenceTypes: data.absenceTypes,
		entries: data.entries,
		reports: knownReports ?? [],
		online,
		write: (save) => {
			setSaveFailed(null);
			save().catch(() => setSaveFailed(week));
		}
	});

	const describe = (entry: Entry) =>
		entryName(entry, data.assignments, data.codes, data.absenceTypes);
	// A log entry for an entry is read back as entries, so that its times can be said.
	const changes: Change[] | null =
		log?.week === week
			? log.value.map((l) => {
					const id = l.path.split('/')[1] ?? l.id;
					return changeSubject(l.path) === 'entry'
						? { log: l, before: asEntry(id, l.before), after: asEntry(id, l.after) }
						: { log: l, before: null, after: null };
				})
			: null;

	return (
		<UnderlagVy
			week={week}
			label={weekLabel(week, dateOf(now))}
			view={data.view}
			entries={data.entries}
			changes={changes}
			failed={data.failed || logFailed}
			saveFailed={saveFailed === week}
			// Only with the reports known, so that a sent week asks for a reason.
			onOpen={knownReports ? (entry, date) => sheet.open(date, entry) : undefined}
			sheet={sheet.sheet}
			describe={describe}
			onWeek={(step) => replaceRoute({ view: 'underlag', week: otherWeek(week, step) })}
			onPrint={() => window.print()}
		/>
	);
}
