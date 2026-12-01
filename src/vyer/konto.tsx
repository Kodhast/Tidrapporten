// Kodhäst's header and account (issue 66, web-ui-react's AccountMenu): the clock with the two dots as
// the app's icon, the name and version, and the account's avatar with its menu at the end. The
// account comes from the Firebase user's profile through a context, so that every view's header
// shows the same without passing it down.
import { AccountMenu, Header, type AccountInfo } from '@kodhast/web-ui-react';
import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { reloadApp } from './laddaom';
import { href } from './rutter.ts';

export const APP_NAME = 'Tidrapporten';
export const APP_VERSION = __APP_VERSION__;

export interface Konto {
	/** The signed-in account; null when nobody is. */
	account: AccountInfo | null;
	/** Whether Firestore has a connection (the avatar's dot). */
	online: boolean;
	onSignOut: () => void;
	/** The newer version found in version.json (useAppUpdate), null when there is none. */
	update?: string | null;
}

const KontoContext = createContext<Konto>({
	account: null,
	online: false,
	onSignOut: () => {},
	update: null
});

export const KontoProvider = ({ value, children }: { value: Konto; children: ReactNode }) => (
	<KontoContext.Provider value={value}>{children}</KontoContext.Provider>
);

export const useKonto = () => useContext(KontoContext);

/** Kodhäst's clock, the same as on the home page, the home screen and the favicon. */
export const AppIcon = ({ className }: { className?: string }) => (
	<img className={className} src="/favicon.svg" alt="" />
);

/** The account's avatar and Kodhäst's menu: Inställningar, Om Tidrapporten, Logga ut. */
export function KontoMeny() {
	const { account, online, onSignOut, update } = useKonto();
	return (
		<AccountMenu
			account={account}
			appName={APP_NAME}
			settingsHref={href({ view: 'installningar' })}
			aboutHref={href({ view: 'om' })}
			onSignOut={onSignOut}
			online={online}
			update={update}
		/>
	);
}

export interface SidhuvudProps {
	title: ReactNode;
	subtitle?: ReactNode;
	/** The dots bounce while the view fetches. */
	bouncing?: boolean;
}

/** The header of a tab's view (Idag, Veckan): Kodhäst's AppHeader with the account at the end. */
export function Sidhuvud({ title, subtitle, bouncing = false }: SidhuvudProps) {
	const { update } = useKonto();
	return (
		<Header
			icon={<AppIcon />}
			name={APP_NAME}
			version={APP_VERSION}
			update={Boolean(update)}
			title={title}
			subtitle={subtitle}
			dots
			bouncing={bouncing}
			trailing={<KontoMeny />}
		/>
	);
}

const SEEN_KEY = 'tidrapporten.nyversion';

function seenVersion(): string | null {
	try {
		return localStorage.getItem(SEEN_KEY);
	} catch {
		return null;
	}
}

/** The snackbar "Ny version X finns · Ladda om", once per version (the reload brings the new one). */
export function NyVersion() {
	const { update } = useKonto();
	const [shown, setShown] = useState<string | null>(null);
	// Adjusted while rendering, as React advises for state that follows a prop.
	if (update && update !== shown && seenVersion() !== update) setShown(update);
	useEffect(() => {
		if (!shown) return;
		try {
			localStorage.setItem(SEEN_KEY, shown);
		} catch {
			// Without storage the notice shows again at the next start, which is harmless.
		}
	}, [shown]);
	if (!shown) return null;
	return (
		<Snackbar
			text={`Ny version ${shown} finns`}
			action="Ladda om"
			onAction={() => void reloadApp()}
		/>
	);
}

/** The snackbar of the app (kh-snackbar), with an action or without. */
export function Snackbar({
	text,
	action,
	onAction
}: {
	text: string;
	action?: string;
	onAction?: () => void;
}) {
	return (
		<div className="kh-snackbar-host">
			<div className="kh-snackbar" role="status">
				<span className="kh-snackbar__text">{text}</span>
				{action && (
					<button type="button" className="kh-snackbar__action" onClick={onAction}>
						{action}
					</button>
				)}
			</div>
		</div>
	);
}
