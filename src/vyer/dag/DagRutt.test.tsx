// @vitest-environment jsdom
// How the day view joins Firestore (issue 29), with the data layer replaced: the listeners are fed
// made-up values and the writes are recorded. The same flows run against the emulators in
// test/e2e/dag.e2e.ts.
import { act, cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { Firestore } from 'firebase/firestore';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
	absenceTypes,
	assignment,
	at,
	code,
	receiverReport,
	report,
	scopedReceiver,
	sickLeave,
	work
} from '../../domain/testdata.ts';
import type { DayPauses } from '../../domain/pauser.ts';
import type { Assignment, Entry, LegacyReport, Timer } from '../../domain/types.ts';
import { DagRutt } from './DagRutt';

const feeds = vi.hoisted(() => ({
	day: (() => {}) as (entries: Entry[]) => void,
	pause: (() => {}) as (pauses: DayPauses) => void,
	reports: (() => {}) as (reports: LegacyReport[]) => void,
	reportsFrom: '' as string,
	timer: (() => {}) as (timer: Timer | null) => void,
	collections: new Map<string, (values: unknown[]) => void>()
}));

vi.mock('../../data/dag.ts', () => ({
	watchDaysAhead: () => () => {},
	watchDayEntries: (_db: unknown, _uid: unknown, _date: unknown, on: typeof feeds.day) => {
		feeds.day = on;
		return () => {};
	},
	watchDayPauses: (_db: unknown, _uid: unknown, _date: unknown, on: typeof feeds.pause) => {
		feeds.pause = on;
		return () => {};
	},
	newEntryId: () => 'ny-1',
	newBreakId: () => 'paus-1',
	unmarkDay: vi.fn().mockResolvedValue(undefined)
}));

vi.mock('../../data/timer.ts', () => ({
	watchTimer: (_db: unknown, _uid: unknown, on: typeof feeds.timer) => {
		feeds.timer = on;
		return () => {};
	},
	watchReportsFrom: (_db: unknown, _uid: unknown, week: string, on: typeof feeds.reports) => {
		feeds.reportsFrom = week;
		feeds.reports = on;
		return () => {};
	}
}));

// The receivers on the top level come through `collections` as 'receivers'; their reports per
// period (ADR 0024) through `periodReports`.
vi.mock('../../data/periodrapporter.ts', () => ({
	scopedReceiversPath: 'receivers',
	watchPeriodReports: (_db: unknown, _uid: unknown, _from: string, on: (r: unknown[]) => void) => {
		feeds.collections.set('periodReports', on);
		return () => {};
	}
}));

const noLeaves = vi.hoisted((): unknown[] => []);
vi.mock('../../data/installningar.ts', () => ({
	assignmentsPath: 'assignments',
	absenceTypesPath: 'absenceTypes',
	freeDaysPath: 'freeDays',
	sickLeavesPath: 'sickLeaves',
	codesPath: (id: string) => `assignments/${id}/codes`,
	watchCollection: (
		_db: unknown,
		_uid: unknown,
		path: string,
		_codec: unknown,
		on: (values: unknown[]) => void
	) => {
		feeds.collections.set(path, on);
		// No sick leaves unless a test feeds them.
		if (path === 'sickLeaves') on(noLeaves);
		return () => {};
	}
}));

