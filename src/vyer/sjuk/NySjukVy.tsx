// A new sick leave (mockup "Ny sjukskrivning", issue 187): its days, its grade and the sick time
// per weekday.
import { Button, SegmentedChoice, TextField, TopBar } from '@kodhast/web-ui-react';
import { useState, type ReactNode } from 'react';
import { evenSchedule, spanProblem, type SickLeaveScope } from '../../domain/sjukskrivning.ts';
import type { IsoDate, Minutes, SickLeave } from '../../domain/types.ts';
import { StegFalt, WHOLE, type Schedule } from './StegFalt';

/** An employer's assignments together, or an assignment without an employer. */
export interface ScopeChoice {
	key: string;
	name: string;
	scope: SickLeaveScope;
}

export interface NySjukVyProps {
	from: IsoDate;
	/** Those that can be chosen for a leave from the day. */
	scopes: (from: IsoDate) => readonly ScopeChoice[];
	/** An ordinary workday's norm over the scope's assignments on the date. */
	dayNorm: (scope: SickLeaveScope, date: IsoDate) => Minutes;
	/** The other leaves, which may not share a day with this one. */
	leaves: readonly SickLeave[];
	canSave: boolean;
	pending: boolean;
	notices: ReactNode;
	onSave: (leave: Omit<SickLeave, 'id' | 'absenceTypeId' | 'lastChangeId'>) => void;
	onBack: () => void;
	sheet: ReactNode;
}

export function NySjukVy(props: NySjukVyProps) {
	const [from, setFrom] = useState<string>(props.from);
	const [to, setTo] = useState('');
	const [scopeKey, setScopeKey] = useState<string | null>(null);
	const scopes = props.scopes(from || props.from);
	const choice = scopes.find((s) => s.key === scopeKey) ?? scopes[0];
	const dayNorm = choice && from ? props.dayNorm(choice.scope, from) : 0;
	// A schedule holds for the employer it was made for, and its hours for that length of day: on
	// another the grade fills the days anew. A date typed halfway may have no employer or norm at
	// all, and then nothing is lost.
	const [made, setMade] = useState<{ key: string; dayNorm: Minutes; schedule: Schedule } | null>(
		null
	);
	const schedule =
		!made || made.key !== choice?.key
			? WHOLE
			: made.dayNorm === dayNorm
				? made.schedule
				: {
						percent: made.schedule.percent,
						weekdays: evenSchedule(made.schedule.percent, dayNorm)
					};
	const leave = choice && {
		...choice.scope,
		from,
		to: to || null,
		steps: [{ from, ...schedule }],
		exceptDates: []
	};
	const problem = leave ? spanProblem(leave, props.leaves) : null;
	const nothing = schedule.weekdays.every((m) => m === 0);
	return (
		<>
			<TopBar title="Ny sjukskrivning" onBack={props.onBack} />
			<div className="innehall">
				{props.notices}
				<div className="falt-par">
					<TextField
						label="Från och med"
						type="date"
						value={from}
						onChange={setFrom}
						errorMessage={problem?.field === 'from' ? problem.message : undefined}
					/>
					<TextField
						label="Till och med"
						type="date"
						value={to}
						onChange={setTo}
						description={to ? undefined : 'Tills vidare'}
						errorMessage={problem?.field === 'to' ? problem.message : undefined}
					/>
				</div>
				{scopes.length > 1 && (
					<section className="sektion">
						<span className="kh-text-caption dampad" id="arbetsgivare-rubrik">
							SJUK FRÅN
						</span>
						<SegmentedChoice
							aria-labelledby="arbetsgivare-rubrik"
							options={scopes.map((s) => ({ value: s.key, label: s.name }))}
							value={choice!.key}
							onChange={setScopeKey}
						/>
					</section>
				)}
				{choice && dayNorm > 0 ? (
					<StegFalt
						value={schedule}
						dayNorm={dayNorm}
						onChange={(value) => setMade({ key: choice.key, dayNorm, schedule: value })}
					/>
				) : (
					<p className="kh-text-body">
						{from
							? 'Inget uppdrag med omfattning den dagen. Välj en annan dag.'
							: 'Ange från vilken dag.'}
					</p>
				)}
				<Button
					variant="primary"
					block
					isDisabled={!props.canSave || dayNorm === 0 || problem !== null || nothing}
					isPending={props.pending}
					onPress={() => leave && props.onSave(leave)}
				>
					Spara
				</Button>
			</div>
			{props.sheet}
		</>
	);
}
