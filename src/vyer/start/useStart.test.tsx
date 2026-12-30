// @vitest-environment jsdom
// How the start page joins Firestore and the timer's writes (issues 18 and 19), with the data
// layer replaced: the listeners are fed made-up values and the writes are recorded. The same flows
// run against the emulators in test/e2e/timer.e2e.ts and test/e2e/oversikt.e2e.ts.
import { act, cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { StrictMode } from 'react';
import type { Firestore } from 'firebase/firestore';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
	absenceTypes,
	absentAllDay,
	assignment,
	at,
	code,
	receiver,
	receiverReport,
	report,
	scopedReceiver,
	sickLeave,
	work
} from '../../domain/testdata.ts';
import { NO_PAUSES, type DayPauses } from '../../domain/pauser.ts';
import type {
	Assignment,
	Break,
	Entry,
	LegacyReport,
	TimeCode,
	Timer
} from '../../domain/types.ts';
import { pendingShortcut, type PendingShortcut, type ShortcutAction } from '../genvagar';
import { pickTime } from '../tidshjul.test-helper.ts';
import { STOPPED_NOTICE, useStart } from './useStart';

const listeners = vi.hoisted(() => ({
	timer: (() => {}) as (timer: Timer | null) => void,
	entries: (() => {}) as (entries: Entry[]) => void,
	reports: (() => {}) as (reports: LegacyReport[]) => void,
	pause: (() => {}) as (pauses: DayPauses) => void,
	collections: new Map<string, (values: unknown[]) => void>()
}));

vi.mock('../../data/timer.ts', () => ({
	watchTimer: (_db: unknown, _uid: unknown, on: typeof listeners.timer) => {
		listeners.timer = on;
		return () => {};
	},
	watchEntries: (_db: unknown, _uid: unknown, on: typeof listeners.entries) => {
		listeners.entries = on;
		return () => {};
	},
	watchReports: (_db: unknown, _uid: unknown, on: typeof listeners.reports) => {
		listeners.reports = on;
		return () => {};
	}
}));

const pauses = vi.hoisted(() => ({ unmarkDay: vi.fn() }));

vi.mock('../../data/dag.ts', () => ({
	watchDaysAhead: () => () => {},
	watchDayPauses: (_db: unknown, _uid: unknown, _date: string, on: typeof listeners.pause) => {
		listeners.pause = on;
		return () => {};
	},
	unmarkDay: pauses.unmarkDay,
	newEntryId: () => 'ny1',
	newBreakId: () => 'paus-1'
}));

// The receivers on the top level come through `collections` as 'receivers'; their reports per
// period (ADR 0024) through `periodReports`.
vi.mock('../../data/periodrapporter.ts', () => ({
	scopedReceiversPath: 'receivers',
	watchPeriodReports: (_db: unknown, _uid: unknown, _from: string, on: (r: unknown[]) => void) => {
		listeners.collections.set('periodReports', on);
		return () => {};
	}
}));

const noLeaves = vi.hoisted((): unknown[] => []);
vi.mock('../../data/installningar.ts', () => ({
	assignmentsPath: 'assignments',
	absenceTypesPath: 'absenceTypes',
	freeDaysPath: 'freeDays',
	sickLeavesPath: 'sickLeaves',
	employersPath: 'employers',
	codesPath: (id: string) => `assignments/${id}/codes`,
	receiversPath: (id: string) => `assignments/${id}/receivers`,
	watchCollection: (
		_db: unknown,
		_uid: unknown,
		path: string,
		_codec: unknown,
		on: (values: unknown[]) => void
	) => {
		listeners.collections.set(path, on);
		// No sick leaves unless a test feeds them.
		if (path === 'sickLeaves') on(noLeaves);
		return () => {};
	}
}));

const writes = vi.hoisted(() => ({
	startTimer: vi.fn(),
	stopTimer: vi.fn(),
	stopPausedTimer: vi.fn(),
	stopSick: vi.fn(),
	undoStopSick: vi.fn(),
	switchTimer: vi.fn(),
	pauseTimer: vi.fn(),
	moveTimerStart: vi.fn(),
	saveEntry: vi.fn(),
	startOpenPause: vi.fn(),
	savePause: vi.fn(),
	deleteTimerPause: vi.fn(),
	movePause: vi.fn(),
	saveEntries: vi.fn(),
	savePauses: vi.fn()
}));

vi.mock('../../data/skrivning.ts', () => writes);

beforeAll(() => {
	HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
		this.setAttribute('open', '');
	};
	HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) {
		if (!this.hasAttribute('open')) return;
		this.removeAttribute('open');
		this.dispatchEvent(new Event('close'));
	};
});

const NOW = at('2026-11-25', '09:47');

beforeEach(() => {
	// Only the clock stands still; the timers run, so that Testing Library's clicks can wait.
	vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
	for (const write of Object.values(writes)) write.mockReset().mockResolvedValue(undefined);
	pauses.unmarkDay.mockReset().mockResolvedValue(undefined);
	listeners.collections.clear();
});

afterEach(() => {
	cleanup();
	vi.useRealTimers();
});

/** The same in every render, as in the app: another one starts the listeners again. */
const db = {} as Firestore;

function Harness({
	online = true,
	shortcut = null
}: {
	online?: boolean;
	shortcut?: PendingShortcut | null;
}) {
	const start = useStart(db, 'testperson-1', online, null, shortcut);
	return (
		<>
			{start.view}
			{start.action && (
				<button type="button" onClick={start.action.onPress}>
					{start.action.label}
				</button>
			)}
		</>
	);
}

const a1 = assignment({ id: 'a1', name: 'Uppdrag A' });
const codes: TimeCode[] = [
	code('c1', { name: 'Utveckling', order: 0 }),
	code('c2', { name: 'Möten', order: 1 })
];

const feed = (values: {
	timer?: Timer | null;
	assignments?: Assignment[];
	codes?: TimeCode[];
	entries?: Entry[];
	reports?: LegacyReport[];
}) => {
	act(() => {
		listeners.timer(values.timer ?? null);
		listeners.collections.get('assignments')?.(values.assignments ?? [a1]);
		listeners.collections.get('absenceTypes')?.(absenceTypes);
		listeners.collections.get('receivers')?.([]);
		listeners.collections.get('freeDays')?.([]);
		listeners.collections.get('employers')?.([]);
		listeners.entries(values.entries ?? []);
		listeners.pause(NO_PAUSES);
	});
	// The codes and receivers are followed once the assignments have come.
	act(() => {
		listeners.collections.get('assignments/a1/codes')?.(values.codes ?? codes);
		listeners.collections.get('assignments/a1/receivers')?.([receiver()]);
		listeners.reports(values.reports ?? []);
	});
};

const running = (start: number, codeId = 'c1'): Timer => ({
	assignmentId: 'a1',
	subject: { kind: 'code', codeId },
	start
});

const user = () => userEvent.setup();