const writes = vi.hoisted(() => ({
	saveEntry: vi.fn(),
	addEntries: vi.fn(),
	savePauses: vi.fn(),
	saveEntries: vi.fn(),
	pauseTimer: vi.fn()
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

beforeEach(() => {
	writes.saveEntry.mockReset().mockResolvedValue(undefined);
	writes.addEntries.mockReset().mockResolvedValue(undefined);
	writes.savePauses.mockReset().mockResolvedValue(undefined);
	writes.saveEntries.mockReset().mockResolvedValue(undefined);
	writes.pauseTimer.mockReset().mockResolvedValue(undefined);
	feeds.collections.clear();
});

afterEach(cleanup);

const DAY = '2026-11-24';

const feed = (
	entries: Entry[],
	reports: LegacyReport[] = [],
	standardDay: Assignment['standardDay'] = [],
	pauses: DayPauses = { breaks: [], marked: false }
) => {
	act(() => {
		feeds.collections.get('assignments')?.([
			assignment({ id: 'a1', name: 'Uppdrag A', standardDay })
		]);
		feeds.collections.get('absenceTypes')?.(absenceTypes);
		feeds.collections.get('receivers')?.([]);
		feeds.collections.get('freeDays')?.([]);
		feeds.day(entries);
		feeds.pause(pauses);
		feeds.timer(null);
		feeds.reports(reports);
	});
	act(() => {
		feeds.collections.get('assignments/a1/codes')?.([
			code('c1', { name: 'Utveckling', order: 0 }),
			code('c2', { name: 'Möten', order: 1 })
		]);
	});
};

const harness = (online = true) =>
	render(<DagRutt db={{} as Firestore} uid="testperson-1" date={DAY} online={online} />);

describe('DagRutt', () => {
	it('shows a sick leave’s time, sums it, and opens the leave from it (issue 187)', async () => {
		harness();
		feed([work(DAY, '08:00', '12:00')]);
		act(() =>
			feeds.collections.get('sickLeaves')!([
				sickLeave({
					employerId: null,
					assignmentId: 'a1',
					from: DAY,
					steps: [{ from: DAY, percent: 50, weekdays: [240, 240, 240, 240, 240] }]
				})
			])
		);
		expect(screen.getByText('Sjukskrivning 50 %')).toBeTruthy();
		expect(document.querySelector('.summa')!.textContent).toContain('8 h');
		await userEvent.click(screen.getByRole('button', { name: /Sjukskrivning 50 %/ }));
		expect(location.hash).toBe('#/sjuk/s1');
	});

	describe('Lägg till paus (issue 210)', () => {
		beforeEach(() => localStorage.clear());
		const openSheet = async () => {
			await userEvent.click(screen.getByRole('button', { name: 'Lägg till paus' }));
			return within(screen.getByRole('dialog', { name: 'Ny paus' }));
		};
		const pause = (start: string, end: string, kind: string) => ({
			before: null,
			after: { id: 'paus-1', start: at(DAY, start), end: at(DAY, end), kind },
			marked: null
		});

		it('saves a lunch alone on a day without work', async () => {
			harness();
			feed([]);
			const sheet = await openSheet();
			expect(sheet.getByText(/Ligger utanför arbetstiden/)).toBeTruthy();
			await userEvent.click(sheet.getByRole('button', { name: 'Spara' }));
			expect(writes.savePauses).toHaveBeenCalledWith(
				expect.anything(),
				expect.anything(),
				pause('11:30', '12:00', 'lunch')
			);
			expect(writes.saveEntries).not.toHaveBeenCalled();
			expect(screen.queryByRole('dialog', { name: 'Ny paus' })).toBeNull();
		});

		it('splits the interval, and the kind moves the suggestion', async () => {
			harness();
			const entry = work(DAY, '08:00', '16:00');
			feed([entry]);
			const sheet = await openSheet();
			await userEvent.click(sheet.getByRole('radio', { name: 'Paus' }));
			expect(
				sheet.getByText('Dras av från 08:00–16:00, som delas i 08:00–11:45 och 12:15–16:00.')
			).toBeTruthy();
			await userEvent.click(sheet.getByRole('button', { name: 'Spara' }));
			const [, , changes, , reason, added] = writes.saveEntries.mock.calls[0]!;
			expect(changes).toHaveLength(2);
			expect(reason).toBe('');
			expect(added).toEqual(pause('11:45', '12:15', 'other'));
		});

		it('writes the other gaps of a day with the old mark as pauses', async () => {
			harness();
			const entries = [work(DAY, '08:00', '09:00'), { ...work(DAY, '09:30', '16:00'), id: 'e2' }];
			feed(entries, [], [], { breaks: [], marked: true });
			const sheet = await openSheet();
			await userEvent.click(sheet.getByRole('button', { name: 'Spara' }));
			expect(writes.saveEntries.mock.calls[0]![5].marked).toEqual({
				date: DAY,
				gaps: [{ start: at(DAY, '09:00'), end: at(DAY, '09:30') }]
			});
		});

		it('writes the gap before the running timer as a pause on a day with the old mark', async () => {
			vi.spyOn(Date, 'now').mockReturnValue(at(DAY, '15:00'));
			harness();
			const pauses = { breaks: [], marked: true };
			feed([work(DAY, '08:00', '12:00')], [], [], pauses);
			act(() =>
				feeds.timer({
					assignmentId: 'a1',
					subject: { kind: 'code', codeId: 'c1' },
					start: at(DAY, '13:00')
				})
			);
			const sheet = await openSheet();
			await userEvent.click(sheet.getByRole('button', { name: 'Spara' }));
			expect(writes.saveEntries.mock.calls[0]![5].marked).toEqual({
				date: DAY,
				gaps: [{ start: at(DAY, '12:00'), end: at(DAY, '13:00') }]
			});
			vi.restoreAllMocks();
		});

		it('an interval saved over a pause is saved beside it', async () => {
			harness();
			const lunch = {
				id: 'p1',
				kind: 'lunch' as const,
				start: at(DAY, '11:30'),
				end: at(DAY, '12:00')
			};
			const entry = { ...work(DAY, '08:00', '16:30'), note: 'Möte' };
			feed([entry], [], [], { breaks: [lunch], marked: false });
			await userEvent.click(screen.getByRole('button', { name: /^08:00–16:30/ }));
			expect(
				screen.getByText('Pausen räknas av: det blir 08:00–11:30 och 12:00–16:30.')
			).toBeTruthy();
			await userEvent.click(screen.getByRole('button', { name: 'Spara' }));
			const time = (start: string, end: string) => ({
				kind: 'interval',
				start: at(DAY, start),
				end: at(DAY, end)
			});
			expect(writes.saveEntries.mock.calls[0]![2]).toEqual([
				[entry, { ...entry, time: time('08:00', '11:30') }],
				[null, { ...entry, id: 'ny-1', time: time('12:00', '16:30'), note: '' }]
			]);
		});

		it('waits for the timer and the day’s pauses', () => {
			harness();
			feed([]);
			const button = () => screen.getByRole('button', { name: 'Lägg till paus' });
			expect(button()).toHaveProperty('disabled', false);
			// Everything but the timer has come, then everything but the pauses.
			for (const missing of ['timer', 'pause'] as const) {
				cleanup();
				harness();
				const late = feeds[missing];
				feeds[missing] = () => {};
				feed([]);
				expect(button()).toHaveProperty('disabled', true);
				act(() => {
					if (missing === 'timer') (late as typeof feeds.timer)(null);
					else (late as typeof feeds.pause)({ breaks: [], marked: false });
				});
				expect(button()).toHaveProperty('disabled', false);
			}
		});

		it('keeps the rest of the standard day on offer on a day with only a pause', () => {
			harness();
			feed([], [], [{ codeId: 'c1', start: '08:00', end: '16:00' }], {
				breaks: [{ id: 'p1', kind: 'lunch', start: at(DAY, '11:30'), end: at(DAY, '12:00') }],
				marked: false
			});
			expect(screen.getByText('FÖRSLAG · RESTEN AV STANDARDDAGEN')).toBeTruthy();
			expect(screen.getByText('08:00–11:30')).toBeTruthy();
			expect(screen.getByText('12:00–16:00')).toBeTruthy();
		});

		it('offline, sent time is not changed', async () => {
			harness(false);
			feed([work(DAY, '08:00', '16:00')], [report('2026-W48', 'sent', [0, 0, 0, 0, 0, 0, 0])]);
			const sheet = await openSheet();
			await userEvent.type(sheet.getByRole('textbox', { name: 'Skäl' }), 'Glömd lunch');
			expect(sheet.getByRole('button', { name: 'Spara' })).toHaveProperty('disabled', true);
		});

		it('needs a reason when it changes sent time, but not beside it', async () => {
			harness();
			const sent = report('2026-W48', 'sent', [480, 480, 480, 480, 480, 0, 0]);
			feed([work(DAY, '08:00', '16:00')], [sent]);
			const sheet = await openSheet();
			const save = sheet.getByRole('button', { name: 'Spara' });
			expect(save).toHaveProperty('disabled', true);
			await userEvent.type(sheet.getByRole('textbox', { name: 'Skäl' }), 'Glömd lunch');
			await userEvent.click(save);
			expect(writes.saveEntries.mock.calls[0]![4]).toBe('Glömd lunch');
			act(() => feeds.day([]));
			const alone = await openSheet();
			expect(alone.queryByRole('textbox', { name: 'Skäl' })).toBeNull();
		});
	});

	it('offers the rest of the standard day on a begun day and adds it (issue 117)', async () => {
		harness();
		feed(
			[work(DAY, '09:00', '10:30', 'c2')],
			[],
			[
				{ start: '08:00', end: '17:00', codeId: 'c1' },
				{ kind: 'pause', start: '12:00', end: '12:30', codeId: '' }
			]
		);
		expect(screen.getByText('FÖRSLAG · RESTEN AV STANDARDDAGEN')).toBeTruthy();
		// 1:30 + 1 + 1:30 + 4:30.
		expect(screen.getByText('Dagen blir 8 h 30 min')).toBeTruthy();
		await userEvent.click(screen.getByRole('button', { name: 'Lägg in resten' }));
		const [, , added, pauses, marked] = writes.addEntries.mock.calls[0]!;
		expect(
			(added as Entry[]).map((e) => (e.time.kind === 'interval' ? [e.time.start, e.time.end] : []))
		).toEqual([
			[at(DAY, '08:00'), at(DAY, '09:00')],
			[at(DAY, '10:30'), at(DAY, '12:00')],
			[at(DAY, '12:30'), at(DAY, '17:00')]
		]);
		// The lunch between them, and the gap left before 09:00 … none: 08:00–09:00 is filled, so only
		// the standard day's lunch is a pause of its own (ADR 0022).
		expect(pauses).toEqual([
			{ id: 'paus-1', start: at(DAY, '12:00'), end: at(DAY, '12:30'), kind: 'other' }
		]);
		expect(marked).toBeNull();
	});

	it('adds the standard day of an empty workday in one write', async () => {
		harness();
		feed(
			[],
			[],
			[
				{ start: '08:00', end: '12:00', codeId: 'c1' },
				{ start: '13:00', end: '17:00', codeId: 'c2' }
			]
		);
		expect(screen.getByText('Uppdrag A · Möten')).toBeTruthy();
		await userEvent.click(screen.getByRole('button', { name: 'Lägg in' }));
		expect(writes.addEntries).toHaveBeenCalledWith(
			{},
			'testperson-1',
			[
				expect.objectContaining({
					id: 'ny-1',
					subject: { kind: 'code', codeId: 'c1' },
					time: { kind: 'interval', start: at(DAY, '08:00'), end: at(DAY, '12:00') }
				}),
				expect.objectContaining({
					subject: { kind: 'code', codeId: 'c2' },
					time: { kind: 'interval', start: at(DAY, '13:00'), end: at(DAY, '17:00') }
				})
			],
			[{ id: 'paus-1', start: at(DAY, '12:00'), end: at(DAY, '13:00'), kind: 'other' }],
			null
		);
	});

	it('cuts the standard day’s pause out of the pass, shows it and writes it as a pause (issue 104)', async () => {
		harness();
		feed(
			[],
			[],
			[
				{ start: '08:00', end: '17:00', codeId: 'c1' },
				{ start: '12:00', end: '12:30', codeId: '', kind: 'pause' }
			]
		);
		expect(screen.getByText('Paus')).toBeTruthy();
		expect(screen.getByText('Summa 8 h 30 min')).toBeTruthy();
		await userEvent.click(screen.getByRole('button', { name: 'Lägg in' }));
		expect(writes.addEntries).toHaveBeenCalledWith(
			{},
			'testperson-1',
			[
				expect.objectContaining({
					time: { kind: 'interval', start: at(DAY, '08:00'), end: at(DAY, '12:00') }
				}),
				expect.objectContaining({
					time: { kind: 'interval', start: at(DAY, '12:30'), end: at(DAY, '17:00') }
				})
			],
			[{ id: 'paus-1', start: at(DAY, '12:00'), end: at(DAY, '12:30'), kind: 'other' }],
			null
		);
	});

	it('shows and writes a pause at the end of the pass', async () => {
		harness();
		feed(
			[],
			[],
			[
				{ start: '08:00', end: '17:00', codeId: 'c1' },
				{ start: '16:30', end: '17:00', codeId: '', kind: 'pause' }
			]
		);
		expect(screen.getByText('Paus')).toBeTruthy();
		await userEvent.click(screen.getByRole('button', { name: 'Lägg in' }));
		expect(writes.addEntries).toHaveBeenCalledWith(
			{},
			'testperson-1',
			[expect.anything()],
			[{ id: 'paus-1', start: at(DAY, '16:30'), end: at(DAY, '17:00'), kind: 'other' }],
			null
		);
	});

	it('writes no pause for a standard day that is one pass', async () => {
		harness();
		feed([], [], [{ start: '08:00', end: '16:00', codeId: 'c1' }]);
		await userEvent.click(screen.getByRole('button', { name: 'Lägg in' }));
		expect(writes.addEntries).toHaveBeenCalledWith(
			{},
			'testperson-1',
			[expect.anything()],
			[],
			null
		);
	});

	it('shows the day with names once everything has come', () => {
		harness();
		expect(screen.queryByText('Ingen tid den här dagen.')).toBeNull();
		// An interval from the day before that ends before the day is not on it.
		feed([work(DAY, '08:00', '09:00', 'c2'), work('2026-11-23', '08:00', '09:00')]);
		expect(screen.getByText('Uppdrag A · Möten')).toBeTruthy();
		expect(screen.getAllByRole('button', { name: /–/ })).toHaveLength(1);
	});

	it('saves with the periods that lock the day, and offers no standard day in a sent period (ADR 0024)', async () => {
		const sent = receiverReport('2026-11-23', DAY, 'sent');
		const standardDay = [{ start: '08:00', end: '12:00', codeId: 'c1' }];
		harness();
		feed([], [], standardDay);
		expect(screen.getByRole('button', { name: 'Lägg in' })).toBeTruthy();
		act(() => {
			feeds.collections.get('receivers')?.([
				scopedReceiver({ scope: { kind: 'assignment', id: 'a1' } })
			]);
		});
		// Until the reports per period have come the day is not shown.
		expect(screen.queryByRole('button', { name: 'Lägg in' })).toBeNull();
		act(() => feeds.collections.get('periodReports')?.([sent]));
		expect(screen.queryByRole('button', { name: 'Lägg in' })).toBeNull();
		await userEvent.click(screen.getByRole('button', { name: 'Lägg till intervall' }));
		expect(screen.getByLabelText('Skäl')).toBeTruthy();
	});

	it('fills a gap with the code before it and saves with the known reports', async () => {
		const reports = [report('2026-W48', 'draft', [0, 0, 0, 0, 0, 0, 0])];
		harness();
		feed([work(DAY, '08:00', '11:45', 'c2'), work(DAY, '12:30', '16:00')], reports);
		await userEvent.click(screen.getByRole('button', { name: 'Fyll i' }));
		await userEvent.click(screen.getByRole('button', { name: 'Spara' }));
		expect(writes.saveEntry).toHaveBeenCalledWith(
			{},
			'testperson-1',
			null,
			{
				id: 'ny-1',
				assignmentId: 'a1',
				subject: { kind: 'code', codeId: 'c2' },
				time: { kind: 'interval', start: at(DAY, '11:45'), end: at(DAY, '12:30') },
				note: ''
			},
			reports,
			''
		);
	});

	it('reads the reports from the week of the day before, for an interval from Sunday', () => {
		render(<DagRutt db={{} as Firestore} uid="testperson-1" date="2026-11-23" online />);
		// Monday 23 November is in week 48; Sunday the 22nd in week 47.
		expect(feeds.reportsFrom).toBe('2026-W47');
	});

	it('makes only the gap a pause of its own (ADR 0022)', async () => {
		harness();
		feed([work(DAY, '08:00', '11:45'), work(DAY, '12:30', '16:00')]);
		await userEvent.click(screen.getByRole('button', { name: 'Paus' }));
		expect(writes.savePauses).toHaveBeenCalledWith({}, 'testperson-1', {
			before: null,
			after: { id: 'paus-1', start: at(DAY, '11:45'), end: at(DAY, '12:30'), kind: 'other' },
			marked: null
		});
	});

	it('on a day with the old mark, a gap is a pause and a new pause makes the other gaps pauses of their own', async () => {
		harness();
		feed(
			[work(DAY, '08:00', '11:45'), work(DAY, '12:30', '15:00'), work(DAY, '15:30', '16:00')],
			[],
			[],
			{ breaks: [], marked: true }
		);
		expect(screen.queryByText(/Lucka/)).toBeNull();
		expect(screen.getByText('Paus 11:45–12:30')).toBeTruthy();
	});

	it('shows a lunch and a gap on the same day differently', () => {
		harness();
		feed(
			[work(DAY, '08:00', '11:45'), work(DAY, '12:30', '15:00'), work(DAY, '15:30', '16:00')],
			[],
			[],
			{
				breaks: [{ id: 'b1', start: at(DAY, '11:45'), end: at(DAY, '12:30'), kind: 'lunch' }],
				marked: false
			}
		);
		expect(screen.getByText('Lunch 11:45–12:30')).toBeTruthy();
		expect(screen.getByText('Lucka 15:00–15:30')).toBeTruthy();
	});

	it('leaves the pause the timer is in to the start page (ADR 0022)', () => {
		vi.useFakeTimers({ now: at(DAY, '12:10'), toFake: ['Date'] });
		try {
			harness();
			feed([work(DAY, '08:00', '12:00')], [], [], {
				breaks: [{ id: 'timer-1', start: at(DAY, '12:00'), end: at(DAY, '12:40'), kind: 'lunch' }],
				marked: false
			});
			act(() =>
				feeds.timer({
					assignmentId: 'a1',
					subject: { kind: 'code', codeId: 'c1' },
					start: at(DAY, '12:40')
				})
			);
			expect(screen.queryByText('Lunch 12:00–12:40')).toBeNull();
		} finally {
			vi.useRealTimers();
		}
	});

	it('counts the running timer’s time when an interval is added (issue 187)', async () => {
		vi.useFakeTimers({ now: at(DAY, '12:10'), toFake: ['Date'] });
		try {
			harness();
			feed([work(DAY, '08:00', '09:00')]);
			act(() =>
				feeds.timer({
					assignmentId: 'a1',
					subject: { kind: 'code', codeId: 'c1' },
					start: at(DAY, '10:00')
				})
			);
			await userEvent.click(screen.getByRole('button', { name: 'Lägg till intervall' }));
			expect(screen.getByText('Överlappar 10:00–12:10')).toBeTruthy();
		} finally {
			vi.useRealTimers();
		}
	});

	it('opens an interval and adds one with the latest code', async () => {
		harness();
		feed([work(DAY, '08:00', '09:00', 'c2')]);
		await userEvent.click(screen.getByRole('button', { name: /08:00–09:00/ }));
		expect(screen.getByRole('dialog', { name: 'Ändra intervall' })).toBeTruthy();
		await userEvent.keyboard('{Escape}');
		await userEvent.click(screen.getByRole('button', { name: 'Lägg till intervall' }));
		expect(screen.getByRole('button', { name: 'Möten' }).getAttribute('aria-pressed')).toBe('true');
		// Where the day's last interval ended, and an hour on, as the day is not today (issue 117).
		expect(screen.getByRole('textbox', { name: 'Start' })).toHaveProperty('value', '09:00');
		expect(screen.getByRole('textbox', { name: 'Slut' })).toHaveProperty('value', '10:00');
	});

	it('says so when a save fails', async () => {
		writes.saveEntry.mockRejectedValue(new Error('permission-denied'));
		harness();
		feed([work(DAY, '08:00', '11:45'), work(DAY, '12:30', '16:00')]);
		await userEvent.click(screen.getByRole('button', { name: 'Fyll i' }));
		await userEvent.click(screen.getByRole('button', { name: 'Spara' }));
		expect(await screen.findByText('Det gick inte att spara')).toBeTruthy();
	});

	it('steps to another day in the address', async () => {
		harness();
		feed([]);
		await userEvent.click(screen.getByRole('button', { name: 'Nästa dag' }));
		expect(location.hash).toBe('#/dag/2026-11-25');
	});
});
