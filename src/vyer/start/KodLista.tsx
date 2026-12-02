// The list where the timer's code is chosen: a sheet with a row per code, per assignment. Not drawn
// in the mockup (issue 18); made only of web-ui-react's parts. On a running timer the change can
// take effect from an earlier clock time (issue 117, mockup "Byt tidkod från ett klockslag").
import { BottomSheet, Row, TimeField } from '@kodhast/web-ui-react';
import { useState } from 'react';
import { ACTUAL_TIME_STEP } from '../../domain/dag.ts';
import { clockOf } from '../../domain/tid.ts';
import { parseSwitch, type CodeChoice, type CodeGroup } from '../../domain/timer.ts';
import type { Timer, UtcMillis } from '../../domain/types.ts';

export interface KodListaProps {
	isOpen: boolean;
	onOpenChange: (open: boolean) => void;
	groups: readonly CodeGroup[];
	/** The code the timer runs on, or would start with. */
	current: CodeChoice | null;
	/** Whether the timer runs: a choice then changes its code. */
	running: boolean;
	/** The running timer when its code can change from an earlier time; null otherwise. */
	backdatable?: Timer | null;
	now: UtcMillis;
	/** The choice, and the time it takes effect from when that is not now. */
	onChoose: (choice: CodeChoice, from: UtcMillis | null) => void;
}

export function KodLista({
	isOpen,
	onOpenChange,
	groups,
	current,
	running,
	backdatable = null,
	now,
	onChoose
}: KodListaProps) {
	// Untouched, the change is from now, whenever the row is pressed.
	const [from, setFrom] = useState<string | null>(null);
	const parsed = backdatable && from !== null ? parseSwitch(from, backdatable, now) : null;
	const error = parsed && 'error' in parsed ? parsed.error : undefined;
	const close = (open: boolean) => {
		if (!open) setFrom(null);
		onOpenChange(open);
	};
	return (
		<BottomSheet
			isOpen={isOpen}
			onOpenChange={close}
			title="Välj tidkod"
			subtitle={running ? 'Timern fortsätter med den nya koden.' : 'Timern startar med den.'}
		>
			{backdatable && (
				<TimeField
					label="Från"
					step={ACTUAL_TIME_STEP}
					value={from ?? clockOf(now)}
					onChange={setFrom}
					description="Nu, eller tidigare om bytet redan skett."
					errorMessage={error}
				/>
			)}
			<div className="kh-cards">
				{groups.map(({ assignment, codes }) => (
					<section key={assignment.id} className="sektion">
						{groups.length > 1 && <h3 className="kh-text-section-title">{assignment.name}</h3>}
						<div className="kh-card radlista">
							{codes.map((code) => {
								const chosen =
									current?.assignmentId === assignment.id && current.codeId === code.id;
								return (
									<Row
										key={code.id}
										title={code.name}
										subtitle={groups.length > 1 ? undefined : assignment.name}
										trailing={
											chosen ? (
												<span className="kh-text-item-subtitle dampad">Vald</span>
											) : undefined
										}
										onPress={() => {
											if (error) return;
											close(false);
											if (!chosen) {
												onChoose(
													{ assignmentId: assignment.id, codeId: code.id },
													parsed && 'at' in parsed ? parsed.at : null
												);
											}
										}}
									/>
								);
							})}
						</div>
					</section>
				))}
			</div>
		</BottomSheet>
	);
}
