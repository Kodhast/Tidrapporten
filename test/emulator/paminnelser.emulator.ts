// The reminder function's Firestore side (issue 22) against the emulator: it finds the users with
// a device, reads their data with the app's codecs, remembers what it handled and forgets a device
// whose token is gone. Cloud Messaging has no emulator, so the send is stubbed.
import { deleteApp, initializeApp, type App } from 'firebase-admin/app';
import { getFirestore, Timestamp } from 'firebase-admin/firestore';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { reminderEffects } from '../../firebase-functions/src/paminnelser-effekter.ts';
import { runReminders, type ReminderEffects } from '../../firebase-functions/src/paminnelser.ts';
import {
	assignmentCodec,
	legacyReceiverCodec,
	legacyReportCodec,
	receiverCodec,
	reportCodec,
	sickLeaveCodec
} from '../../src/data/dokument.ts';
import {
	assignment,
	at,
	receiver,
	receiverReport,
	report,
	scopedReceiver,
	sickLeave
} from '../../src/domain/testdata.ts';
import { EMULATOR_HOST, EMULATOR_PORTS, EMULATOR_PROJECT_ID } from '../../src/firebase/config.ts';

// An own user, since the emulator test files run side by side against one database.
const UID = 'paminnelser-1';
let app: App;

beforeAll(() => {
	process.env.FIRESTORE_EMULATOR_HOST ??= `${EMULATOR_HOST}:${EMULATOR_PORTS.firestore}`;
	// The effects use the default app, as in the deployed function.
	app = initializeApp({ projectId: EMULATOR_PROJECT_ID });
});

afterAll(() => deleteApp(app));

const db = () => getFirestore();

beforeEach(async () => {
	await db().recursiveDelete(db().doc(`users/${UID}`));
});

const put = (path: string, data: object) => db().doc(`users/${UID}/${path}`).set(data);

describe('the reminder function against Firestore', () => {
	it('reads the data, sends the due reminder once and forgets a gone device', async () => {
		await put('assignments/a1', assignmentCodec.toData(assignment()));
		await put('assignments/a1/receivers/r1', legacyReceiverCodec.toData(receiver()));
		await put('devices/d1', { fcmToken: 'token-1', label: 'Chrome på Android' });
		await put('devices/d2', { fcmToken: 'gone-2', label: 'Chrome på dator' });
		await put('state/timer', {
			assignmentId: 'a1',
			subject: { kind: 'code', codeId: 'c1' },
			start: Timestamp.fromMillis(at('2026-11-26', '08:12'))
		});
		const send = vi.fn<ReminderEffects['send']>(async (tokens) =>
			tokens.filter((t) => t.startsWith('gone'))
		);
		const effects = { ...reminderEffects, send, info: vi.fn(), error: vi.fn() };
		const now = at('2026-11-26', '19:05');
		expect(await runReminders(now, effects)).toBe(1);
		expect(effects.error).not.toHaveBeenCalled();
		expect(send).toHaveBeenCalledOnce();
		expect(send.mock.calls[0]![1]).toMatchObject({
			title: 'Timern går fortfarande',
			body: 'Startad 08:12.'
		});
		expect((await db().doc(`users/${UID}/devices/d2`).get()).exists).toBe(false);
		expect((await db().doc(`users/${UID}/state/reminders`).get()).get('handled')).toEqual({
			'timerRunning_2026-11-26': now
		});
		expect(await runReminders(at('2026-11-26', '19:20'), effects)).toBe(0);
	});

	it('counts a sick leave’s whole day as seen to, and its half as a workday (ADR 0025)', async () => {
		await put('assignments/a1', assignmentCodec.toData(assignment({ employerId: 'g1' })));
		await put('devices/d1', { fcmToken: 'token-1', label: 'Chrome på Android' });
		const leave = sickLeave({ from: '2026-09-21' });
		await put('sickLeaves/s1', sickLeaveCodec.toData(leave));
		const send = vi.fn<ReminderEffects['send']>(async () => []);
		const effects = { ...reminderEffects, send, info: vi.fn(), error: vi.fn() };
		const titles = () => send.mock.calls.map(([, notice]) => notice.title);
		// Tuesday 29 September in the morning.
		await runReminders(at('2026-09-29', '09:35'), effects);
		expect(titles()).not.toContain('Ingen timer igång');
		const half = [{ from: '2026-09-21', percent: 50, weekdays: [240, 240, 240, 240, 240] }];
		await put('sickLeaves/s1', sickLeaveCodec.toData({ ...leave, steps: half }));
		await runReminders(at('2026-09-30', '09:35'), effects);
		expect(effects.error).not.toHaveBeenCalled();
		expect(titles()).toContain('Ingen timer igång');
	});

	it('reminds of more work than the schedule with the timer running, once (issue 187)', async () => {
		await put('assignments/a1', assignmentCodec.toData(assignment({ employerId: 'g1' })));
		await put('devices/d1', { fcmToken: 'token-1', label: 'Chrome på Android' });
		const steps = [{ from: '2026-09-21', percent: 50, weekdays: [240, 240, 240, 240, 240] }];
		await put('sickLeaves/s1', sickLeaveCodec.toData(sickLeave({ from: '2026-09-21', steps })));
		const send = vi.fn<ReminderEffects['send']>(async () => []);
		const effects = { ...reminderEffects, send, info: vi.fn(), error: vi.fn() };
		const load = vi.spyOn(effects, 'load');
		// Without the timer nothing is loaded.
		await runReminders(at('2026-09-29', '12:05'), effects);
		expect(load).not.toHaveBeenCalled();
		await put('state/timer', {
			assignmentId: 'a1',
			subject: { kind: 'code', codeId: 'c1' },
			start: Timestamp.fromMillis(at('2026-09-29', '08:00'))
		});
		expect(await runReminders(at('2026-09-29', '12:35'), effects)).toBe(1);
		expect(effects.error).not.toHaveBeenCalled();
		expect(send.mock.calls[0]![1].body).toBe('35 min över dagens schema.');
		expect(await runReminders(at('2026-09-29', '12:50'), effects)).toBe(0);
	});

	it('reminds of a period on its last workday, with both kinds of report in the collection (ADR 0024)', async () => {
		await put('assignments/a1', assignmentCodec.toData(assignment({ employerId: 'g1' })));
		await put('assignments/a1/receivers/r1', legacyReceiverCodec.toData(receiver()));
		await put('receivers/m1', receiverCodec.toData(scopedReceiver()));
		await put(
			'reports/a1_r1_2026-W38',
			legacyReportCodec.toData(report('2026-W38', 'sent', [480, 480, 480, 480, 480, 0, 0]))
		);
		await put(
			'reports/m1_2026-09-21',
			reportCodec.toData(receiverReport('2026-09-21', '2026-09-27', 'sent'))
		);
		await put('devices/d1', { fcmToken: 'token-1', label: 'Chrome på Android' });
		const send = vi.fn<ReminderEffects['send']>(async () => []);
		const effects = { ...reminderEffects, send, info: vi.fn(), error: vi.fn() };
		// Tuesday 29 September: the period 28–30 September has a workday left.
		expect(await runReminders(at('2026-09-29', '15:05'), effects)).toBe(0);
		// Wednesday is the month's last day.
		expect(await runReminders(at('2026-09-30', '15:05'), effects)).toBe(1);
		expect(effects.error).not.toHaveBeenCalled();
		expect(send.mock.calls[0]![1]).toMatchObject({
			title: 'Rapporten är inte skickad',
			body: '1 mottagare väntar.'
		});
	});
});
