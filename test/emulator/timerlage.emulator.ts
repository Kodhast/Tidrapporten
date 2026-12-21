// The timer notice's Firestore side (issue 169) against the emulator: it finds the shells, the
// names of the code and assignment, and the pause of its own that a pause with an end belongs to,
// and forgets a shell whose token is gone. Cloud Messaging has no emulator, so the send is stubbed.
import { deleteApp, initializeApp, type App } from 'firebase-admin/app';
import { getFirestore, Timestamp } from 'firebase-admin/firestore';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { timerEffects } from '../../firebase-functions/src/timerlage-effekter.ts';
import { sendTimerState, type TimerEffects } from '../../firebase-functions/src/timerlage.ts';
import { assignmentCodec, settingsCodec, DEFAULT_SETTINGS } from '../../src/data/dokument.ts';
import { assignment, at } from '../../src/domain/testdata.ts';
import { EMULATOR_HOST, EMULATOR_PORTS, EMULATOR_PROJECT_ID } from '../../src/firebase/config.ts';

// An own user, since the emulator test files run side by side against one database.
const UID = 'timerlage-1';
let app: App;

beforeAll(() => {
	process.env.FIRESTORE_EMULATOR_HOST ??= `${EMULATOR_HOST}:${EMULATOR_PORTS.firestore}`;
	app = initializeApp({ projectId: EMULATOR_PROJECT_ID });
});

afterAll(() => deleteApp(app));

const db = () => getFirestore();

beforeEach(async () => {
	await db().recursiveDelete(db().doc(`users/${UID}`));
});

const put = (path: string, data: object) => db().doc(`users/${UID}/${path}`).set(data);

describe('the timer notice against Firestore', () => {
	it('sends a pause with an end with its kind and names, and forgets a gone shell', async () => {
		await put('assignments/a1', assignmentCodec.toData(assignment({ name: 'Exempeluppdrag' })));
		await put('assignments/a1/codes/c1', {
			name: 'Utveckling',
			billable: true,
			archived: false,
			order: 0
		});
		await put('devices/w1', { fcmToken: 'web-1', label: 'Chrome på dator' });
		await put('devices/android-a1', {
			fcmToken: 'shell-1',
			label: 'Android-appen',
			kind: 'android'
		});
		await put('devices/android-b2', {
			fcmToken: 'gone-2',
			label: 'Android-appen',
			kind: 'android'
		});
		await put(
			'state/settings',
			settingsCodec.toData({ ...DEFAULT_SETTINGS, timerNotice: 'allDay' })
		);
		const until = at('2026-11-25', '12:30');
		await put(
			'breaks/timer-x',
			// Admin timestamps: the codec writes the web SDK's, which the admin SDK refuses.
			{
				start: Timestamp.fromMillis(at('2026-11-25', '11:40')),
				end: Timestamp.fromMillis(until),
				kind: 'errand'
			}
		);
		await put('state/timer', {
			assignmentId: 'a1',
			subject: { kind: 'code', codeId: 'c1' },
			start: Timestamp.fromMillis(until),
			pausedSince: null,
			pauseKind: null
		});
		const send = vi.fn<TimerEffects['send']>(async (tokens) =>
			tokens.filter((t) => t.startsWith('gone'))
		);
		const effects = { ...timerEffects, send, info: vi.fn() };

		expect(await sendTimerState(UID, at('2026-11-25', '12:10'), effects)).toBe('pause');
		expect(send.mock.calls[0]![0]).toEqual(['shell-1', 'gone-2']);
		expect(send.mock.calls[0]![1]).toMatchObject({
			state: 'pause',
			kind: 'errand',
			since: String(at('2026-11-25', '11:40')),
			until: String(until),
			code: 'Utveckling',
			assignment: 'Exempeluppdrag',
			allDay: '1'
		});
		expect((await db().doc(`users/${UID}/devices/android-b2`).get()).exists).toBe(false);
		expect((await db().doc(`users/${UID}/devices/w1`).get()).exists).toBe(true);
	});
});
