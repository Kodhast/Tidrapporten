// The list where the timer's code is chosen: a sheet with the most used codes first and then a
// row per code, per assignment, the internal ones among them (issue 148). Not drawn
// in the mockup (issue 18); made only of web-ui-react's parts. On a running timer the change can
// take effect from an earlier clock time (issue 117, mockup "Byt tidkod från ett klockslag").
import { BottomSheet, Button, Row, TimeField } from '@kodhast/web-ui-react';
import { useState } from 'react';
import { ACTUAL_TIME_STEP } from '../../domain/dag.ts';
import { clockOf } from '../../domain/tid.ts';
import { parseSwitch, type CodeChoice, type CodeGroup } from '../../domain/timer.ts';
import type { Assignment, TimeCode, Timer, UtcMillis } from '../../domain/types.ts';

export interface KodListaProps {
	isOpen: boolean;
	onOpenChange: (open: boolean) => void;
	groups: readonly CodeGroup[];
	/** The codes shown first, the most used; empty shows the whole list at once. */
	front?: readonly CodeChoice[];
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
	front = [],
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
	// The codes used most come first; the whole list is one press away (issue 148).
	const [all, setAll] = useState(false);
	const frontRows = front.flatMap((choice) => {
		const group = groups.find((g) => g.assignment.id === choice.assignmentId);
		const code = group?.codes.find((c) => c.id === choice.codeId);
		return group && code ? [{ assignment: group.assignment, code }] : [];
	});
	const showFront = frontRows.length > 0 && !all;
	const close = (open: boolean) => {
		if (!open) {
			setFrom(null);
			setAll(false);
		}
		onOpenChange(open);
	};
	const row = (assignment: Assignment, code: TimeCode, subtitle: string | undefined) => {
		const chosen = current?.assignmentId === assignment.id && current.codeId === code.id;
		return (
			<Row
				key={`${assignment.id}/${code.id}`}
				title={code.name}
				subtitle={subtitle}
				trailing={chosen ? <span className="kh-text-item-subtitle dampad">Vald</span> : undefined}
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
			{showFront ? (
				<>
					<section className="sektion">
						<h3 className="kh-text-section-title">Vanligast</h3>
						<div className="kh-card radlista">
							{frontRows.map(({ assignment, code }) => row(assignment, code, assignment.name))}
						</div>
					</section>
					<div>
						<Button variant="text" onPress={() => setAll(true)}>
							Alla tidkoder
						</Button>
					</div>
				</>
			) : (
				<div className="kh-cards">
					{groups.map(({ assignment, codes }) => (
						<section key={assignment.id} className="sektion">
							{groups.length > 1 && <h3 className="kh-text-section-title">{assignment.name}</h3>}
							<div className="kh-card radlista">
								{codes.map((code) =>
									row(assignment, code, groups.length > 1 ? undefined : assignment.name)
								)}
							</div>
						</section>
					))}
				</div>
			)}
		</BottomSheet>
	);
}
