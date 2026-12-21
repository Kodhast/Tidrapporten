// The sheet that gives a period another end (mockup "Ändra perioden", issue 149): the month's
// last day, the week's Sunday, or a number of days of the owner's own, at most two weeks.
import { BottomSheet, Button, Pill, Row, Stepper } from '@kodhast/web-ui-react';
import { useState } from 'react';
import { endChoices, shortDay } from '../../domain/rapportera.ts';
import { MAX_PERIOD_DAYS, spanLabel } from '../../domain/rapportperiod.ts';
import { addDays, daysBetween } from '../../domain/tid.ts';
import type { IsoDate } from '../../domain/types.ts';

export interface PeriodArkProps {
	receiverName: string;
	from: IsoDate;
	/** The end the period has now. */
	to: IsoDate;
	breakAtMonthEnd: boolean;
	today: IsoDate;
	onSave: (to: IsoDate) => void;
	onClose: () => void;
}

export function PeriodArk(props: PeriodArkProps) {
	const { from, today } = props;
	const [to, setTo] = useState(props.to);
	const days = daysBetween(from, to) + 1;
	return (
		<BottomSheet
			isOpen
			onOpenChange={(open) => !open && props.onClose()}
			title="Ändra perioden"
			subtitle={`${props.receiverName} · från ${shortDay(from).toLowerCase()}`}
			footer={
				<div className="ark-fot">
					<Button variant="text" onPress={props.onClose}>
						Avbryt
					</Button>
					<Button variant="primary" onPress={() => props.onSave(to)}>
						Spara
					</Button>
				</div>
			}
		>
			<div className="kh-card radlista">
				{endChoices(from, props.breakAtMonthEnd).map((choice) => (
					<Row
						key={choice.to}
						title={spanLabel(from, choice.to, today)}
						subtitle={choice.detail}
						tinted={choice.to === to}
						trailing={choice.to === to ? <Pill tone="ton-ok">Vald</Pill> : undefined}
						navigates={false}
						onPress={() => setTo(choice.to)}
					/>
				))}
			</div>
			<div className="ark-siffra">
				<Stepper
					label="Antal dagar"
					showLabel
					value={days}
					onChange={(n) =>
						setTo(
							addDays(
								from,
								Math.min(MAX_PERIOD_DAYS, Math.max(1, Number.isFinite(n) ? Math.round(n) : 1)) - 1
							)
						)
					}
					step={1}
					min={1}
					max={MAX_PERIOD_DAYS}
				/>
			</div>
			<p className="kh-text-item-subtitle dampad">
				{`Perioden blir ${spanLabel(from, to, today)}, till och med ${shortDay(to).toLowerCase()}. Högst ${MAX_PERIOD_DAYS} dagar.`}
			</p>
		</BottomSheet>
	);
}
