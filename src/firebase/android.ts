// Pairing with the Android shell (issue 169, decision 0023). The shell opens the app with
// `#android=<install id>.<Cloud Messaging token>` in the address. A fragment is never sent to a
// server, so the token stays out of Pages' logs; it is taken out of the address before the app
// routes on the hash. It is kept in the browser until it is saved, because the shell may open
// the app signed out and the sign-in leaves through Access, which drops the fragment.
import type { Firestore } from 'firebase/firestore';
import { saveDevice } from '../data/paminnelser.ts';
import type { Device, Id } from '../domain/types.ts';

const PREFIX = '#android=';
const PENDING_KEY = 'tidrapporten.android';

export interface AndroidPairing {
	/** The shell's own id for this installation: a new install is a new device. */
	readonly installId: string;
	readonly token: string;
}

const INSTALL_ID = /^[A-Za-z0-9-]{1,64}$/;
// Cloud Messaging tokens are letters, digits, '-', '_' and ':'; the rules allow up to 4096.
const TOKEN = /^[A-Za-z0-9_:-]{1,4096}$/;

/** The pairing in a fragment, or null when it is not one or is malformed. */
export function parsePairing(hash: string): AndroidPairing | null {
	if (!hash.startsWith(PREFIX)) return null;
	const value = hash.slice(PREFIX.length);
	const dot = value.indexOf('.');
	if (dot < 0) return null;
	const installId = value.slice(0, dot);
	const token = value.slice(dot + 1);
	return INSTALL_ID.test(installId) && TOKEN.test(token) ? { installId, token } : null;
}

type Storage = Pick<globalThis.Storage, 'getItem' | 'setItem' | 'removeItem'>;

/**
 * Takes the pairing out of the address and keeps it in the browser until it is saved. A fragment
 * that starts as a pairing is removed even when it is malformed, so that it is not read as a view.
 */
export function takePairing(
	location: Pick<Location, 'hash' | 'pathname' | 'search'>,
	history: Pick<History, 'replaceState'>,
	storage: Storage
): void {
	if (!location.hash.startsWith(PREFIX)) return;
	const pairing = parsePairing(location.hash);
	history.replaceState(null, '', location.pathname + location.search);
	if (!pairing) return;
	try {
		storage.setItem(PENDING_KEY, JSON.stringify(pairing));
	} catch {
		// Storage refused (full or blocked): the shell sends the token again at its next start.
	}
}

const pending = (storage: Storage): AndroidPairing | null => {
	try {
		const raw = storage.getItem(PENDING_KEY);
		if (!raw) return null;
		const { installId, token } = JSON.parse(raw) as Partial<AndroidPairing>;
		return parsePairing(`${PREFIX}${installId}.${token}`);
	} catch {
		return null;
	}
};

/** The device a pairing becomes: one per installation of the shell. */
export const androidDevice = (pairing: AndroidPairing): Device => ({
	id: `android-${pairing.installId}`,
	fcmToken: pairing.token,
	label: 'Android-appen',
	kind: 'android'
});

/**
 * Saves a kept pairing as the signed-in user's device and forgets it. Offline the save fails and
 * the pairing is kept for the next start.
 */
export async function savePendingPairing(db: Firestore, uid: Id, storage: Storage): Promise<void> {
	const pairing = pending(storage);
	if (!pairing) {
		storage.removeItem(PENDING_KEY);
		return;
	}
	await saveDevice(db, uid, androidDevice(pairing));
	storage.removeItem(PENDING_KEY);
}
