// A sick leave's grade and its sick time per weekday (mockup "Ny sjukskrivning", issue 187): a
// chosen grade fills the weekdays evenly, and each weekday can then be changed on its own.
import { FilterChips, Row, Stepper } from '@kodhast/web-ui-react';
import { minutesLabel } from '../../domain/dag.ts';
import { evenSchedule, weekShare } from '../../domain/sjukskrivning.ts';
import type { Minutes, SickLeaveStep } from '../../domain/types.ts';

const GRADES = [100, 75, 50, 25];
const DAYS = ['Måndag', 'Tisdag', 'Onsdag', 'Torsdag', 'Fredag'];
/**
 * A quarter a press, as grades give quarters: the stepper rounds its value and its top to whole
 * steps, so a longer one would show another time than the one saved. Held down it goes on.
 */
const STEP_HOURS = 0.25;

export type Schedule = Pick<SickLeaveStep, 'percent' | 'weekdays'>;

export const WHOLE: Schedule = { percent: 100, weekdays: [null, null, null, null, null] };

export interface StegFaltProps {
	value: Schedule;
	/** An ordinary workday's norm over the assignments the leave is on. */
	dayNorm: Minutes;
	onChange: (value: Schedule) => void;
}

export function StegFalt({ value, dayNorm, onChange }: StegFaltProps) {
	// The stepper's top is the whole day, rounded up to a quarter as the steps are.
	const max = Math.ceil(dayNorm / 15) / 4;
	const share = weekShare(value.weekdays, dayNorm);
	const set = (index: number, hours: number) =>
		onChange({
			...value,
			weekdays: value.weekdays.map((m, i) =>
				i !== index ? m : hours >= max ? null : Math.round(hours * 60)
			)
		});
	return (
		<>
			<section className="sektion">
				<span className="kh-text-caption dampad" id="grad-rubrik">
					GRAD
				</span>
				<FilterChips
					aria-labelledby="grad-rubrik"
					options={GRADES.map((g) => ({ value: String(g), label: `${g} %` }))}
					selected={[String(value.percent)]}
					onChange={(keys) => {
						// The chips allow several; a new press replaces the choice, and one on the chosen grade
						// fills the days evenly again.
						const pressed = Number(keys.find((k) => k !== String(value.percent)) ?? value.percent);
						onChange({ percent: pressed, weekdays: evenSchedule(pressed, dayNorm) });
					}}
				/>
			</section>
			<section className="sektion">
				<span className="kh-text-caption dampad">SJUKTID PER VECKODAG</span>
				<div className="kh-card radlista">
					{DAYS.map((day, i) => {
						const sick = Math.min(value.weekdays[i] ?? dayNorm, dayNorm);
						return (
							<Row
								key={day}
								title={day}
								subtitle={
									sick >= dayNorm ? 'Hel dag sjuk' : `Jobbar ${minutesLabel(dayNorm - sick)}`
								}
								trailing={
									<Stepper
										label={`sjuktid ${day.toLowerCase()}`}
										value={sick >= dayNorm ? max : sick / 60}
										onChange={(hours) => Number.isFinite(hours) && set(i, hours)}
										min={0}
										max={max}
										step={STEP_HOURS}
										formatOptions={{
											style: 'unit',
											unit: 'hour',
											unitDisplay: 'narrow',
											maximumFractionDigits: 2
										}}
									/>
								}
							/>
						);
					})}
				</div>
				<p className="kh-text-item-subtitle dampad">
					{`${minutesLabel(share.sick)} sjuk av ${minutesLabel(share.norm)} i veckan. Det är ${share.percent} %${
						share.percent === value.percent ? '' : `, inte ${value.percent} %`
					}.`}
				</p>
			</section>
		</>
	);
}
