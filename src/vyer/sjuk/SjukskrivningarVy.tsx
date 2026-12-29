// Every sick leave (mockup "Sjukskrivningar", issue 195), opened from Inställningar: the ongoing,
// those ahead and the ended ones, and the way to a new one, which can begin in the past.
import { Button, Notice, Pill, Row, TopBar } from '@kodhast/web-ui-react';
import {
	groupLeaves,
	leaveLength,
	leaveSpan,
	shownGrade,
	type LeaveGroups
} from '../../domain/sjuklista.ts';
import type { IsoDate, SickLeave } from '../../domain/types.ts';
import { WarningIcon } from '../ikoner';
import { OfflineNotice } from '../installningar/delar';
import { goBackTo, href } from '../rutter.ts';

export interface SjukskrivningarVyProps {
	leaves: readonly SickLeave[];
	/** The leaves could not be read: then none shown does not mean that there are none. */
	failed: boolean;
	today: IsoDate;
	/** The employer's or the assignment's name, when there are several to tell apart. */
	scopeName: (leave: SickLeave) => string | null;
	online: boolean;
}

const GROUPS: [keyof LeaveGroups, string][] = [
	['ongoing', 'PÅGÅR'],
	['upcoming', 'KOMMANDE'],
	['ended', 'AVSLUTADE']
];

export function SjukskrivningarVy({
	leaves,
	failed,
	today,
	scopeName,
	online
}: SjukskrivningarVyProps) {
	const groups = groupLeaves(leaves, today);
	return (
		<>
			<TopBar title="Sjukskrivningar" onBack={() => goBackTo({ view: 'installningar' })} />
			<div className="innehall">
				<OfflineNotice online={online} />
				{failed && (
					<Notice
						tone="ton-fel"
						icon={<WarningIcon />}
						title="Det gick inte att läsa sjukskrivningarna"
						detail="Kontrollera anslutningen och öppna vyn igen."
					/>
				)}
				{GROUPS.filter(([group]) => groups[group].length > 0).map(([group, title]) => (
					<section key={group} className="sektion">
						<h2 className="kh-text-caption dampad">{title}</h2>
						<div className="kh-card radlista">
							{groups[group].map((leave) => (
								<Row
									key={leave.id}
									href={href({ view: 'sjuk', id: leave.id })}
									title={leaveSpan(leave, today)}
									subtitle={[leaveLength(leave, today), scopeName(leave)]
										.filter(Boolean)
										.join(' · ')}
									trailing={<Pill>{`${shownGrade(leave, today)} %`}</Pill>}
									navigates
								/>
							))}
						</div>
					</section>
				))}
				{leaves.length === 0 && !failed && (
					<div className="kh-card radlista">
						<Row
							title="Inga sjukskrivningar än"
							subtitle="Lägg till en för flera sjukdagar i rad, helt eller delvis. Den kan börja bakåt i tiden."
						/>
					</div>
				)}
				<Button
					variant="primary"
					block
					isDisabled={!online || failed}
					onPress={() => {
						location.hash = href({ view: 'sjuk', id: null });
					}}
				>
					Lägg till sjukskrivning
				</Button>
			</div>
		</>
	);
}
