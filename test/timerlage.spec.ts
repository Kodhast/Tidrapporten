// The timer notice of the Android shell (issue 169): which notice each state of the timer gives,
// with the times in milliseconds worked out, and that only the shells get it.
import { describe, expect, it, vi } from 'vitest';
import {
	messageData,
	noticeChanged,
	sendTimerState,
	timerMessage,
	type TimerEffects
} from '../firebase-functions/src/timerlage.ts';
import { DEFAULT_SETTINGS } from '../src/data/dokument.ts';
import { at } from '../src/domain/testdata.ts';
import type { Device, Settings, Timer } from '../src/domain/types.ts';

const names = { code: 'Utveckling', assignment: 'Exempeluppdrag' };
const pauses = { timerNotice: 'pauses' } as const;
const allDay = { timerNotice: 'allDay' } as const;
const NOW = at('2026-11-25', '12:10');

const running: Timer = {
	assignmentId: 'a1',
	subject: { kind: 'code', codeId: 'c1' },
	start: at('2026-11-25', '08:05')
};
// An open lunch since 11:52: the timer's start is the pause's beginning (issue 115).
const lunch: Timer = {
	...running,
	start: at('2026-11-25', '11:52'),
	pausedSince: at('2026-11-25', '11:52'),
	pauseKind: 'lunch'
};
// An errand until 12:30 (issue 95): the timer starts again then.
const errand: Timer = { ...running, start: at('2026-11-25', '12:30') };
const errandBreak = { start: at('2026-11-25', '11:40'), kind: 'errand' as const };

describe('timerMessage', () => {
	it('counts an open lunch up from where it began', () => {
		const message = timerMessage(lunch, pauses, names, null, NOW);
		expect(message).toEqual({
			state: 'pause',
			kind: 'lunch',
			since: at('2026-11-25', '11:52'),
			until: null,
			...names,
			allDay: false,
			at: NOW
		});
		// 11:52 Swedish winter time is 10:52 UTC.
		expect(message.since).toBe(Date.UTC(2026, 10, 25, 10, 52));
	});

	it('counts a pause with an end down to it, with the kind of its pause of its own', () => {
		expect(timerMessage(errand, pauses, names, errandBreak, NOW)).toMatchObject({
			state: 'pause',
			kind: 'errand',
			since: at('2026-11-25', '11:40'),
			until: Date.UTC(2026, 10, 25, 11, 30)
		});
		expect(timerMessage(errand, pauses, names, null, NOW)).toMatchObject({
			kind: 'other',
			since: null
		});
	});

	it('shows the running timer only with the whole day chosen', () => {
		expect(timerMessage(running, pauses, names, null, NOW).state).toBe('off');
		expect(timerMessage(running, allDay, names, null, NOW)).toMatchObject({
			state: 'running',
			since: at('2026-11-25', '08:05'),
			code: 'Utveckling'
		});
	});

	it('counts a timer started less than a minute ahead as running, as the app does', () => {
		const justBack = { ...running, start: NOW + 30_000 };
		expect(timerMessage(justBack, allDay, names, null, NOW).state).toBe('running');
	});

	it('takes the notice away when the timer stops, and keeps the choice for after a pause', () => {
		expect(timerMessage(null, allDay, names, null, NOW)).toEqual({
			state: 'off',
			kind: null,
			since: null,
			until: null,
			code: '',
			assignment: '',
			allDay: true,
			at: NOW
		});
	});

	it('is sent as strings, with empty ones for null', () => {
		expect(messageData(timerMessage(lunch, pauses, names, null, NOW))).toEqual({
			type: 'timer',
			state: 'pause',
			kind: 'lunch',
			since: String(at('2026-11-25', '11:52')),
			until: '',
			code: 'Utveckling',
			assignment: 'Exempeluppdrag',
			allDay: '0',
			at: String(NOW)
		});
	});
});

describe('noticeChanged', () => {
	it('is a change only of the choice, with missing as pauses', () => {
		expect(noticeChanged(pauses, allDay)).toBe(true);
		expect(noticeChanged(null, pauses)).toBe(false);
		expect(noticeChanged(allDay, allDay)).toBe(false);
	});
});

const device = (id: string, kind: Device['kind'], fcmToken = `token-${id}`): Device => ({
	id,
	fcmToken,
	label: 'Telefon',
	kind
});

const effectsWith = (devices: Device[], timer: Timer | null, settings: Settings) => {
	const sends: { tokens: readonly string[]; data: Record<string, string> }[] = [];
	const effects: TimerEffects = {
		devices: async () => devices,
		settings: async () => settings,
		timer: async () => timer,
		names: vi.fn(async () => names),
		pauseEndingAt: vi.fn(async () => ({ id: 'b1', end: errand.start, ...errandBreak })),
		send: async (tokens, data) => {
			sends.push({ tokens, data });
			return tokens.filter((t) => t.startsWith('dead'));
		},
		removeDevices: vi.fn(async () => {}),
		info: vi.fn()
	};
	return { effects, sends };
};

describe('sendTimerState', () => {
	it('sends to the shells only, and forgets one whose token is gone', async () => {
		const { effects, sends } = effectsWith(
			[
				device('w1', 'web'),
				device('android-a1', 'android'),
				device('android-b2', 'android', 'dead')
			],
			lunch,
			DEFAULT_SETTINGS
		);
		expect(await sendTimerState('u1', NOW, effects)).toBe('pause');
		expect(sends).toHaveLength(1);
		expect(sends[0]!.tokens).toEqual(['token-android-a1', 'dead']);
		expect(sends[0]!.data.code).toBe('Utveckling');
		expect(effects.removeDevices).toHaveBeenCalledWith('u1', ['android-b2']);
		expect(effects.info).toHaveBeenCalledWith('timerlage: skickad', {
			uid: 'u1',
			state: 'pause',
			devices: 1,
			removed: 1
		});
		expect(effects.pauseEndingAt).not.toHaveBeenCalled();
	});

	it('looks up the pause of its own only for a pause with an end', async () => {
		const { effects, sends } = effectsWith(
			[device('android-a1', 'android')],
			errand,
			DEFAULT_SETTINGS
		);
		await sendTimerState('u1', NOW, effects);
		expect(effects.pauseEndingAt).toHaveBeenCalledWith('u1', errand.start);
		expect(sends[0]!.data).toMatchObject({ kind: 'errand', until: String(errand.start) });
	});

	it('reads and sends nothing for a user without a shell', async () => {
		const { effects, sends } = effectsWith([device('w1', 'web')], lunch, DEFAULT_SETTINGS);
		expect(await sendTimerState('u1', NOW, effects)).toBeNull();
		expect(sends).toEqual([]);
		expect(effects.names).not.toHaveBeenCalled();
	});

	it('sends off without reading names when the timer has stopped', async () => {
		const { effects, sends } = effectsWith(
			[device('android-a1', 'android')],
			null,
			DEFAULT_SETTINGS
		);
		expect(await sendTimerState('u1', NOW, effects)).toBe('off');
		expect(sends[0]!.data.state).toBe('off');
		expect(effects.names).not.toHaveBeenCalled();
	});
});
