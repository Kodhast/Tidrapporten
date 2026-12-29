// The days of a period or a week with what needs looking over, each a link to the day: the
// guide's first step and the week tab. Every day is listed, days off with why they are off.
import { Chevron, Pill, Row } from '@kodhast/web-ui-react';
import { isIdleDay, reconcileText, shortDay, type ReconcileDay } from '../../domain/rapportera.ts';
import { href } from '../rutter.ts';

export function DagLista({ days }: { days: readonly ReconcileDay[] }) {
	return (
		<div className="kh-card radlista">
			{days.map((day) => (
				<Row
					key={day.date}
					title={
						isIdleDay(day) ? (
							<span className="dampad">{shortDay(day.date)}</span>
						) : (
							shortDay(day.date)
						)
					}
					subtitle={reconcileText(day)}
					trailing={day.issues.length > 0 ? <Pill tone="ton-varning">Se över</Pill> : <Chevron />}
					href={href({ view: 'dag', date: day.date })}
				/>
			))}
		</div>
	);
}
