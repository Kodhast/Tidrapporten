// Kodhäst's header and account (issue 66, web-ui-react's AccountMenu): the clock with the two dots as
// the app's icon, the name and version, and the account's avatar with its menu at the end. The
// account comes from the Firebase user's profile through a context, so that every view's header
// shows the same without passing it down.
import { AccountMenu, Header, type AccountInfo } from '@kodhast/web-ui-react';
import { createContext, useContext, useEffect, type ReactNode } from 'react';
import { shellReleaseUrl } from '../firebase/skal';
import { reloadApp } from './laddaom';
import { href } from './rutter.ts';
import type { ShellInfo } from './skalversion';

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
	/** The Android shell this browser runs in (issue 177), null when none was seen. */
	shell?: ShellInfo | null;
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

const RELOADED_KEY = 'tidrapporten.omladdad';

/** Whether this tab has already reloaded by itself for `version`: a reload that did not bring it is not tried again. */
function reloadedFor(version: string): boolean {
	try {
		return sessionStorage.getItem(RELOADED_KEY) === version;
	} catch {
		// Without storage a reload could repeat, so none is made by itself.
		return true;
	}
}

/** Nothing the owner may be filling in: no sheet or dialog open and no field in focus. */
const nothingOpen = () =>
	!document.querySelector('[role="dialog"], [role="alertdialog"]') &&
	!document.activeElement?.matches('input, textarea, select, [contenteditable="true"]');

/**
 * A newer version (issue 128): an installed app on a phone stays open for days and runs the code it
 * loaded, so it reloads by itself when it shows and nothing is open, once per version in the tab,
 * on the views without a form of their own on the page (`canReload`).
 * Otherwise the snackbar "Ny version X finns · Ladda om" stays until the new version runs.
 */
export function NyVersion({ canReload = false }: { canReload?: boolean }) {
	const { update, shell } = useKonto();
	useEffect(() => {
		if (!update || !canReload) return;
		const tryReload = () => {
			if (document.visibilityState !== 'visible' || !nothingOpen() || reloadedFor(update)) return;
			try {
				sessionStorage.setItem(RELOADED_KEY, update);
			} catch {
				return;
			}
			// A sheet opened while the new worker was awaited keeps the page.
			void reloadApp(() => {
				if (nothingOpen()) location.reload();
			});
		};
		tryReload();
		document.addEventListener('visibilitychange', tryReload);
		return () => document.removeEventListener('visibilitychange', tryReload);
	}, [update, canReload]);
	if (!update) {
		// A newer Android shell (issue 177), after the web app's own: it is installed by hand.
		const shellUpdate = shell?.update;
		if (!shellUpdate) return null;
		return (
			<Snackbar
				text="Ny version av Android-appen finns"
				action="Hämta"
				onAction={() => window.open(shellReleaseUrl(shellUpdate), '_blank', 'noopener')}
			/>
		);
	}
	return (
		<Snackbar
			text={`Ny version ${update} finns`}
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
