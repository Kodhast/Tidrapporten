import type { FirebaseOptions } from 'firebase/app';

// The web config is not a secret (decision 0007): it only names the project, and the Firestore
// rules decide what anyone may do. The project is a reused one (issue 10), so its id does not say
// "tidrapporten"; the alias in .firebaserc does.
export type Environment = 'drift' | 'emulator';

/** The demo- prefix makes the SDK and the emulators refuse to reach any real project. */
export const EMULATOR_PROJECT_ID = 'demo-tidrapporten';

/** Must match "emulators" in firebase.json; a test checks it. */
export const EMULATOR_HOST = '127.0.0.1';
export const EMULATOR_PORTS = { auth: 9099, firestore: 8080, functions: 5001 } as const;

/** Where the Cloud Functions run (decision 0015). */
export const FUNCTIONS_REGION = 'europe-west1';

const options: Record<Environment, FirebaseOptions> = {
	drift: {
		apiKey: 'AIzaSyCxOCeKIEB2h1B2-1A7s3eeVS2IBi7TGU4',
		authDomain: 'device-streaming-5b35f7b8.firebaseapp.com',
		projectId: 'device-streaming-5b35f7b8',
		storageBucket: 'device-streaming-5b35f7b8.firebasestorage.app',
		messagingSenderId: '324013256111',
		appId: '1:324013256111:web:355a6a017378caebd8935a'
	},
	emulator: {
		apiKey: 'demo-key',
		authDomain: `${EMULATOR_PROJECT_ID}.firebaseapp.com`,
		projectId: EMULATOR_PROJECT_ID,
		appId: 'demo-app'
	}
};

/**
 * Which project a build talks to. `vite build --mode drift` is the release build and the only one
 * that may reach real data (decision 0028); any other build needs the emulators, and without them
 * it is refused here and by vite.config.ts instead of falling back on drift.
 */
export function environmentFor(mode: string, useEmulator: boolean): Environment {
	if (mode === 'drift') {
		if (useEmulator) throw new Error('The emulator cannot be used in a drift build');
		return 'drift';
	}
	if (!useEmulator) {
		throw new Error('Only --mode drift reaches a project; set VITE_FIREBASE_EMULATOR=true');
	}
	return 'emulator';
}

export function firebaseOptions(environment: Environment): FirebaseOptions {
	return options[environment];
}

/**
 * The public half of the project's Web Push key pair (Firebase console → Project settings →
 * Cloud Messaging → Web Push certificates). Not a secret: browsers get it to subscribe. Null until
 * the owner has made the pair; the reminder settings then say that notifications are not set up.
 */
const vapidKeys: Record<Environment, string | null> = {
	drift: 'BDLWhrJq7ckC5Ue5djNEXy098B-fBgDj3sGNo0J3X-uZvnQ0IQvL4tFsyBjBke_YKK5zIH95SBNZDkomvQT16Zc',
	emulator: null
};

export function vapidKeyFor(environment: Environment): string | null {
	return vapidKeys[environment];
}