describe('useStart', () => {
	it('offers no start until the timer, assignments and codes have come', () => {
		render(<Harness />);
		expect(screen.queryByRole('button', { name: 'Starta timern' })).toBeNull();
		act(() => listeners.timer(null));
		act(() => listeners.collections.get('assignments')!([a1]));
		expect(screen.queryByRole('button', { name: 'Starta timern' })).toBeNull();
		act(() => listeners.collections.get('assignments/a1/codes')!(codes));
		expect(screen.queryByRole('button', { name: 'Starta timern' })).toBeNull();
		act(() => listeners.reports([]));
		expect(screen.queryByRole('button', { name: 'Starta timern' })).toBeNull();
		// The receivers on the top level decide whether a period locks the day (ADR 0024).
		act(() => listeners.collections.get('receivers')!([]));
		expect(screen.queryByRole('button', { name: 'Starta timern' })).toBeNull();
		act(() => listeners.entries([]));
		expect(screen.getByRole('button', { name: 'Starta timern' })).toBeTruthy();
	});

	it('starts with the latest interval’s code', async () => {
		render(<Harness />);
		feed({ entries: [work('2026-11-24', '13:00', '16:00', 'c2')] });
		expect(screen.getByRole('button', { name: /^Byt tidkod, nu Möten/ })).toBeTruthy();
		await user().click(screen.getByRole('button', { name: 'Starta timern' }));
		expect(writes.startTimer).toHaveBeenCalledWith({}, 'testperson-1', {
			assignmentId: 'a1',
			subject: { kind: 'code', codeId: 'c2' },
			start: NOW
		});
	});

	it('starts with the code picked in the list', async () => {
		const u = user();
		render(<Harness />);
		feed({});
		await u.click(screen.getByRole('button', { name: /^Byt tidkod/ }));
		await u.click(screen.getByRole('button', { name: /^Möten/ }));
		expect(writes.switchTimer).not.toHaveBeenCalled();
		await u.click(screen.getByRole('button', { name: 'Starta timern' }));
		expect(writes.startTimer.mock.calls[0]![2]).toMatchObject({
			subject: { kind: 'code', codeId: 'c2' }
		});
	});

	it('stops a running timer now, with the known reports', async () => {
		render(<Harness />);
		const timer = running(at('2026-11-25', '08:05'));
		feed({ timer });
		const reports = [report('2026-W48', 'draft', [0, 0, 0, 0, 0, 0, 0])];
		act(() => listeners.reports(reports));
		await user().click(screen.getByRole('button', { name: 'Stoppa timern' }));
		expect(writes.stopTimer).toHaveBeenCalledWith({}, 'testperson-1', timer, NOW, reports);
	});

	describe('going home sick (issue 187)', () => {
		const sickType = {
			id: 'sjukdom',
			name: 'Sjukdom',
			counting: 'fillsNorm' as const,
			archived: false,
			order: 3
		};
		const feedSick = (values: Parameters<typeof feed>[0], type = sickType) => {
			feed(values);
			act(() => listeners.collections.get('absenceTypes')!([...absenceTypes, type]));
		};
		const timer = running(at('2026-11-25', '08:47'));
		const goHome = () => screen.getByRole('button', { name: 'Gå hem sjuk' });
		const sickOf = (minutes: number, assignmentId = 'a1') => ({
			id: 'ny1',
			assignmentId,
			subject: { kind: 'absence', absenceTypeId: 'sjukdom' },
			time: { kind: 'duration', date: '2026-11-25', minutes },
			note: ''
		});

		it('stops the timer, fills the day to the norm, and takes it back with Ångra', async () => {
			render(<Harness />);
			feedSick({ timer, entries: [work('2026-11-25', '06:00', '08:00')] });
			await user().click(goHome());
			const stop = { timer, at: NOW, sick: [sickOf(300)], current: null };
			expect(writes.stopSick).toHaveBeenCalledWith({}, 'testperson-1', stop, [], null);
			expect(screen.getByRole('status').textContent).toContain('Timern stoppad, 5 h sjuk');
			await user().click(screen.getByRole('button', { name: 'Ångra' }));
			expect(writes.undoStopSick).toHaveBeenCalledWith({}, 'testperson-1', stop, []);
			expect(screen.queryByText(/5 h sjuk/)).toBeNull();
		});

		it('only stops the timer when the norm is reached, and says so', async () => {
			render(<Harness />);
			feedSick({ timer, entries: [work('2026-11-25', '00:00', '08:00')] });
			await user().click(goHome());
			expect(writes.stopSick.mock.calls[0]![2]).toMatchObject({ sick: [] });
			expect(screen.getByText('Timern stoppad. Inget kvar av dagens norm')).toBeTruthy();
		});

		it('fills the day the work began when the timer has passed midnight', async () => {
			vi.setSystemTime(at('2026-11-25', '00:10'));
			render(<Harness />);
			feedSick({ timer: running(at('2026-11-24', '18:00')) });
			await user().click(goHome());
			expect(writes.stopSick.mock.calls[0]![2]).toMatchObject({
				sick: [{ time: { kind: 'duration', date: '2026-11-24', minutes: 120 } }]
			});
		});

		it('works in an open pause, without counting the pause', async () => {
			render(<Harness />);
			const start = at('2026-11-25', '09:00');
			feedSick({
				timer: { ...running(start), pausedSince: start, pauseKind: 'lunch' },
				entries: [work('2026-11-25', '08:00', '09:00')]
			});
			await user().click(goHome());
			expect(writes.stopSick.mock.calls[0]![2]).toMatchObject({ sick: [sickOf(420)] });
		});

		it('shares the time over the employer’s assignments by their norm', async () => {
			render(<Harness />);
			const half = (id: string) =>
				assignment({
					id,
					employerId: 'g1',
					terms: [{ from: '2026-11-02', scopePercent: 50, workdayMinutes: 480 }]
				});
			feedSick({ timer, assignments: [half('a1'), half('a2')] });
			act(() => {
				listeners.collections.get('assignments/a2/codes')!([]);
				listeners.collections.get('receivers')!([scopedReceiver()]);
			});
			act(() => listeners.collections.get('periodReports')!([]));
			await user().click(goHome());
			expect(writes.stopSick.mock.calls[0]![2]).toMatchObject({
				sick: [sickOf(210), sickOf(210, 'a2')]
			});
		});

		it('waits for the network in a sent week, also from a pause', async () => {
			render(<Harness online={false} />);
			const start = at('2026-11-25', '09:00');
			feedSick({
				timer: { ...running(start), pausedSince: start, pauseKind: 'lunch' },
				reports: [report('2026-W48', 'sent', [480, 480, 480, 480, 480, 0, 0])]
			});
			await user().click(goHome());
			expect(writes.stopSick).not.toHaveBeenCalled();
			expect(screen.getByText('Tiden är skickad')).toBeTruthy();
		});

		it('says a refused write, and offers nothing to take back', async () => {
			writes.stopSick.mockRejectedValue(new Error('permission-denied'));
			render(<Harness />);
			feedSick({ timer });
			await user().click(goHome());
			expect(await screen.findByText('Det gick inte att spara timern')).toBeTruthy();
			expect(screen.queryByRole('button', { name: 'Ångra' })).toBeNull();
		});

		it('is not offered without a timer, for a forgotten one or with the type archived', () => {
			const { unmount } = render(<Harness />);
			feedSick({ timer: null });
			expect(screen.queryByRole('button', { name: 'Gå hem sjuk' })).toBeNull();
			feedSick({ timer: running(at('2026-11-24', '20:00')) });
			expect(screen.queryByRole('button', { name: 'Gå hem sjuk' })).toBeNull();
			unmount();
			render(<Harness />);
			feedSick({ timer }, { ...sickType, archived: true });
			expect(screen.queryByRole('button', { name: 'Gå hem sjuk' })).toBeNull();
		});
	});

	describe('with receivers on the top level (ADR 0024)', () => {
		// The employer's receiver has been sent the period 23–25 November, which holds today.
		const employed = assignment({ id: 'a1', name: 'Uppdrag A', employerId: 'g1' });
		const sent = receiverReport('2026-11-23', '2026-11-25', 'sent');
		const feedPeriods = (timer: Timer, reports = [sent]) => {
			feed({ timer, assignments: [employed] });
			act(() => listeners.collections.get('receivers')!([scopedReceiver()]));
			act(() => listeners.collections.get('periodReports')!(reports));
		};

		it('waits for the reports per period before it offers anything', () => {
			render(<Harness />);
			feed({ timer: null, assignments: [employed] });
			act(() => listeners.collections.get('receivers')!([scopedReceiver()]));
			expect(screen.queryByRole('button', { name: 'Starta timern' })).toBeNull();
			act(() => listeners.collections.get('periodReports')!([]));
			expect(screen.getByRole('button', { name: 'Starta timern' })).toBeTruthy();
		});

		it('stops the timer with the periods that lock, so that the stop is logged', async () => {
			render(<Harness />);
			const timer = running(at('2026-11-25', '08:05'));
			feedPeriods(timer);
			await user().click(screen.getByRole('button', { name: 'Stoppa timern' }));
			expect(writes.stopTimer).toHaveBeenCalledWith({}, 'testperson-1', timer, NOW, {
				weeks: [],
				periods: { assignments: [employed], receivers: [scopedReceiver()], reports: [sent] }
			});
		});

		it('blocks a stop into a sent period offline, and not into an open day', async () => {
			const view = render(<Harness online={false} />);
			feedPeriods(running(at('2026-11-25', '08:05')));
			await user().click(screen.getByRole('button', { name: 'Stoppa timern' }));
			expect(writes.stopTimer).not.toHaveBeenCalled();
			view.unmount();

			render(<Harness online={false} />);
			feedPeriods(running(at('2026-11-25', '08:05')), [
				receiverReport('2026-11-16', '2026-11-22', 'sent')
			]);
			await user().click(screen.getByRole('button', { name: 'Stoppa timern' }));
			expect(writes.stopTimer).toHaveBeenCalledOnce();
		});
	});

	describe('a pause on the timer (issue 95)', () => {
		it('puts a lunch on the running timer from now, as a pause of its own (ADR 0022)', async () => {
			const u = user();
			render(<Harness />);
			const timer = running(at('2026-11-25', '08:05'));
			feed({ timer });
			await u.click(screen.getByRole('button', { name: 'Lunch' }));
			await u.click(screen.getByRole('button', { name: 'Lunch 09:47–10:17' }));
			expect(writes.pauseTimer).toHaveBeenCalledWith(
				{},
				'testperson-1',
				timer,
				{ from: NOW, until: at('2026-11-25', '10:17') },
				'lunch',
				[],
				null
			);
		});

		it('ends the old mark of the day, and keeps its other gaps as pauses (ADR 0022)', async () => {
			const u = user();
			render(<Harness />);
			feed({
				timer: running(at('2026-11-25', '08:05')),
				entries: [work('2026-11-25', '06:00', '07:00')]
			});
			act(() => listeners.pause({ breaks: [], marked: true }));
			await u.click(screen.getByRole('button', { name: 'Lunch' }));
			await u.click(screen.getByRole('button', { name: 'Lunch 09:47–10:17' }));
			expect(writes.pauseTimer.mock.calls[0]![6]).toEqual({
				date: '2026-11-25',
				gaps: [{ start: at('2026-11-25', '07:00'), end: at('2026-11-25', '08:05') }]
			});
		});

		it('shows the pause, comes back now, and stops without an interval', async () => {
			const u = user();
			render(<Harness />);
			const timer = running(at('2026-11-25', '10:15'));
			const pause: Break = {
				id: 'timer-x',
				start: at('2026-11-25', '09:45'),
				end: at('2026-11-25', '10:15'),
				kind: 'lunch'
			};
			feed({ timer, entries: [{ ...work('2026-11-25', '08:05', '09:45'), id: 'timer-1' }] });
			act(() => listeners.pause({ breaks: [pause], marked: false }));
			expect(screen.getByText('Paus till 10:15')).toBeTruthy();
			expect(screen.getByText('1 h 40')).toBeTruthy();
			expect(screen.queryByRole('button', { name: 'Lunch' })).toBeNull();
			await u.click(screen.getByRole('button', { name: 'Tillbaka nu' }));
			expect(writes.moveTimerStart).toHaveBeenCalledWith(
				{},
				'testperson-1',
				timer,
				NOW,
				pause,
				null
			);
			await u.click(screen.getByRole('button', { name: 'Ändra pausen' }));
			await u.click(screen.getByRole('radio', { name: '1 h' }));
			await u.click(screen.getByRole('button', { name: 'Spara' }));
			expect(writes.savePause).toHaveBeenLastCalledWith(
				{},
				'testperson-1',
				timer,
				{ ...work('2026-11-25', '08:05', '09:45'), id: 'timer-1' },
				at('2026-11-25', '09:45'),
				at('2026-11-25', '10:45'),
				[],
				pause,
				null
			);
			await u.click(screen.getByRole('button', { name: 'Stoppa timern' }));
			expect(writes.stopPausedTimer).toHaveBeenCalledWith(
				{},
				'testperson-1',
				timer,
				NOW,
				pause,
				null
			);
			expect(writes.stopTimer).not.toHaveBeenCalled();
		});

		it('stops without an interval in the pause’s last minute, from the button and the shortcut', async () => {
			const u = user();
			const timer = running(NOW + 30_000);
			render(<Harness />);
			feed({ timer });
			await u.click(screen.getByRole('button', { name: 'Stoppa timern' }));
			expect(writes.stopPausedTimer).toHaveBeenCalledTimes(1);
			cleanup();
			render(<Harness shortcut={pendingShortcut('stoppa')} />);
			feed({ timer });
			expect(writes.stopPausedTimer).toHaveBeenCalledTimes(2);
			expect(writes.stopTimer).not.toHaveBeenCalled();
		});
	});

	describe('an open pause (issue 115)', () => {
		const lunchTime = at('2026-11-25', '11:52');

		it('starts a lunch with one press inside lunchtime, and an errand always', async () => {
			vi.setSystemTime(lunchTime);
			const u = user();
			render(<Harness />);
			const timer = running(at('2026-11-25', '08:05'));
			feed({ timer });
			await u.click(screen.getByRole('button', { name: 'Lunch' }));
			expect(screen.queryByRole('dialog')).toBeNull();
			expect(writes.startOpenPause).toHaveBeenCalledWith(
				{},
				'testperson-1',
				timer,
				'lunch',
				lunchTime,
				[]
			);
			vi.setSystemTime(at('2026-11-25', '15:10'));
			await u.click(screen.getByRole('button', { name: 'Ärende' }));
			expect(writes.startOpenPause.mock.calls[1]![3]).toBe('errand');
		});

		it('blocks the press into a sent week offline', async () => {
			vi.setSystemTime(lunchTime);
			render(<Harness online={false} />);
			feed({ timer: running(at('2026-11-25', '08:05')) });
			act(() => listeners.reports([report('2026-W48', 'sent', [0, 0, 0, 0, 0, 0, 0])]));
			await user().click(screen.getByRole('button', { name: 'Ärende' }));
			expect(writes.startOpenPause).not.toHaveBeenCalled();
			expect(screen.getByText('Tiden är skickad')).toBeTruthy();
		});

		it('counts the pause, comes back now, changes, deletes and stops it', async () => {
			vi.setSystemTime(at('2026-11-25', '12:10'));
			const u = user();
			render(<Harness />);
			const open: Timer = {
				...running(lunchTime),
				pausedSince: lunchTime,
				pauseKind: 'lunch'
			};
			const before = { ...work('2026-11-25', '08:15', '11:52'), id: 'timer-1' };
			feed({ timer: open, entries: [before] });
			expect(screen.getByText('Lunch sedan 11:52')).toBeTruthy();
			expect(screen.getByText('18 min')).toBeTruthy();
			expect(screen.getByText('11:52–')).toBeTruthy();
			expect(screen.queryByRole('button', { name: 'Lunch' })).toBeNull();
			await u.click(screen.getByRole('button', { name: 'Tillbaka nu' }));
			expect(writes.moveTimerStart).toHaveBeenCalledWith(
				{},
				'testperson-1',
				open,
				at('2026-11-25', '12:10'),
				null,
				null
			);
			// The pause's row opens the same sheet as Ändra pausen.
			await u.click(screen.getByRole('button', { name: /^11:52–/ }));
			// Radera pausen asks first, as a swipe does.
			await u.click(screen.getByRole('button', { name: 'Radera pausen' }));
			const question = screen.getByRole('alertdialog', { name: 'Radera pausen?' });
			await u.click(within(question).getByRole('button', { name: 'Radera' }));
			expect(writes.deleteTimerPause).toHaveBeenCalledWith(
				{},
				'testperson-1',
				open,
				before,
				[],
				'',
				null
			);
			await u.click(screen.getByRole('button', { name: 'Stoppa timern' }));
			expect(writes.stopPausedTimer).toHaveBeenCalledWith(
				{},
				'testperson-1',
				open,
				at('2026-11-25', '12:10'),
				null,
				null
			);
			expect(writes.stopTimer).not.toHaveBeenCalled();
		});

		it('ends the old mark of the day when the pause is written, and keeps its gaps as pauses (ADR 0022)', async () => {
			vi.setSystemTime(at('2026-11-25', '12:10'));
			const u = user();
			render(<Harness />);
			const open: Timer = { ...running(lunchTime), pausedSince: lunchTime, pauseKind: 'lunch' };
			feed({
				timer: open,
				entries: [work('2026-11-25', '07:00', '08:00'), work('2026-11-25', '08:15', '11:52')]
			});
			act(() => listeners.pause({ breaks: [], marked: true }));
			await u.click(screen.getByRole('button', { name: 'Tillbaka nu' }));
			expect(writes.moveTimerStart.mock.calls[0]![5]).toEqual({
				date: '2026-11-25',
				gaps: [{ start: at('2026-11-25', '08:00'), end: at('2026-11-25', '08:15') }]
			});
		});

		it('changes the code in a pause without writing the pause as work', async () => {
			vi.setSystemTime(at('2026-11-25', '12:10'));
			const u = user();
			render(<Harness />);
			const open: Timer = { ...running(lunchTime), pausedSince: lunchTime, pauseKind: 'lunch' };
			feed({ timer: open });
			await u.click(screen.getByRole('button', { name: /^Byt tidkod/ }));
			await u.click(screen.getByRole('button', { name: /^Möten/ }));
			expect(writes.switchTimer.mock.calls[0]![2]).toBe(open);
		});

		it('asks a pause over ten hours when it ended, and comes back then', async () => {
			const u = user();
			render(<Harness />);
			const since = at('2026-11-24', '22:05');
			const open: Timer = { ...running(since), pausedSince: since, pauseKind: 'errand' };
			feed({ timer: open });
			const dialog = screen.getByRole('alertdialog', { name: 'Pausen har pågått i 11 h 42 min' });
			expect(dialog.textContent).toContain('Ärende började 22:05. När slutade pausen?');
			await u.click(screen.getByRole('button', { name: 'Tillbaka 22:35' }));
			expect(writes.moveTimerStart).toHaveBeenCalledWith(
				{},
				'testperson-1',
				open,
				at('2026-11-24', '22:35'),
				null,
				null
			);
			// The stop writes nothing, so it does not ask first.
			await u.click(screen.getByRole('button', { name: 'Stoppa timern' }));
			expect(writes.stopPausedTimer).toHaveBeenCalled();
		});

		it('only empties the timer for a pause that ended more than a day ago', async () => {
			const u = user();
			render(<Harness />);
			const since = at('2026-11-23', '12:00');
			feed({ timer: { ...running(since), pausedSince: since, pauseKind: 'lunch' } });
			await u.click(screen.getByRole('button', { name: 'Tillbaka 12:30' }));
			expect(writes.moveTimerStart).not.toHaveBeenCalled();
			expect(writes.stopPausedTimer).toHaveBeenCalledWith(
				{},
				'testperson-1',
				{ ...running(since), pausedSince: since, pauseKind: 'lunch' },
				at('2026-11-23', '12:30'),
				null,
				null
			);
		});
	});

	describe('today’s rows (issue 115)', () => {
		it('opens an interval’s sheet with one press', async () => {
			const u = user();
			render(<Harness />);
			feed({ entries: [work('2026-11-25', '07:00', '08:00')] });
			await u.click(screen.getByRole('button', { name: /^07:00–08:00/ }));
			expect(screen.getByRole('dialog', { name: 'Ändra intervall' })).toBeTruthy();
		});

		it('opens a pause on a paused day, and moves it', async () => {
			const u = user();
			render(<Harness />);
			const first = { ...work('2026-11-25', '06:00', '07:00'), id: 'e1' };
			const second = { ...work('2026-11-25', '07:30', '09:00'), id: 'e2' };
			feed({ entries: [first, second] });
			act(() => listeners.pause({ breaks: [], marked: true }));
			await u.click(screen.getByRole('button', { name: /^Paus 07:00–07:30/ }));
			const sheet = screen.getByRole('dialog', { name: 'Paus' });
			await pickTime(u, 'Slutade', '07:15');
			await u.click(within(sheet).getByRole('button', { name: 'Spara' }));
			expect(writes.movePause).toHaveBeenCalledWith(
				{},
				'testperson-1',
				first,
				second,
				at('2026-11-25', '07:00'),
				at('2026-11-25', '07:15'),
				[],
				'',
				null,
				{
					before: null,
					after: {
						id: 'paus-1',
						kind: 'other',
						start: at('2026-11-25', '07:00'),
						end: at('2026-11-25', '07:15')
					},
					marked: { date: '2026-11-25', gaps: [] }
				}
			);
		});

		it('adds a lunch on a day without work (issue 210)', async () => {
			localStorage.clear();
			const u = user();
			render(<Harness />);
			feed({ entries: [] });
			await u.click(screen.getByRole('button', { name: 'Lägg till paus' }));
			await u.click(screen.getByRole('button', { name: 'Spara' }));
			expect(writes.savePauses).toHaveBeenCalledWith({}, 'testperson-1', {
				before: null,
				after: {
					id: 'paus-1',
					start: at('2026-11-25', '09:17'),
					end: at('2026-11-25', '09:47'),
					kind: 'lunch'
				},
				marked: null
			});
		});

		it('adds a pause on the running timer (issue 210)', async () => {
			localStorage.clear();
			const u = user();
			render(<Harness />);
			const timer = running(at('2026-11-25', '08:05'));
			feed({ timer });
			await u.click(screen.getByRole('button', { name: 'Lägg till paus' }));
			const sheet = screen.getByRole('dialog', { name: 'Ny paus' });
			expect(
				within(sheet).getByText('Dras av från timern, som går vidare från 09:47.')
			).toBeTruthy();
			await u.click(within(sheet).getByRole('button', { name: 'Spara' }));
			expect(writes.pauseTimer).toHaveBeenCalledWith(
				{},
				'testperson-1',
				timer,
				{ from: at('2026-11-25', '09:17'), until: at('2026-11-25', '09:47') },
				'lunch',
				[],
				null
			);
		});

		it('offline, a pause on a timer in sent time is not saved (issue 210)', async () => {
			localStorage.clear();
			const u = user();
			render(<Harness online={false} />);
			feed({
				timer: running(at('2026-11-25', '08:05')),
				reports: [report('2026-W48', 'sent', [0, 0, 0, 0, 0, 0, 0])]
			});
			await u.click(screen.getByRole('button', { name: 'Lägg till paus' }));
			const sheet = screen.getByRole('dialog', { name: 'Ny paus' });
			expect(within(sheet).getByText('Ingen uppkoppling')).toBeTruthy();
			expect(within(sheet).getByRole('button', { name: 'Spara' })).toHaveProperty('disabled', true);
		});

		it('puts a lunch into a saved interval afterwards, which is split around it (issue 168)', async () => {
			localStorage.clear();
			const u = user();
			render(<Harness />);
			const day = { ...work('2026-11-25', '07:20', '09:40'), id: 'e1' };
			feed({ entries: [day] });
			await u.click(screen.getByRole('button', { name: /^07:20–09:40/ }));
			await u.click(screen.getByRole('button', { name: 'Ärende' }));
			const sheet = screen.getByRole('dialog', { name: 'Ärende' });
			expect(
				within(sheet).getByText('Räknas av från 07:20–09:40, som delas runt pausen.')
			).toBeTruthy();
			await u.click(within(sheet).getByRole('button', { name: 'Ärende 08:15–08:45' }));
			expect(writes.saveEntries).toHaveBeenCalledWith(
				{},
				'testperson-1',
				[
					[
						day,
						{
							...day,
							time: {
								kind: 'interval',
								start: at('2026-11-25', '07:20'),
								end: at('2026-11-25', '08:15')
							}
						}
					],
					[
						null,
						{
							...day,
							id: 'ny1',
							time: {
								kind: 'interval',
								start: at('2026-11-25', '08:45'),
								end: at('2026-11-25', '09:40')
							}
						}
					]
				],
				[],
				'',
				{
					before: null,
					after: {
						id: 'paus-1',
						kind: 'errand',
						start: at('2026-11-25', '08:15'),
						end: at('2026-11-25', '08:45')
					},
					marked: null
				}
			);
		});

		it('a lunch put into an interval on a paused day ends the day’s old mark (issue 168)', async () => {
			localStorage.clear();
			const u = user();
			render(<Harness />);
			const first = { ...work('2026-11-25', '06:00', '07:00'), id: 'e1' };
			const second = { ...work('2026-11-25', '07:30', '09:00'), id: 'e2' };
			feed({ entries: [first, second] });
			act(() => listeners.pause({ breaks: [], marked: true }));
			await u.click(screen.getByRole('button', { name: /^07:30–09:00/ }));
			await u.click(screen.getByRole('button', { name: 'Lunch' }));
			const sheet = screen.getByRole('dialog', { name: 'Lunch' });
			// 11:30 does not fit: the lunch is moved to the interval's last half hour.
			await u.click(within(sheet).getByRole('button', { name: 'Lunch 08:30–09:00' }));
			expect(writes.saveEntries).toHaveBeenCalledWith(
				{},
				'testperson-1',
				[
					[
						second,
						{
							...second,
							time: {
								kind: 'interval',
								start: at('2026-11-25', '07:30'),
								end: at('2026-11-25', '08:30')
							}
						}
					]
				],
				[],
				'',
				expect.objectContaining({
					marked: {
						date: '2026-11-25',
						gaps: [{ start: at('2026-11-25', '07:00'), end: at('2026-11-25', '07:30') }]
					}
				})
			);
		});

		it('a change of kind alone needs no reason in a sent week (issue 168)', async () => {
			const u = user();
			render(<Harness />);
			const first = { ...work('2026-11-25', '06:00', '07:00'), id: 'e1' };
			const second = { ...work('2026-11-25', '07:30', '09:00'), id: 'e2' };
			feed({ entries: [first, second] });
			act(() => listeners.reports([report('2026-W48', 'sent', [0, 0, 0, 0, 0, 0, 0])]));
			act(() => listeners.pause({ breaks: [], marked: true }));
			await u.click(screen.getByRole('button', { name: /^Paus 07:00–07:30/ }));
			const sheet = screen.getByRole('dialog', { name: 'Paus' });
			expect(within(sheet).getByText('Tiden är skickad')).toBeTruthy();
			await u.click(within(sheet).getByRole('radio', { name: 'Ärende' }));
			await u.click(
				within(screen.getByRole('dialog', { name: 'Ärende' })).getByRole('button', {
					name: 'Spara'
				})
			);
			expect(writes.movePause).not.toHaveBeenCalled();
			expect(writes.savePauses).toHaveBeenCalledWith(
				{},
				'testperson-1',
				expect.objectContaining({ after: expect.objectContaining({ kind: 'errand' }) })
			);
		});

		it('makes a pause a lunch without moving the intervals around it (issue 168)', async () => {
			const u = user();
			render(<Harness />);
			const first = { ...work('2026-11-25', '06:00', '07:00'), id: 'e1' };
			const second = { ...work('2026-11-25', '07:30', '09:00'), id: 'e2' };
			feed({ entries: [first, second] });
			act(() => listeners.pause({ breaks: [], marked: true }));
			await u.click(screen.getByRole('button', { name: /^Paus 07:00–07:30/ }));
			await u.click(screen.getByRole('radio', { name: 'Lunch' }));
			const sheet = screen.getByRole('dialog', { name: 'Lunch' });
			await u.click(within(sheet).getByRole('button', { name: 'Spara' }));
			expect(writes.movePause).not.toHaveBeenCalled();
			expect(writes.savePauses).toHaveBeenCalledWith({}, 'testperson-1', {
				before: null,
				after: {
					id: 'paus-1',
					kind: 'lunch',
					start: at('2026-11-25', '07:00'),
					end: at('2026-11-25', '07:30')
				},
				marked: { date: '2026-11-25', gaps: [] }
			});
		});

		it('fills a pause or takes the day’s mark away from its sheet', async () => {
			const u = user();
			render(<Harness />);
			feed({
				entries: [work('2026-11-25', '06:00', '07:00'), work('2026-11-25', '07:30', '09:00')]
			});
			act(() => listeners.pause({ breaks: [], marked: true }));
			await u.click(screen.getByRole('button', { name: /^Paus 07:00–07:30/ }));
			await u.click(
				within(screen.getByRole('dialog', { name: 'Paus' })).getByRole('button', {
					name: 'Ingen paus i dag'
				})
			);
			expect(pauses.unmarkDay).toHaveBeenCalledWith({}, 'testperson-1', '2026-11-25');
			expect(screen.queryByRole('dialog', { name: 'Paus' })).toBeNull();

			await u.click(screen.getByRole('button', { name: /^Paus 07:00–07:30/ }));
			await u.click(
				within(screen.getByRole('dialog', { name: 'Paus' })).getByRole('button', { name: 'Fyll i' })
			);
			expect(screen.queryByRole('dialog', { name: 'Paus' })).toBeNull();
			expect(screen.getByRole('dialog', { name: 'Nytt intervall' })).toBeTruthy();
		});
	});

	it('changes the code of a running timer from now', async () => {
		const u = user();
		render(<Harness />);
		const timer = running(at('2026-11-25', '08:05'));
		feed({ timer });
		await u.click(screen.getByRole('button', { name: /^Byt tidkod/ }));
		await u.click(screen.getByRole('button', { name: /^Möten/ }));
		expect(writes.switchTimer).toHaveBeenCalledWith(
			{},
			'testperson-1',
			timer,
			{ assignmentId: 'a1', subject: { kind: 'code', codeId: 'c2' } },
			NOW,
			[]
		);
	});

	it('changes the code from an earlier time (issue 117)', async () => {
		const u = user();
		render(<Harness />);
		const timer = running(at('2026-11-25', '08:05'));
		feed({ timer });
		await u.click(screen.getByRole('button', { name: /^Byt tidkod/ }));
		await pickTime(u, 'Från', '09:30');
		await u.click(screen.getByRole('button', { name: /^Möten/ }));
		expect(writes.switchTimer.mock.calls[0]![4]).toBe(at('2026-11-25', '09:30'));
	});

	it('after a stop offers to change the end, which opens the interval, for six seconds (issue 117)', async () => {
		const u = user();
		render(<Harness />);
		const timer = running(at('2026-11-25', '08:05'));
		feed({ timer });
		await u.click(screen.getByRole('button', { name: 'Stoppa timern' }));
		const written = { ...work('2026-11-25', '08:05', '09:47'), id: `timer-${timer.start}` };
		act(() => {
			listeners.timer(null);
			listeners.entries([written]);
		});
		expect(screen.getByRole('status').textContent).toContain('Timern stoppad 09:47');
		await u.click(screen.getByRole('button', { name: 'Ändra sluttid' }));
		expect(screen.getByRole('dialog', { name: 'Ändra intervall' })).toBeTruthy();
		expect(screen.queryByRole('status')).toBeNull();
	});

	it('takes the notice away when the stop is refused', async () => {
		writes.stopTimer.mockRejectedValue(new Error('permission-denied'));
		render(<Harness />);
		feed({ timer: running(at('2026-11-25', '08:05')) });
		await user().click(screen.getByRole('button', { name: 'Stoppa timern' }));
		expect(await screen.findByText('Det gick inte att spara timern')).toBeTruthy();
		expect(screen.queryByText('Timern stoppad 09:47')).toBeNull();
	});

	it('hides the notice after a stop by itself', async () => {
		vi.useFakeTimers({ now: NOW });
		render(<Harness />);
		feed({ timer: running(at('2026-11-25', '08:05')) });
		act(() => screen.getByRole('button', { name: 'Stoppa timern' }).click());
		expect(screen.getByText('Timern stoppad 09:47')).toBeTruthy();
		act(() => vi.advanceTimersByTime(STOPPED_NOTICE));
		expect(screen.queryByText('Timern stoppad 09:47')).toBeNull();
	});

	it('adds an interval from Idag where the day’s last one ended (issue 117)', async () => {
		const u = user();
		render(<Harness />);
		feed({ entries: [work('2026-11-25', '08:00', '09:00', 'c2')] });
		await u.click(screen.getByRole('button', { name: 'Lägg till intervall' }));
		const sheet = screen.getByRole('dialog', { name: 'Nytt intervall' });
		await u.type(within(sheet).getByRole('textbox', { name: 'Anteckning' }), 'Avstämning');
		await u.click(within(sheet).getByRole('button', { name: 'Spara' }));
		expect(writes.saveEntry).toHaveBeenCalledWith(
			{},
			'testperson-1',
			null,
			expect.objectContaining({
				subject: { kind: 'code', codeId: 'c2' },
				time: { kind: 'interval', start: at('2026-11-25', '09:00'), end: NOW },
				note: 'Avstämning'
			}),
			[],
			''
		);
	});

	it('blocks a stop into a sent week offline, and says why', async () => {
		render(<Harness online={false} />);
		feed({ timer: running(at('2026-11-25', '08:05')) });
		act(() => listeners.reports([report('2026-W48', 'sent', [0, 0, 0, 0, 0, 0, 0])]));
		await user().click(screen.getByRole('button', { name: 'Stoppa timern' }));
		expect(writes.stopTimer).not.toHaveBeenCalled();
		expect(screen.getByText('Tiden är skickad')).toBeTruthy();
	});

	it('blocks a change of code into a sent week offline', async () => {
		const u = user();
		render(<Harness online={false} />);
		feed({ timer: running(at('2026-11-25', '08:05')) });
		act(() => listeners.reports([report('2026-W48', 'sent', [0, 0, 0, 0, 0, 0, 0])]));
		await u.click(screen.getByRole('button', { name: /^Byt tidkod/ }));
		await u.click(screen.getByRole('button', { name: /^Möten/ }));
		expect(writes.switchTimer).not.toHaveBeenCalled();
		expect(screen.getByText('Tiden är skickad')).toBeTruthy();
	});

	it('says so when a write is refused', async () => {
		writes.startTimer.mockRejectedValue(new Error('permission-denied'));
		render(<Harness />);
		feed({});
		await user().click(screen.getByRole('button', { name: 'Starta timern' }));
		expect(await screen.findByText('Det gick inte att spara timern')).toBeTruthy();
	});

	it('asks a forgotten timer when the work ended, and stops at the answer', async () => {
		render(<Harness />);
		// Started 11 h 42 min before NOW: the suggestion is the start plus the eight-hour day.
		const timer = running(at('2026-11-24', '22:05'));
		feed({ timer });
		const dialog = screen.getByRole('alertdialog', { name: 'Timern har gått i 11 h 42 min' });
		expect(dialog.textContent).toContain('Den startades 22:05 i Uppdrag A · Utveckling.');
		// The suggestion stops at midnight, the end of the start day.
		await user().click(screen.getByRole('button', { name: 'Stoppa 00:00' }));
		expect(writes.stopTimer.mock.calls[0]![3]).toBe(at('2026-11-25', '00:00'));
	});

	it('lets a forgotten timer run on until the stop button asks again', async () => {
		const u = user();
		render(<Harness />);
		feed({ timer: running(at('2026-11-24', '22:05')) });
		await u.click(screen.getByRole('button', { name: 'Jag jobbar fortfarande' }));
		expect(screen.queryByRole('alertdialog')).toBeNull();
		await u.click(screen.getByRole('button', { name: 'Stoppa timern' }));
		expect(writes.stopTimer).not.toHaveBeenCalled();
		expect(screen.getByRole('alertdialog')).toBeTruthy();
	});

	it('asks a forgotten timer when the work ended before a change of code', async () => {
		const u = user();
		render(<Harness />);
		feed({ timer: running(at('2026-11-24', '22:05')) });
		await u.click(screen.getByRole('button', { name: 'Jag jobbar fortfarande' }));
		await u.click(screen.getByRole('button', { name: /^Byt tidkod/ }));
		await u.click(screen.getByRole('button', { name: /^Möten/ }));
		expect(writes.switchTimer).not.toHaveBeenCalled();
		expect(screen.getByRole('alertdialog')).toBeTruthy();
	});

	describe('the app icon’s shortcuts (issue 59)', () => {
		const holder = (action: ShortcutAction) => pendingShortcut(action);

		it('starts once with the main button’s code, after the data has come, also in StrictMode', () => {
			const shortcut = holder('starta');
			render(
				<StrictMode>
					<Harness shortcut={shortcut} />
				</StrictMode>
			);
			expect(writes.startTimer).not.toHaveBeenCalled();
			feed({ entries: [work('2026-11-24', '13:00', '16:00', 'c2')] });
			expect(writes.startTimer).toHaveBeenCalledTimes(1);
			expect(writes.startTimer.mock.calls[0]![2]).toMatchObject({
				subject: { kind: 'code', codeId: 'c2' },
				start: NOW
			});
			expect(shortcut.action).toBeNull();
			// A new mount, as after signing out and in again, does not start again.
			cleanup();
			const { rerender } = render(<Harness shortcut={shortcut} />);
			feed({ entries: [] });
			rerender(<Harness shortcut={shortcut} />);
			expect(writes.startTimer).toHaveBeenCalledTimes(1);
		});

		it('stops a running timer, and starts none when one runs', () => {
			const timer = running(at('2026-11-25', '08:05'));
			render(<Harness shortcut={holder('stoppa')} />);
			feed({ timer });
			expect(writes.stopTimer).toHaveBeenCalledWith({}, 'testperson-1', timer, NOW, []);
			cleanup();
			render(<Harness shortcut={holder('starta')} />);
			feed({ timer });
			expect(writes.startTimer).not.toHaveBeenCalled();
		});

		it('waits for the network before a stop into a sent week', () => {
			const timer = running(at('2026-11-25', '08:05'));
			const reports = [report('2026-W48', 'sent', [0, 0, 0, 0, 0, 0, 0])];
			const shortcut = holder('stoppa');
			const { rerender } = render(<Harness online={false} shortcut={shortcut} />);
			feed({ timer, reports });
			expect(writes.stopTimer).not.toHaveBeenCalled();
			expect(shortcut.action).toBe('stoppa');
			rerender(<Harness online shortcut={shortcut} />);
			expect(writes.stopTimer).toHaveBeenCalledTimes(1);
		});

		it('asks a forgotten timer when the work ended instead of stopping', () => {
			render(<Harness shortcut={holder('stoppa')} />);
			feed({ timer: running(at('2026-11-24', '22:05')) });
			expect(writes.stopTimer).not.toHaveBeenCalled();
			expect(screen.getByRole('alertdialog')).toBeTruthy();
		});

		it('ends a pause from the timer notice, and does nothing while the timer runs (issue 169)', () => {
			const since = at('2026-11-25', '09:30');
			const open: Timer = { ...running(since), pausedSince: since, pauseKind: 'errand' };
			render(<Harness shortcut={holder('tillbaka')} />);
			feed({ timer: open });
			expect(writes.moveTimerStart).toHaveBeenCalledWith({}, 'testperson-1', open, NOW, null, null);
			cleanup();
			render(<Harness shortcut={holder('tillbaka')} />);
			feed({ timer: running(at('2026-11-25', '08:05')) });
			expect(writes.moveTimerStart).toHaveBeenCalledTimes(1);
		});

		it('starts a lunch from the timer notice in lunchtime, and asks when outside it (issue 169)', async () => {
			const timer = running(at('2026-11-25', '08:05'));
			render(<Harness shortcut={holder('lunch')} />);
			feed({ timer });
			// 09:47 is before lunchtime: the sheet asks when the lunch was.
			expect(writes.startOpenPause).not.toHaveBeenCalled();
			expect(await screen.findByRole('dialog')).toBeTruthy();
			cleanup();
			vi.setSystemTime(at('2026-11-25', '11:52'));
			render(<Harness shortcut={holder('lunch')} />);
			feed({ timer });
			expect(writes.startOpenPause).toHaveBeenCalledWith(
				{},
				'testperson-1',
				timer,
				'lunch',
				at('2026-11-25', '11:52'),
				[]
			);
		});

		it('does nothing to stop when no timer runs', () => {
			render(<Harness shortcut={holder('stoppa')} />);
			feed({});
			expect(writes.stopTimer).not.toHaveBeenCalled();
			expect(writes.startTimer).not.toHaveBeenCalled();
		});
	});

	it('names a running timer whose code is archived', () => {
		render(<Harness />);
		feed({
			timer: running(at('2026-11-25', '09:00'), 'c3'),
			codes: [...codes, code('c3', { name: 'Gammal kod', archived: true })]
		});
		expect(
			screen.getByRole('button', { name: 'Byt tidkod, nu Gammal kod i Uppdrag A' })
		).toBeTruthy();
	});

	it('takes the block away when the network is back', async () => {
		const { rerender } = render(<Harness online={false} />);
		feed({ timer: running(at('2026-11-25', '08:05')) });
		act(() => listeners.reports([report('2026-W48', 'sent', [0, 0, 0, 0, 0, 0, 0])]));
		await user().click(screen.getByRole('button', { name: 'Stoppa timern' }));
		expect(screen.getByText('Tiden är skickad')).toBeTruthy();
		rerender(<Harness online />);
		expect(screen.queryByText('Tiden är skickad')).toBeNull();
	});

	it('moves the time on at each whole minute', () => {
		vi.useFakeTimers({ now: NOW });
		render(<Harness />);
		feed({ timer: running(at('2026-11-25', '09:00')) });
		expect(screen.getByText('47 min')).toBeTruthy();
		act(() => vi.advanceTimersByTime(60_000));
		expect(screen.getByText('48 min')).toBeTruthy();
	});
});

