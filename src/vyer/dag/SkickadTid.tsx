// What a sheet shows when its change is in sent time (ADR 0012): that it is logged, or needs the
// network, and the field for the reason.
import { Notice, TextField } from '@kodhast/web-ui-react';
import { OfflineIcon, WarningIcon } from '../ikoner';

export function SkickadTid({
	online,
	reason,
	onReason
}: {
	online: boolean;
	reason: string;
	onReason: (reason: string) => void;
}) {
	return (
		<>
			<Notice
				tone="ton-las"
				icon={online ? <WarningIcon /> : <OfflineIcon />}
				title="Tiden är skickad"
				detail={
					online
						? 'Ändringen skrivs i ändringsloggen med skälet. Flexen ändras, rapporten inte.'
						: 'En ändring i skickad tid sparas bara med nät, så att den loggas.'
				}
			/>
			<TextField label="Skäl" value={reason} onChange={onReason} />
		</>
	);
}
