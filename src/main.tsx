import { onAuthStateChanged, signOut, type User } from 'firebase/auth';
import { useAppUpdate, type AccountInfo } from '@kodhast/web-ui-react';
import { StrictMode, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import '@kodhast/web-ui/tokens.css';
import '@kodhast/web-ui/kh.css';
import './tema.css';
import { App, type AppProps } from './App';
import { watchBudget } from './data/budget';
import { ensureDefaultAbsenceTypes } from './data/installningar';
import { watchOnline } from './data/uppkoppling';
import type { BudgetStatus } from './domain/budget';
import type { Id } from './domain/types';
import { startFirebase } from './firebase/app';
import { savePendingPairing, takePairing } from './firebase/android';
import { takeShellVersion } from './firebase/skal';
import { finishSignIn } from './firebase/auth';
import { DagRutt } from './vyer/dag/DagRutt';
import { SjukRutt } from './vyer/sjuk/SjukRutt';
import { APP_VERSION, KontoProvider, NyVersion, Snackbar } from './vyer/konto';
import { InstallningarRutt } from './vyer/installningar/InstallningarRutt';
import { PaminnelserRutt } from './vyer/installningar/PaminnelserRutt';
import { KomIgangRutt } from './vyer/kom-igang/KomIgangRutt';
import { BudgetBanderoll } from './vyer/BudgetBanderoll';
import { RapporteraRutt } from './vyer/rapportera/RapporteraRutt';
import { useRoute } from './vyer/rutter';
import { pendingShortcut, takeShortcut } from './vyer/genvagar';
import { useShellInfo } from './vyer/skalversion';
import { useStart } from './vyer/start/useStart';
import { SammanfattningRutt } from './vyer/vecka/SammanfattningRutt';
import { UnderlagRutt } from './vyer/vecka/UnderlagRutt';
import { RapportRutt, VeckaRutt } from './vyer/vecka/VeckaRutt';

const root = document.getElementById('root');
if (!root) throw new Error('index.html has no #root');

const { app, auth, db, functions, vapidKey } = startFirebase();
// Read once, before React, so that StrictMode's second effect run cannot sign in twice.
const signInError = finishSignIn(auth);
// The Android shell's token (issue 169), out of the address before anything routes on the hash:
// at the load, and when the shell opens the page already loaded with only a new fragment. This
// listener is added before React's, so the router never sees the token.
const takeAndroidPairing = () => takePairing(window.location, window.history, localStorage);
takeAndroidPairing();
window.addEventListener('hashchange', takeAndroidPairing);
// The Android shell's version (issue 177), out of the address with the other parameters kept.
takeShellVersion(window.location, window.history, localStorage, document.referrer);
/** GitHub's releases, asked for the latest shell; one function, so the effect runs once. */
const fetchReleases: typeof fetch = (input, init) => fetch(input, init);
// The app icon's shortcut, read once for the same reason (issue 59); the start page empties it
// when it is done.
const shortcut = pendingShortcut(takeShortcut(window.location, window.history));

/** The account in the header (issue 66): the name and Google picture kept on the Firebase profile. */
const accountOf = (user: User | null): AccountInfo | null =>
	user && { name: user.displayName, email: user.email, photoUrl: user.photoURL };

/** A running timer goes on in Firestore; the next sign-in goes through Access as before. */
const signOutOf = () => signOut(auth);

function Root() {
	const [uid, setUid] = useState<string | null | undefined>(undefined);
	const [account, setAccount] = useState<AccountInfo | null>(null);
	// Firebase reports "nobody" before a sign-in from the address is done; until it is, the
	// button stays hidden so that it cannot start a second sign-in.
	const [signingIn, setSigningIn] = useState(true);
	const [error, setError] = useState<string | null>(null);
	const [budget, setBudget] = useState<BudgetStatus | null>(null);
	const [signedOut, setSignedOut] = useState(false);
	const onSignOut = () => void signOutOf().then(() => setSignedOut(true));
	useEffect(
		() =>
			onAuthStateChanged(auth, (user) => {
				setUid(user?.uid ?? null);
				if (user) setSignedOut(false);
				setAccount(accountOf(user));
			}),
		[]
	);
	// The rules let only a signed-in user read the status.
	useEffect(() => {
		if (!uid) return;
		const unsubscribe = watchBudget(db, setBudget);
		return () => {
			unsubscribe();
			setBudget(null);
		};
	}, [uid]);
	const [online, setOnline] = useState(false);
	useEffect(() => {
		if (!uid) return;
		return watchOnline(db, uid, setOnline);
	}, [uid]);
	// The default absence types are made at the first sign-in (issue 17). Offline the transaction
	// fails and the next start tries again.
	useEffect(() => {
		if (uid) ensureDefaultAbsenceTypes(db, uid).catch(() => {});
	}, [uid]);
	// The Android shell's device (issue 169); offline it is saved at the next start.
	useEffect(() => {
		if (!uid) return;
		const save = () => void savePendingPairing(db, uid, localStorage).catch(() => {});
		save();
		window.addEventListener('hashchange', save);
		return () => window.removeEventListener('hashchange', save);
	}, [uid]);
	const update = useAppUpdate({ url: '/version.json', version: APP_VERSION });
	const shell = useShellInfo(localStorage, fetchReleases);
	const route = useRoute();
	useEffect(() => {
		void signInError.then((message) => {
			// The profile is written after Firebase reported the user, so it is read again here.
			setAccount(accountOf(auth.currentUser));
			setError(message);
			setSigningIn(false);
		});
	}, []);
	const shownUid = signingIn ? undefined : uid;
	// The views whose forms are all sheets, where a reload by itself loses nothing (issue 128).
	const reloadable = !shownUid || ['idag', 'dag', 'vecka', 'om'].includes(route.view);
	const props: AppProps = { uid: shownUid, error, budget, route };
	const konto = { account: shownUid ? account : null, online, onSignOut, update, shell };
	if (!shownUid)
		return (
			<KontoProvider value={konto}>
				<App {...props} />
				<NyVersion canReload={reloadable} />
				{signedOut && <Snackbar text="Du är utloggad." />}
			</KontoProvider>
		);
	return (
		<KontoProvider value={konto}>
			<SignedIn
				{...props}
				uid={shownUid}
				online={online}
				settings={
					route.view === 'dag' ? (
						<DagRutt db={db} uid={shownUid} date={route.date} online={online} />
					) : route.view === 'sjuk' ? (
						<SjukRutt
							key={route.id ?? `ny-${route.date ?? ''}`}
							db={db}
							uid={shownUid}
							id={route.id}
							date={route.date}
							online={online}
						/>
					) : route.view === 'vecka' ? (
						<VeckaRutt db={db} uid={shownUid} week={route.week} />
					) : route.view === 'sammanfattning' ? (
						<SammanfattningRutt db={db} uid={shownUid} week={route.week} online={online} />
					) : route.view === 'underlag' ? (
						<UnderlagRutt db={db} uid={shownUid} week={route.week} online={online} />
					) : route.view === 'rapport' ? (
						// One key per report, so that a change stays from the report to its transcript.
						<RapportRutt
							key={`${route.week}_${route.assignmentId}_${route.receiverId}`}
							db={db}
							uid={shownUid}
							week={route.week}
							assignmentId={route.assignmentId}
							receiverId={route.receiverId}
							transcript={route.transcript}
							online={online}
						/>
					) : route.view === 'rapportera' ? (
						<RapporteraRutt
							key={`${route.receiverId}_${route.from}`}
							db={db}
							uid={shownUid}
							receiverId={route.receiverId}
							from={route.from}
							online={online}
						/>
					) : route.view === 'kom-igang' ? (
						<KomIgangRutt db={db} uid={shownUid} online={online} />
					) : route.view === 'paminnelser' ? (
						<PaminnelserRutt
							db={db}
							functions={functions}
							app={app}
							vapidKey={vapidKey}
							uid={shownUid}
							online={online}
						/>
					) : route.view !== 'idag' && route.view !== 'om' ? (
						<InstallningarRutt
							db={db}
							functions={functions}
							uid={shownUid}
							route={route}
							online={online}
						/>
					) : null
				}
			/>
			<NyVersion canReload={reloadable} />
		</KontoProvider>
	);
}

/** The app for a signed-in user: the start page follows the timer in Firestore (issue 18). */
function SignedIn(props: AppProps & { uid: Id; online: boolean }) {
	const { uid, online, budget } = props;
	const start = useStart(db, uid, online, <BudgetBanderoll status={budget ?? null} />, shortcut);
	return <App {...props} start={start.view} timerAction={start.action} />;
}

createRoot(root).render(
	<StrictMode>
		<Root />
	</StrictMode>
);