describe('the overview', () => {
	const weekly = assignment({ id: 'a1', name: 'Uppdrag A', startDate: '2026-11-23' });

	it('shows flex, today against the norm and today’s intervals with the timer', async () => {
		const u = user();
		render(<Harness />);
		// Monday 8 h and Tuesday 9 h, and the timer since 08:05 today (1 h 42 min): 18 h 42 min
		// against 8 + 8 + 1 h 42 min of the norm so far gives +1 h.
		feed({
			assignments: [weekly],
			timer: running(at('2026-11-25', '08:05')),
			entries: [work('2026-11-23', '08:00', '16:00'), work('2026-11-24', '08:00', '17:00')]
		});
		expect(screen.getByText('1 h 42 min av 8 h idag')).toBeTruthy();
		expect(screen.getByText('08:05–')).toBeTruthy();
		expect(screen.getByText('Pågår')).toBeTruthy();
		await u.click(screen.getByRole('button', { name: 'Flex +1,0 h' }));
		const sheet = screen.getByRole('dialog', { name: 'Flex' });
		expect(sheet.textContent).toContain('Veckan 18 h 42 min av 40 h, +1,0 h');
	});

	describe('in a sick leave (issue 187)', () => {
		// Wednesday 2026-11-25: half the day sick.
		const leave = sickLeave({
			employerId: null,
			assignmentId: 'a1',
			from: '2026-11-25',
			steps: [{ from: '2026-11-25', percent: 50, weekdays: [240, 240, 240, 240, 240] }]
		});
		const feedLeave = (values: Parameters<typeof feed>[0], leaves = [leave]) => {
			feed({ assignments: [weekly], ...values });
			act(() => listeners.collections.get('sickLeaves')!(leaves));
		};

		it('counts the sick time and shows it as a row that opens the leave', async () => {
			render(<Harness />);
			feedLeave({ timer: running(at('2026-11-25', '08:47')) });
			// 1 h of the day's 4 h is done at 09:47, so the sick time begins 3 h later.
			expect(screen.getByText('3 h kvar av 4 h')).toBeTruthy();
			expect(screen.getByText('sedan 4 h sjuk')).toBeTruthy();
			// The track, the sick time, the timer and its dot.
			expect(document.querySelectorAll('.hjul__ring circle')).toHaveLength(4);
			expect(screen.queryByText(/av 8 h idag/)).toBeNull();
			expect(screen.getByText('Sjukskrivning 50 %, från cirka 12:47')).toBeTruthy();
			expect(screen.queryByText(/mer än schemat/)).toBeNull();
			await user().click(screen.getByRole('button', { name: /Sjukskrivning 50 %/ }));
			expect(location.hash).toBe('#/sjuk/s1');
		});

		it('warns when the work passes the schedule', () => {
			render(<Harness />);
			feedLeave({ entries: [work('2026-11-25', '04:30', '09:30')] });
			expect(screen.getByText('1 h mer än schemat')).toBeTruthy();
			expect(
				screen.getByText(
					'Du har jobbat 5 h, och schemat är 4 h idag. Flexen blir 1 h högre än planerat.'
				)
			).toBeTruthy();
		});

		it('says how much there is to work before the timer has started', () => {
			render(<Harness />);
			feedLeave({});
			expect(screen.getByText('4 h att jobba idag')).toBeTruthy();
			// Nothing says when the sick time begins: only the wheel's track.
			expect(document.querySelectorAll('.hjul__ring circle')).toHaveLength(1);
			expect(screen.getByText('Sjukskrivning 50 %, efter arbetet')).toBeTruthy();
		});

		it('says the same time from the start of the timer', () => {
			render(<Harness />);
			feedLeave({ timer: running(NOW) });
			expect(screen.getByText('Sjukskrivning 50 %, från cirka 13:47')).toBeTruthy();
		});

		it('keeps what is left in a pause, with the sick row above it', () => {
			const { container } = render(<Harness />);
			feedLeave({
				entries: [work('2026-11-25', '08:00', '09:00')],
				timer: {
					...running(at('2026-11-25', '09:00')),
					pausedSince: at('2026-11-25', '09:00'),
					pauseKind: 'lunch'
				}
			});
			expect(screen.getByText('3 h kvar av 4 h')).toBeTruthy();
			expect(screen.queryByText('sedan 4 h sjuk')).toBeNull();
			const text = container.querySelector('.radlista')!.textContent!;
			expect(text.indexOf('från cirka 12:47')).toBeGreaterThan(-1);
			expect(text.indexOf('från cirka 12:47')).toBeLessThan(text.indexOf('Lunch'));
		});

		it('shows a whole sick day as before, with the mark', () => {
			render(<Harness />);
			feedLeave({}, [sickLeave({ ...leave, steps: sickLeave({ from: leave.from }).steps })]);
			expect(screen.getByText('8 h av 8 h idag')).toBeTruthy();
			expect(screen.getByRole('button', { name: 'Sjuk 100 %' })).toBeTruthy();
			expect(screen.getByText('Sjukskrivning 100 %')).toBeTruthy();
		});

		it('names two leaves on the day, each leading to its own', async () => {
			render(<Harness />);
			const other = { ...weekly, id: 'a2', name: 'Andra uppdraget', order: 1 };
			feedLeave({ assignments: [weekly, other] }, [
				leave,
				{ ...leave, id: 's2', assignmentId: 'a2' }
			]);
			act(() => {
				listeners.collections.get('assignments/a2/codes')?.([]);
				listeners.collections.get('assignments/a2/receivers')?.([]);
			});
			expect(screen.getByText('sedan 8 h sjuk')).toBeTruthy();
			expect(screen.getByRole('button', { name: `Sjuk 50 % · ${weekly.name}` })).toBeTruthy();
			await user().click(screen.getByRole('button', { name: 'Sjuk 50 % · Andra uppdraget' }));
			expect(location.hash).toBe('#/sjuk/s2');
		});

		it('leads from a sick day to a new leave, and to the leave on a day without sick time', async () => {
			render(<Harness />);
			const sick = { ...absentAllDay('2026-11-25', 'sjukdom'), assignmentId: 'a1' };
			feedLeave({ entries: [sick] }, []);
			expect(screen.getByRole('link', { name: 'Sjuk längre än idag?' }).getAttribute('href')).toBe(
				'#/sjuk/ny/2026-11-25'
			);
			const off = {
				...leave,
				steps: [{ ...leave.steps[0]!, weekdays: [null, null, 0, null, null] }]
			};
			feedLeave({ entries: [] }, [off]);
			expect(screen.queryByText('Sjuk längre än idag?')).toBeNull();
			expect(screen.getByText('0 min av 8 h idag')).toBeTruthy();
			await user().click(screen.getByRole('button', { name: 'Sjuk 50 %' }));
			expect(location.hash).toBe('#/sjuk/s1');
		});
	});

	it('marks today’s gap as a pause', async () => {
		render(<Harness />);
		feed({
			assignments: [weekly],
			timer: running(at('2026-11-25', '09:30')),
			entries: [work('2026-11-25', '08:00', '09:00')]
		});
		expect(screen.getByText('Lucka 09:00–09:30')).toBeTruthy();
		await user().click(screen.getByRole('button', { name: 'Paus' }));
		expect(writes.savePauses).toHaveBeenCalledWith({}, 'testperson-1', {
			before: null,
			after: {
				id: 'paus-1',
				start: at('2026-11-25', '09:00'),
				end: at('2026-11-25', '09:30'),
				kind: 'other'
			},
			marked: null
		});
	});

	it('fills today’s gap in the interval sheet with the code before it', async () => {
		const u = user();
		render(<Harness />);
		feed({
			assignments: [weekly],
			timer: running(at('2026-11-25', '09:30')),
			entries: [work('2026-11-25', '08:00', '09:00', 'c2')]
		});
		await u.click(screen.getByRole('button', { name: 'Fyll i' }));
		const sheet = screen.getByRole('dialog', { name: 'Nytt intervall' });
		await u.click(within(sheet).getByRole('button', { name: 'Spara' }));
		expect(writes.saveEntry).toHaveBeenCalledWith(
			{},
			'testperson-1',
			null,
			expect.objectContaining({
				id: 'ny1',
				subject: { kind: 'code', codeId: 'c2' },
				time: { kind: 'interval', start: at('2026-11-25', '09:00'), end: at('2026-11-25', '09:30') }
			}),
			[],
			''
		);
	});

	it('counts the reports not sent for ended weeks', () => {
		render(<Harness />);
		feed({
			assignments: [assignment({ id: 'a1', name: 'Uppdrag A', startDate: '2026-11-16' })],
			entries: [work('2026-11-17', '08:00', '16:00')]
		});
		expect(screen.getByText(/^1 rapport ej skickad · vecka 47/)).toBeTruthy();
	});
});
