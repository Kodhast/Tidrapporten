// The timer notice's reach into Firestore and Cloud Messaging (issue 169), apart from index.ts so
// that the emulator test (test/emulator/timerlage.emulator.ts) can run it with Cloud Messaging
// stubbed. Documents are read with the app's codecs.
import { getFirestore, Timestamp } from 'firebase-admin/firestore';
import { getMessaging } from 'firebase-admin/messaging';
import { logger } from 'firebase-functions';
import {
	absenceTypeCodec,
	assignmentCodec,
	breakCodec,
	codeCodec,
	deviceCodec,
	settingsCodec,
	timerCodec
} from '../../src/data/dokument.ts';
import type { TimerEffects } from './timerlage.ts';

const userDoc = (uid: string, path: string) => getFirestore().doc(`users/${uid}/${path}`);

/** Tokens Cloud Messaging answers that it no longer knows: the device is gone. */
const GONE = new Set([
	'messaging/registration-token-not-registered',
	'messaging/invalid-registration-token'
]);

/** A state left waiting longer than this is old news; the next change sends a new one. */
const TTL_MS = 12 * 60 * 60 * 1000;

export const timerEffects: TimerEffects = {
	devices: async (uid) =>
		(await getFirestore().collection(`users/${uid}/devices`).get()).docs.map((d) =>
			deviceCodec.fromData(d.id, d.data())
		),
	settings: async (uid) =>
		settingsCodec.fromData('settings', (await userDoc(uid, 'state/settings').get()).data() ?? {}),
	timer: async (uid) => {
		const snapshot = await userDoc(uid, 'state/timer').get();
		return snapshot.exists ? timerCodec.fromData('timer', snapshot.data()!) : null;
	},
	names: async (uid, timer) => {
		const subject = timer.subject;
		const [assignment, named] = await Promise.all([
			userDoc(uid, `assignments/${timer.assignmentId}`).get(),
			subject.kind === 'code'
				? userDoc(uid, `assignments/${timer.assignmentId}/codes/${subject.codeId}`).get()
				: userDoc(uid, `absenceTypes/${subject.absenceTypeId}`).get()
		]);
		return {
			assignment: assignment.exists
				? assignmentCodec.fromData(assignment.id, assignment.data()!).name
				: '',
			code: !named.exists
				? ''
				: subject.kind === 'code'
					? codeCodec.fromData(named.id, named.data()!, timer.assignmentId).name
					: absenceTypeCodec.fromData(named.id, named.data()!).name
		};
	},
	pauseEndingAt: async (uid, end) => {
		const found = await getFirestore()
			.collection(`users/${uid}/breaks`)
			.where('end', '==', Timestamp.fromMillis(end))
			.limit(1)
			.get();
		const first = found.docs[0];
		return first ? breakCodec.fromData(first.id, first.data()) : null;
	},
	send: async (tokens, data) => {
		if (tokens.length === 0) return [];
		// A data message, so that the shell's own service draws it, also with the app closed. One
		// collapse key: a phone that was off gets only the newest state.
		const { responses } = await getMessaging().sendEach(
			tokens.map((token) => ({
				token,
				data,
				android: { priority: 'high' as const, ttl: TTL_MS, collapseKey: 'timer' }
			}))
		);
		return tokens.filter((_, i) => {
			const code = responses[i]?.error?.code;
			return code !== undefined && GONE.has(code);
		});
	},
	removeDevices: async (uid, ids) => {
		const batch = getFirestore().batch();
		for (const id of ids) batch.delete(userDoc(uid, `devices/${id}`));
		await batch.commit();
	},
	info: (message, fields) => logger.info(message, fields)
};
