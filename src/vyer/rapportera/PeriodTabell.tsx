// A receiver's report for a period as a table (mockup "Arbetsgivarens rapport", issue 149): the
// receiver's rows, in groups at the employer, with hours per day and sum. A figure can be pressed
// to change it, and a row copied. A period over several weeks is shown week by week.
import { BottomSheet, Button, IconButton, Stepper } from '@kodhast/web-ui-react';
import { useState } from 'react';
import { formatHours } from '../../domain/installningar.ts';
import {
	columnLabel,
	shortDay,
	tableWeeks,
	type TableGroup,
	type TableRow
} from '../../domain/rapportera.ts';
import { spanLabel } from '../../domain/rapportperiod.ts';
import type { Id, IsoDate, Minutes } from '../../domain/types.ts';
import { hoursLabel } from '../../domain/vecka.ts';
import { CopyIcon } from '../ikoner';

export interface PeriodTabellProps {
	/** The period's days. */
	dates: readonly IsoDate[];
	groups: readonly TableGroup[];
	/** The day of the month beside the weekday, for a period that is not a whole week. */
	withDay: boolean;
	today: IsoDate;
	/** The cells changed by hand, as `rowId|date`. */
	changed?: ReadonlySet<string>;
	/** The suggestion's minutes in a cell, shown in the sheet where a figure is changed. */
	suggested?: (rowId: Id, date: IsoDate) => Minutes;
	/** Sets a cell; without it the figures cannot be changed. */
	onChange?: (rowId: Id, date: IsoDate, minutes: Minutes) => void;
	/** Copies a row's hours for the days shown; without it the table has no copy column. */
	onCopyRow?: (row: TableRow, days: readonly number[]) => void;
}

/** A cell's hours: `7,5`, or a dash for none. */
const cell = (minutes: Minutes) => (minutes === 0 ? '–' : formatHours(minutes));

const sum = (minutes: readonly Minutes[], days: readonly number[]) =>
	days.reduce((total, i) => total + (minutes[i] ?? 0), 0);

export const cellKey = (rowId: Id, date: IsoDate) => `${rowId}|${date}`;

export function PeriodTabell(props: PeriodTabellProps) {
	const { dates, groups, withDay, onChange, onCopyRow } = props;
	const rows = groups.flatMap((g) => g.rows);
	const weeks = tableWeeks(
		dates,
		rows.map((r) => r.minutes)
	);
	const [editing, setEditing] = useState<{ row: TableRow; index: number; minutes: Minutes } | null>(
		null
	);
	const all = dates.map((_, i) => i);
	const columns = (days: readonly number[]) => days.length + 2 + (onCopyRow ? 1 : 0);

	return (
		<>
			{weeks.map(({ week, days, all: weekDays }) => (
				<div key={week} className="sektion">
					{weeks.length > 1 && (
						<h3 className="kh-text-caption dampad tabell-vecka">
							{`VECKA ${Number(week.slice(6))} · ${spanLabel(
								dates[weekDays[0]!]!,
								dates[weekDays.at(-1)!]!,
								props.today
							).toUpperCase()}`}
						</h3>
					)}
					<div className="kh-card avskrift-kort">
						<table className={onCopyRow ? 'avskrift avskrift--kopiera' : 'avskrift'}>
							<thead>
								<tr>
									<th scope="col">Rad</th>
									{days.map((i) => (
										<th key={i} scope="col">
											{columnLabel(dates[i]!, withDay)}
										</th>
									))}
									<th scope="col">Sum</th>
									{onCopyRow && <td />}
								</tr>
							</thead>
							<tbody>
								{groups.flatMap((group) => [
									...(group.title === ''
										? []
										: [
												<tr key={`grupp-${group.title}`} className="grupp">
													<th scope="colgroup" colSpan={columns(days)}>
														{group.title.toUpperCase()}
													</th>
												</tr>
											]),
									...group.rows.map((row) => (
										<tr key={row.rowId}>
											<th scope="row">{row.name}</th>
											{days.map((i) => {
												const minutes = row.minutes[i] ?? 0;
												const changed = props.changed?.has(cellKey(row.rowId, dates[i]!));
												return (
													<td key={i} className={changed ? 'andrad' : undefined}>
														{onChange ? (
															<button
																type="button"
																className="siffra"
																aria-label={`${row.name} ${shortDay(dates[i]!).toLowerCase()}: ${hoursLabel(minutes)}`}
																onClick={() => setEditing({ row, index: i, minutes })}
															>
																{cell(minutes)}
															</button>
														) : (
															cell(minutes)
														)}
													</td>
												);
											})}
											<td>{cell(sum(row.minutes, weekDays))}</td>
											{onCopyRow && (
												<td className="kopiera">
													<IconButton
														aria-label={`Kopiera ${row.name}`}
														onPress={() => onCopyRow(row, days)}
													>
														<CopyIcon />
													</IconButton>
												</td>
											)}
										</tr>
									))
								])}
							</tbody>
							<tfoot>
								<tr>
									<th scope="row">Totalt</th>
									{days.map((i) => (
										<td key={i}>{cell(rows.reduce((t, r) => t + (r.minutes[i] ?? 0), 0))}</td>
									))}
									<td>{cell(rows.reduce((t, r) => t + sum(r.minutes, weekDays), 0))}</td>
									{onCopyRow && <td />}
								</tr>
							</tfoot>
						</table>
					</div>
				</div>
			))}
			{weeks.length > 1 && (
				<p className="kh-text-item-title tabell-period">
					<span>Perioden</span>
					<span className="tabular">
						{hoursLabel(rows.reduce((t, r) => t + sum(r.minutes, all), 0))}
					</span>
				</p>
			)}
			{editing && onChange && (
				<BottomSheet
					isOpen
					onOpenChange={(open) => !open && setEditing(null)}
					title={editing.row.name}
					subtitle={shortDay(dates[editing.index]!)}
					footer={
						<div className="ark-fot">
							{props.suggested &&
							props.suggested(editing.row.rowId, dates[editing.index]!) !== editing.minutes ? (
								<Button
									variant="text"
									onPress={() =>
										setEditing({
											...editing,
											minutes: props.suggested!(editing.row.rowId, dates[editing.index]!)
										})
									}
								>
									Återställ
								</Button>
							) : (
								<span />
							)}
							<Button
								variant="primary"
								onPress={() => {
									onChange(editing.row.rowId, dates[editing.index]!, editing.minutes);
									setEditing(null);
								}}
							>
								Klar
							</Button>
						</div>
					}
				>
					<div className="ark-siffra">
						<Stepper
							label="Timmar"
							value={editing.minutes / 60}
							onChange={(hours) =>
								setEditing({
									...editing,
									minutes: Number.isFinite(hours) ? Math.round(hours * 60) : 0
								})
							}
							step={0.25}
							min={0}
							max={24}
							formatOptions={{ maximumFractionDigits: 2 }}
						/>
					</div>
					{props.suggested && (
						<p className="kh-text-item-subtitle dampad">
							{`Förslaget är ${hoursLabel(props.suggested(editing.row.rowId, dates[editing.index]!))}. Steg om en kvart.`}
						</p>
					)}
				</BottomSheet>
			)}
		</>
	);
}
