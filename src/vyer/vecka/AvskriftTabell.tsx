// The transcript's table (mockup "Avskrift", issue 20): the receiver's codes in their order with
// hours per day and sum. The week's summary (issue 141) shows it per receiver with a copy button
// on each code's row.
import { IconButton } from '@kodhast/web-ui-react';
import { formatHours } from '../../domain/installningar.ts';
import type { LegacyReportLine } from '../../domain/types.ts';
import { lineMinutes } from '../../domain/vecka.ts';
import { CopyIcon } from '../ikoner';

export interface AvskriftRow {
	line: LegacyReportLine;
	name: string;
}

export interface AvskriftTabellProps {
	rows: readonly AvskriftRow[];
	/** The days shown, Monday = 0 (`transcriptDays`). */
	days: readonly number[];
	/** Copies a row; without it the table has no copy column. */
	onCopyRow?: (row: AvskriftRow) => void;
}

const DAYS = ['Må', 'Ti', 'On', 'To', 'Fr', 'Lö', 'Sö'];

/** A cell's hours: `7,5`, or a dash for none. */
const cell = (minutes: number) => (minutes === 0 ? '–' : formatHours(minutes));

export function AvskriftTabell({ rows, days, onCopyRow }: AvskriftTabellProps) {
	const total = (day: number) => rows.reduce((sum, r) => sum + r.line.minutesPerDay[day]!, 0);
	return (
		<table className={onCopyRow ? 'avskrift avskrift--kopiera' : 'avskrift'}>
			<thead>
				<tr>
					<th scope="col">Kod</th>
					{days.map((d) => (
						<th key={d} scope="col">
							{DAYS[d]}
						</th>
					))}
					<th scope="col">Sum</th>
					{onCopyRow && <td />}
				</tr>
			</thead>
			<tbody>
				{rows.map((r) => (
					<tr key={r.line.receiverCodeId}>
						<th scope="row">{r.name}</th>
						{days.map((d) => (
							<td key={d}>{cell(r.line.minutesPerDay[d]!)}</td>
						))}
						<td>{cell(lineMinutes(r.line))}</td>
						{onCopyRow && (
							<td className="kopiera">
								<IconButton aria-label={`Kopiera ${r.name}`} onPress={() => onCopyRow(r)}>
									<CopyIcon />
								</IconButton>
							</td>
						)}
					</tr>
				))}
			</tbody>
			<tfoot>
				<tr>
					<th scope="row">Totalt</th>
					{days.map((d) => (
						<td key={d}>{cell(total(d))}</td>
					))}
					<td>{cell(rows.reduce((sum, r) => sum + lineMinutes(r.line), 0))}</td>
					{onCopyRow && <td />}
				</tr>
			</tfoot>
		</table>
	);
}
