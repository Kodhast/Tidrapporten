// Om Tidrapporten (issue 66): reached from the account menu, with a back arrow to Idag.
import { reloadApp } from '../laddaom';
import { Button, Card, Row, TopBar } from '@kodhast/web-ui-react';
import { APP_NAME, APP_VERSION, AppIcon, useKonto } from '../konto';
import { OLDER, shellReleaseUrl } from '../../firebase/skal';
import { goBackOrHome } from '../rutter.ts';

const SOURCE = 'https://github.com/Kodhast/Tidrapporten';

/** The shell's version as Om shows it (issue 177); one older than 0.4.0 does not say it. */
const shellSubtitle = (version: string) =>
	version === OLDER ? 'Äldre version' : `Version ${version}`;

export function OmVy() {
	const { update, shell } = useKonto();
	return (
		<>
			<TopBar title={`Om ${APP_NAME}`} onBack={goBackOrHome} />
			<div className="innehall">
				<div className="kh-cards">
					<Card>
						<div className="om">
							<AppIcon className="om-ikon" />
							<h2 className="kh-text-section-title">{APP_NAME}</h2>
							<p className="kh-text-item-subtitle dampad">{`Version ${APP_VERSION}`}</p>
							{update && (
								<Button variant="tonal" onPress={() => void reloadApp()}>
									{`Ladda om till ${update}`}
								</Button>
							)}
							<p className="kh-text-body">
								Faktisk tid med timer, veckorapporter per mottagare och flex, för en IT-konsult.
							</p>
						</div>
					</Card>
					{shell && (
						<div className="kh-card radlista">
							{shell.update ? (
								<Row
									href={shellReleaseUrl(shell.update)}
									title={`Hämta Android-appen ${shell.update}`}
									subtitle={shellSubtitle(shell.version)}
									navigates
								/>
							) : (
								<Row title="Android-appen" subtitle={shellSubtitle(shell.version)} />
							)}
						</div>
					)}
					<div className="kh-card radlista">
						<Row
							href={SOURCE}
							title="Källkoden"
							subtitle="github.com/Kodhast/Tidrapporten"
							navigates
						/>
						<Row
							href={`${SOURCE}/blob/main/CHANGELOG.md`}
							title="Vad som ändrats"
							subtitle="CHANGELOG.md"
							navigates
						/>
					</div>
				</div>
			</div>
		</>
	);
}
