// The reminder function's reach into Firestore and Cloud Messaging (issue 22), apart from
// index.ts so that the emulator test (test/emulator/paminnelser.emulator.ts) can run it against
// the Firestore emulator with Cloud Messaging stubbed. Documents are read with the app's codecs.
import { FieldValue, getFirestore } from 'firebase-admin/firestore';
import { getMessaging } from 'firebase-admin/messaging';
import { logger } from 'firebase-functions';
import {
	absenceTypeCodec,
	breakCodec,
	assignmentCodec,
	deviceCodec,
	employerCodec,
	entryCodec,
	freeDayCodec,
	legacyReceiverCodec,
	legacyReportCodec,
	receiverCodec,
	reportCodec,
	settingsCodec,
	sickLeaveCodec,
	timerCodec,
	type Codec
} from '../../src/data/dokument.ts';
import { absenceCountings } from '../../src/domain/flex.ts';
import { freeDaysByDate } from '../../src/domain/helgdagar.ts';
import { hasSickTime, SICK_LEAVE_AHEAD, withSickLeaves } from '../../src/domain/sjukskrivning.ts';
import { addDays, dateOf } from '../../src/domain/tid.ts';
import type { LegacyReceiver, LegacyReport, Report } from '../../src/domain/types.ts';
import type { ReminderEffects } from './paminnelser.ts';

const userDoc = (uid: string, path: string) => getFirestore().doc(`users/${uid}/${path}`);

const all = async <T>(path: string, codec: Codec<T>, parentId?: string): Promise<T[]> =>
	(await getFirestore().collection(path).get()).docs.map((d) =>
		codec.fromData(d.id, d.data(), parentId)
	);

/** The reports with a week: the reports per period (ADR 0024) share the collection. */
const weekReports = async (uid: string): Promise<LegacyReport[]> =>
	(await getFirestore().collection(`users/${uid}/reports`).where('week', '>=', '').get()).docs.map(
		(d) => legacyReportCodec.fromData(d.id, d.data())
	);

/** The reports per period (ADR 0024): those with an end. */
const periodReportsOf = async (uid: string): Promise<Report[]> =>
	(await getFirestore().collection(`users/${uid}/reports`).where('to', '>=', '').get()).docs.map(
		(d) => reportCodec.fromData(d.id, d.data())
	);

/** Tokens Cloud Messaging answers that it no longer knows: the device is gone. */
const GONE = new Set([
	'messaging/registration-token-not-registered',
	'messaging/invalid-registration-token'
]);

export const reminderEffects: ReminderEffects = {
	users: async () => {
		const devices = await getFirestore().collectionGroup('devices').select().get();
		return [
			...new Set(devices.docs.map((d) => d.ref.parent.parent?.id).filter((id) => id))
		] as string[];
	},
	settings: async (uid) =>
		settingsCodec.fromData('settings', (await userDoc(uid, 'state/settings').get()).data() ?? {}),
	handled: async (uid) => {
		const sent = (await userDoc(uid, 'state/reminders').get()).get('handled') as unknown;
		return typeof sent === 'object' && sent !== null ? (sent as Record<string, number>) : {};
	},
	saveHandled: async (uid, handled) => {
		await userDoc(uid, 'state/reminders').set({
			handled,
			schemaVersion: 1,
			updatedAt: FieldValue.serverTimestamp()
		});
	},
	usesPeriods: async (uid) =>
		!(
			await getFirestore()
				.collection(`users/${uid}/receivers`)
				.where('archived', '==', false)
				.limit(1)
				.select()
				.get()
		).empty,
	sickAtWork: async (uid, now) => {
		if (!(await userDoc(uid, 'state/timer').get()).exists) return false;
		const leaves = await all(`users/${uid}/sickLeaves`, sickLeaveCodec);
		return leaves.some((l) => hasSickTime(l, dateOf(now)));
	},
	load: async (uid, now) => {
		const base = `users/${uid}`;
		const [
			assignments,
			entries,
			reports,
			freeDays,
			absenceTypes,
			pauses,
			breaks,
			timer,
			employers,
			scopedReceivers,
			periodReports,
			sickLeaves
		] = await Promise.all([
			all(`${base}/assignments`, assignmentCodec),
			all(`${base}/entries`, entryCodec),
			weekReports(uid),
			all(`${base}/freeDays`, freeDayCodec),
			all(`${base}/absenceTypes`, absenceTypeCodec),
			getFirestore().collection(`${base}/pauses`).select().get(),
			all(`${base}/breaks`, breakCodec),
			userDoc(uid, 'state/timer').get(),
			all(`${base}/employers`, employerCodec),
			all(`${base}/receivers`, receiverCodec),
			periodReportsOf(uid),
			all(`${base}/sickLeaves`, sickLeaveCodec)
		]);
		const receivers: Record<string, LegacyReceiver[]> = Object.fromEntries(
			await Promise.all(
				assignments.map(
					async (a) =>
						[
							a.id,
							await all(`${base}/assignments/${a.id}/receivers`, legacyReceiverCodec, a.id)
						] as const
				)
			)
		);
		const days = freeDaysByDate(freeDays);
		return {
			assignments,
			employers,
			receivers,
			// A sick leave's days count as the entries they stand for (ADR 0025).
			entries: withSickLeaves(
				entries,
				sickLeaves,
				{ assignments, freeDays: days },
				addDays(dateOf(now), SICK_LEAVE_AHEAD)
			),
			sickLeaves,
			reports,
			scopedReceivers,
			periodReports,
			freeDays: days,
			countings: absenceCountings(absenceTypes),
			timer: timer.exists ? timerCodec.fromData('timer', timer.data()!) : null,
			now,
			// The days with the old mark or a pause of its own that begins on them (ADR 0022): a pause
			// that runs past midnight does not make the next day one with time.
			pauses: new Set([...pauses.docs.map((d) => d.id), ...breaks.map((b) => dateOf(b.start))])
		};
	},
	devices: (uid) => all(`users/${uid}/devices`, deviceCodec),
	send: async (tokens, notice) => {
		if (tokens.length === 0) return [];
		// A data message: the app's service worker draws it with its button (src/sw.ts). A reminder
		// that has waited an hour is no longer worth showing.
		const { responses } = await getMessaging().sendEach(
			tokens.map((token) => ({
				token,
				data: { title: notice.title, body: notice.body, url: notice.url, action: notice.action },
				webpush: { headers: { TTL: '3600', Urgency: 'high' } }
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
	info: (message, fields) => logger.info(message, fields),
	error: (message, fields) => logger.error(message, fields)
};
