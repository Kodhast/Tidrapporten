// The timer's notice in the Android shell (issue 169, decision 0023): each change of the timer, or
// of the choice between pauses and the whole day, sends the shell a data message with what to show.
// The shell draws it and lets the phone count the time, so nothing is sent while the time runs.
// Kotlin decides nothing about time: the message says which notice, from when and until when.
import { isOpenPause, isPaused } from '../../src/domain/timer.ts';
import type {
	Break,
	BreakKind,
	Device,
	Settings,
	Timer,
	UtcMillis
} from '../../src/domain/types.ts';

/** What the shell shows: a pause, the running timer (whole day only), or nothing. */
export type TimerState = 'pause' | 'running' | 'off';

export interface TimerMessage {
	state: TimerState;
	/** The pause's kind; null outside a pause. */
	kind: BreakKind | null;
	/** Where the chronometer counts from: the pause's beginning, or the timer's start. */
	since: UtcMillis | null;
	/** A pause with an end: when the timer goes on (the chronometer counts down to it). */
	until: UtcMillis | null;
	/** The code (or absence) and the assignment, shown only on an unlocked phone. */
	code: string;
	assignment: string;
	/** Whether the shell shows the running timer after a pause with an end is over. */
	allDay: boolean;
	/** When the change happened, so that the shell drops a message that comes after a newer one. */
	at: UtcMillis;
}

export interface TimerNames {
	code: string;
	assignment: string;
}

/**
 * The message for the timer as it is now. A pause with an end is found by its pause of its own,
 * which ends where the timer starts again (ADR 0022); without it the kind is other.
 */
export function timerMessage(
	timer: Timer | null,
	settings: Pick<Settings, 'timerNotice'>,
	names: TimerNames,
	pause: Pick<Break, 'start' | 'kind'> | null,
	now: UtcMillis
): TimerMessage {
	const allDay = settings.timerNotice === 'allDay';
	const off: TimerMessage = {
		state: 'off',
		kind: null,
		since: null,
		until: null,
		code: '',
		assignment: '',
		allDay,
		at: now
	};
	if (!timer) return off;
	if (isOpenPause(timer))
		return {
			...off,
			...names,
			state: 'pause',
			kind: timer.pauseKind ?? 'other',
			since: timer.start
		};
	if (isPaused(timer, now))
		return {
			...off,
			...names,
			state: 'pause',
			kind: pause?.kind ?? 'other',
			since: pause?.start ?? null,
			until: timer.start
		};
	return allDay ? { ...off, ...names, state: 'running', since: timer.start } : off;
}

/** Cloud Messaging carries strings only; an empty string stands for null. */
export const messageData = (message: TimerMessage): Record<string, string> => ({
	type: 'timer',
	state: message.state,
	kind: message.kind ?? '',
	since: message.since === null ? '' : String(message.since),
	until: message.until === null ? '' : String(message.until),
	code: message.code,
	assignment: message.assignment,
	allDay: message.allDay ? '1' : '0',
	at: String(message.at)
});

export interface TimerEffects {
	devices(uid: string): Promise<Device[]>;
	settings(uid: string): Promise<Settings>;
	timer(uid: string): Promise<Timer | null>;
	names(uid: string, timer: Timer): Promise<TimerNames>;
	/** The pause of its own that ends at the instant, if there is one. */
	pauseEndingAt(uid: string, end: UtcMillis): Promise<Break | null>;
	/** Sends to each token; returns the tokens Cloud Messaging no longer knows. */
	send(tokens: readonly string[], data: Record<string, string>): Promise<string[]>;
	removeDevices(uid: string, ids: readonly string[]): Promise<void>;
	info(message: string, fields: Record<string, unknown>): void;
}

/**
 * Sends the timer's state to the user's Android shells. Nothing is read beyond the devices when
 * the user has none. The log holds the uid and the state, never names or times.
 */
export async function sendTimerState(
	uid: string,
	now: UtcMillis,
	effects: TimerEffects
): Promise<TimerState | null> {
	const shells = (await effects.devices(uid)).filter((d) => d.kind === 'android');
	if (shells.length === 0) return null;
	const [timer, settings] = await Promise.all([effects.timer(uid), effects.settings(uid)]);
	const paused = timer !== null && !isOpenPause(timer) && isPaused(timer, now);
	const [names, pause] = await Promise.all([
		timer ? effects.names(uid, timer) : { code: '', assignment: '' },
		paused ? effects.pauseEndingAt(uid, timer.start) : null
	]);
	const message = timerMessage(timer, settings, names, pause, now);
	const gone = new Set(
		await effects.send(
			shells.map((d) => d.fcmToken),
			messageData(message)
		)
	);
	const removed = shells.filter((d) => gone.has(d.fcmToken)).map((d) => d.id);
	if (removed.length > 0) await effects.removeDevices(uid, removed);
	effects.info('timerlage: skickad', {
		uid,
		state: message.state,
		devices: shells.length - removed.length,
		removed: removed.length
	});
	return message.state;
}

/** Whether a change of the settings concerns the notice: only the choice of the whole day does. */
export const noticeChanged = (
	before: Pick<Settings, 'timerNotice'> | null,
	after: Pick<Settings, 'timerNotice'> | null
): boolean => (before?.timerNotice ?? 'pauses') !== (after?.timerNotice ?? 'pauses');
