// @vitest-environment jsdom
// The week and its reports (issue 20), with the data layer replaced: the listeners are fed
// made-up values and the writes are recorded. The same flows run against the emulators in
// test/e2e/vecka.e2e.ts.
import { act, cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { Firestore } from 'firebase/firestore';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
	absenceTypes,
	absentAllDay,
	assignment,
	at,
	code,
	receiver,
	work
} from '../../domain/testdata.ts';
import type { ChangeLogEntry, Entry, Report } from '../../domain/types.ts';
import { UnderlagRutt } from './UnderlagRutt';
import { RapportRutt, VeckaRutt } from './VeckaRutt';

const feeds = vi.hoisted(() => ({
	entries: (() => {}) as (entries: Entry[]) => void,
	reports: (() => {}) as (reports: Report[]) => void,
	reportsFrom: null as { week: string; on: (reports: Report[]) => void } | null,
	log: (() => {}) as (log: ChangeLogEntry[]) => void,
	collections: new Map<string, (values: unknown[]) => void>()
}));

vi.mock('../../data/dag.ts', () => ({
	watchDaysAhead: () => () => {},
	newEntryId: () => 'ny-1',
	watchEntriesIn: (...args: unknown[]) => {
		feeds.entries = args[4] as typeof feeds.entries;
		return () => {};
	}
}));

const writes = vi.hoisted(() => ({
	sendReport: vi.fn(),
	unlockReport: vi.fn(),
	watchWeekChangeLog: (...args: unknown[]) => {
		feeds.log = args[3] as (log: ChangeLogEntry[]) => void;
		return () => {};
	},
	watchWeekReports: (...args: unknown[]) => {
		feeds.reports = args[3] as (reports: Report[]) => void;
		return () => {};
	}
}));
vi.mock('../../data/reports.ts', () => writes);

vi.mock('../../data/timer.ts', () => ({
	watchReportsFrom: (_db: unknown, _uid: unknown, week: string, on: (r: Report[]) => void) => {
		feeds.reportsFrom = { week, on };
		return () => {};
	}
}));

const entryWrites = vi.hoisted(() => ({ saveEntry: vi.fn() }));
vi.mock('../../data/skrivning.ts', () => entryWrites);

vi.mock('../../data/installningar.ts', () => ({
	assignmentsPath: 'assignments',
	absenceTypesPath: 'absenceTypes',
	freeDaysPath: 'freeDays',
	codesPath: (id: string) => `assignments/${id}/codes`,
	receiversPath: (id: string) => `assignments/${id}/receivers`,
	watchCollection: (
		_db: unknown,
		_uid: unknown,
		path: string,
		_codec: unknown,
		on: (values: unknown[]) => void
	) => {
		feeds.collections.set(path, on);
		return () => {};
	}
}));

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

// Made-up week 47 of 2026 (16–22 November), seen on Wednesday 25 November.
const WEEK = '2026-W47';
const NOW = at('2026-11-25', '12:00');

beforeEach(() => {
	vi.spyOn(Date, 'now').mockReturnValue(NOW);
	writes.sendReport.mockReset().mockResolvedValue(undefined);
	writes.unlockReport.mockReset().mockResolvedValue(undefined);
	entryWrites.saveEntry.mockReset().mockResolvedValue(undefined);
	feeds.reportsFrom = null;
	feeds.collections.clear();
});

afterEach(() => {
	cleanup();
	vi.restoreAllMocks();
});

const employer = receiver({ id: 'r1', name: 'Arbetsgivaren', position: 1 });
const customer = receiver({
	id: 'r2',
	name: 'Kund A',
	position: 2,
	suggestionMode: 'actualQuarter',
	codes: [
		{ id: 'K-utv', name: '1001 Utveckling' },
		{ id: 'K-mote', name: '1002 Möten' }
	],
	mapping: { c1: 'K-utv', c2: 'K-mote' }
});

// Monday 8:30 on Utveckling; Tuesday 6:00 on Utveckling and 2:00 on Möten: 16:30.
const entries = [
	work('2026-11-16', '08:00', '16:30', 'c1'),
	work('2026-11-17', '08:00', '14:00', 'c1'),
	// A note shows in the basis (issue 117).
	{ ...work('2026-11-17', '14:00', '16:00', 'c2'), note: 'Avstämning' }
];

const sentToCustomer: Report = {
	id: `a1_r2_${WEEK}`,
	assignmentId: 'a1',
	receiverId: 'r2',
	week: WEEK,
	status: 'sent',
	mode: 'actualQuarter',
	lines: [{ receiverCodeId: 'K-utv', minutesPerDay: [510, 360, 0, 0, 0, 0, 0] }],
	snapshot: {
		sentAt: Date.UTC(2026, 10, 20, 15, 5),
		assignmentName: 'Uppdrag A',
		receiverName: 'Kund A',
		codeNames: { 'K-utv': '1001 Utv (då)' },
		actualMinutes: 990
	},
	lastChangeId: null
};

const feed = (reports: Report[] = []) => {
	act(() => {
		feeds.collections.get('assignments')?.([
			assignment({ id: 'a1', name: 'Uppdrag A', startDate: '2026-11-02' })
		]);
		feeds.collections.get('absenceTypes')?.(absenceTypes);
		feeds.collections.get('freeDays')?.([]);
		feeds.entries(entries);
		feeds.reports(reports);
	});
	act(() => {
		feeds.collections.get('assignments/a1/codes')?.([
			code('c1', { name: 'Utveckling', order: 0 }),
			code('c2', { name: 'Möten', order: 1 })
		]);
		feeds.collections.get('assignments/a1/receivers')?.([customer, employer]);
	});
};

const report = (props: { transcript?: boolean; online?: boolean } = {}) => (
	<RapportRutt
		db={{} as Firestore}
		uid="testperson-1"
		week={WEEK}
		assignmentId="a1"
		receiverId="r2"
		transcript={props.transcript ?? false}
		online={props.online ?? true}
	/>
);

describe('VeckaRutt', () => {
	it('shows the week, its numbers and each receiver in the chain order', () => {
		render(<VeckaRutt db={{} as Firestore} uid="testperson-1" week={WEEK} />);
		feed([sentToCustomer]);
		expect(screen.getByText('Vecka 47 · 16–22 nov')).toBeTruthy();
		expect(screen.getByText('1 rapport att skicka')).toBeTruthy();
		// 16:30 actual against a 40-hour norm: the open week has ended, −23,5 h.
		expect(screen.getByText('16,5 h')).toBeTruthy();
		expect(screen.getByText('40 h')).toBeTruthy();
		expect(screen.getByText('−23,5 h')).toBeTruthy();
		const rows = screen.getAllByRole('link', { name: /·/ });
		expect(rows.map((r) => r.textContent)).toEqual([
			'1 · Arbetsgivaren16 h föreslagetEj skickad',
			'2 · Kund A14,5 h · skickad fre 20 novLåst'
		]);
		expect(rows[1]!.getAttribute('href')).toBe(`#/vecka/${WEEK}/a1/r2/avskrift`);
	});
});

describe('RapportRutt', () => {
	it('suggests, takes changes, keeps them in the transcript and sends', async () => {
		const user = userEvent.setup();
		const { rerender } = render(report());
		feed();
		expect(screen.getByRole('heading', { name: 'Kund A · vecka 47' })).toBeTruthy();
		// Per quarter: 14,5 h on Utveckling, 2 h on Möten, but 16 h (filled) to the employer.
		expect(screen.getByText('16,5 h, men 16 h till Arbetsgivaren')).toBeTruthy();
		expect(screen.getByText('Från Utveckling')).toBeTruthy();

		await user.click(screen.getByRole('radio', { name: 'Fyll mot normen' }));
		expect(screen.getByText('16 h, samma som till Arbetsgivaren')).toBeTruthy();
		await user.click(screen.getByRole('button', { name: 'Öka 1002 Möten' }));
		expect(screen.getByText('16,25 h, men 16 h till Arbetsgivaren')).toBeTruthy();
		expect(screen.getByRole('link', { name: 'Visa avskriften' }).getAttribute('href')).toBe(
			`#/vecka/${WEEK}/a1/r2/avskrift`
		);

		rerender(report({ transcript: true }));
		const table = screen.getByRole('table');
		const cells = (name: string) =>
			within(within(table).getByRole('row', { name: new RegExp(`^${name}`) }))
				.getAllByRole('cell')
				.map((c) => c.textContent);
		// Filled: Monday 8, Tuesday 6; Möten 2 + the quarter on Tuesday.
		expect(cells('1001 Utveckling')).toEqual(['8', '6', '–', '–', '–', '14']);
		expect(cells('1002 Möten')).toEqual(['–', '2,25', '–', '–', '–', '2,25']);
		expect(cells('Totalt')).toEqual(['8', '8,25', '–', '–', '–', '16,25']);
		expect(screen.getByText('Lördag och söndag')).toBeTruthy();

		await user.click(screen.getByRole('button', { name: 'Markera som skickad' }));
		expect(writes.sendReport).toHaveBeenCalledOnce();
		const [, uid, sent, before] = writes.sendReport.mock.calls[0]!;
		expect(uid).toBe('testperson-1');
		expect(before).toBeNull();
		expect(sent).toMatchObject({
			id: `a1_r2_${WEEK}`,
			status: 'sent',
			mode: 'fillNorm',
			lines: [
				{ receiverCodeId: 'K-utv', minutesPerDay: [480, 360, 0, 0, 0, 0, 0] },
				{ receiverCodeId: 'K-mote', minutesPerDay: [0, 135, 0, 0, 0, 0, 0] }
			],
			snapshot: {
				assignmentName: 'Uppdrag A',
				receiverName: 'Kund A',
				codeNames: { 'K-utv': '1001 Utveckling', 'K-mote': '1002 Möten' },
				actualMinutes: 990
			}
		});
	});

	it('shows a sent report as it was sent and unlocks it with a reason', async () => {
		const user = userEvent.setup();
		render(report());
		feed([sentToCustomer]);
		expect(screen.getByText('Skickad fre 20 nov 16:05 · låst')).toBeTruthy();
		// The code's name as it was when sent.
		expect(screen.getByRole('rowheader', { name: '1001 Utv (då)' })).toBeTruthy();
		expect(screen.queryByRole('button', { name: 'Markera som skickad' })).toBeNull();

		await user.click(screen.getByRole('button', { name: 'Lås upp' }));
		const dialog = screen.getByRole('alertdialog', { name: 'Lås upp rapporten?' });
		const confirm = within(dialog).getByRole('button', { name: 'Lås upp' });
		expect(confirm.hasAttribute('disabled')).toBe(true);
		await user.type(within(dialog).getByRole('textbox', { name: 'Skäl' }), 'Fel tidkod');
		await user.click(confirm);
		expect(writes.unlockReport).toHaveBeenCalledWith(
			expect.anything(),
			'testperson-1',
			sentToCustomer,
			'Fel tidkod'
		);
		// Back to the report, now that it can be changed.
		await vi.waitFor(() => expect(window.location.hash).toBe(`#/vecka/${WEEK}/a1/r2`));
	});

	it('starts an unlocked report from what was sent and sends it again with the stored one', async () => {
		const user = userEvent.setup();
		const unlocked = { ...sentToCustomer, status: 'unlocked' as const, lastChangeId: 'log-1' };
		render(report({ transcript: true }));
		feed([unlocked]);
		expect(screen.getByText('Upplåst')).toBeTruthy();
		await user.click(screen.getByRole('button', { name: 'Markera som skickad' }));
		const [, , sent, before] = writes.sendReport.mock.calls[0]!;
		expect(before).toBe(unlocked);
		expect(sent).toMatchObject({
			lines: unlocked.lines,
			lastChangeId: 'log-1',
			mode: 'actualQuarter'
		});
	});

	it('does not send or unlock offline', () => {
		const { rerender } = render(report({ transcript: true, online: false }));
		feed();
		expect(screen.getByText('Ingen anslutning')).toBeTruthy();
		expect(
			screen.getByRole('button', { name: 'Markera som skickad' }).hasAttribute('disabled')
		).toBe(true);
		act(() => feeds.reports([sentToCustomer]));
		rerender(report({ transcript: true, online: false }));
		expect(screen.getByRole('button', { name: 'Lås upp' }).hasAttribute('disabled')).toBe(true);
	});

	it('says when a send fails', async () => {
		const user = userEvent.setup();
		writes.sendReport.mockRejectedValue(new Error('unavailable'));
		render(report({ transcript: true }));
		feed();
		await user.click(screen.getByRole('button', { name: 'Markera som skickad' }));
		expect(await screen.findByText('Det gick inte att skicka')).toBeTruthy();
	});
});

describe('UnderlagRutt', () => {
	it('shows actual against reported, the days and the week’s changes, and prints', async () => {
		const print = vi.spyOn(window, 'print').mockImplementation(() => {});
		render(<UnderlagRutt db={{} as Firestore} uid="testperson-1" week={WEEK} online />);
		feed([sentToCustomer]);
		// The entry's change as stored: Timestamps for the times, as Firestore gives them.
		const stamp = (iso: string) => ({ toMillis: () => Date.parse(iso) });
		const stored = (end: string) => ({
			assignmentId: 'a1',
			subject: { kind: 'code', codeId: 'c1' },
			time: { kind: 'interval', start: stamp('2026-11-16T07:00:00Z'), end: stamp(end) },
			note: ''
		});
		act(() =>
			feeds.log([
				{
					id: 'l2',
					at: Date.UTC(2026, 10, 23, 7, 40),
					path: 'entries/e1',
					action: 'update',
					week: WEEK,
					before: stored('2026-11-16T15:00:00Z'),
					after: stored('2026-11-16T15:30:00Z'),
					reason: 'Glömde mötet',
					by: 'app'
				},
				{
					id: 'l1',
					at: Date.UTC(2026, 10, 20, 15, 5),
					path: `reports/a1_r2_${WEEK}`,
					action: 'send',
					week: WEEK,
					before: null,
					after: null,
					reason: '',
					by: 'app'
				}
			])
		);

		expect(screen.getByText('Uppdrag A · Arbetsgivaren')).toBeTruthy();
		expect(screen.getByText(/Faktisk 16,5 h · inte skickad/)).toBeTruthy();
		// 14:30 reported − 16:30 actual.
		expect(
			screen.getByText('Faktisk 16,5 h · rapporterad 14,5 h · skickad fre 20 nov')
		).toBeTruthy();
		expect(screen.getByText('−2,0 h')).toBeTruthy();
		expect(screen.getByText('Måndag 16 november · 8 h 30 min')).toBeTruthy();
		expect(screen.getAllByText('Uppdrag A · Utveckling')).toHaveLength(2);
		expect(screen.getByText('Uppdrag A · Möten · Avstämning')).toBeTruthy();
		const changes = screen.getAllByText(/Rapport skickad|Tid ändrad/).map((e) => e.textContent);
		expect(changes).toEqual([
			'fre 20 nov 16:05 · Rapport skickad',
			'mån 23 nov 08:40 · Tid ändrad'
		]);
		expect(
			screen.getByText('mån 16 nov 08:00–16:00 → 08:00–16:30 · Skäl: Glömde mötet')
		).toBeTruthy();

		await userEvent.click(screen.getByRole('button', { name: 'Skriv ut' }));
		expect(print).toHaveBeenCalledOnce();
	});

	const underlag = (reports: Report[], online = true) => {
		render(<UnderlagRutt db={{} as Firestore} uid="testperson-1" week={WEEK} online={online} />);
		feed(reports);
		act(() => feeds.reportsFrom?.on(reports));
	};
	const row = (time: string) => screen.getByText(time).closest('.kh-row') as HTMLElement;

	it('reads the reports from the week before, for an interval over Sunday midnight', () => {
		underlag([]);
		expect(feeds.reportsFrom?.week).toBe('2026-W46');
	});

	it('opens a row in an open week in the day view’s sheet and saves without a reason', async () => {
		underlag([]);
		await userEvent.click(row('08:00–16:30'));
		const dialog = screen.getByRole('dialog');
		expect(within(dialog).getByText('Ändra intervall')).toBeTruthy();
		expect(within(dialog).queryByText('Veckan är skickad')).toBeNull();
		await userEvent.click(within(dialog).getByRole('button', { name: 'Radera' }));
		expect(entryWrites.saveEntry).toHaveBeenCalledWith(
			expect.anything(),
			'testperson-1',
			entries[0],
			null,
			[],
			''
		);
	});

	it('asks for a reason for a row in a week sent for its assignment', async () => {
		underlag([sentToCustomer]);
		await userEvent.click(row('08:00–14:00'));
		const dialog = screen.getByRole('dialog');
		expect(within(dialog).getByText('Veckan är skickad')).toBeTruthy();
		const remove = within(dialog).getByRole('button', { name: 'Radera' }) as HTMLButtonElement;
		expect(remove.disabled).toBe(true);
		await userEvent.type(within(dialog).getByLabelText('Skäl'), 'Fel dag');
		await userEvent.click(remove);
		expect(entryWrites.saveEntry).toHaveBeenCalledWith(
			expect.anything(),
			'testperson-1',
			entries[1],
			null,
			[sentToCustomer],
			'Fel dag'
		);
	});

	it('asks for a reason for a Sunday evening row that runs into a sent week', async () => {
		const late = work('2026-11-22', '22:00', '01:00', 'c1', '2026-11-23');
		const nextWeekSent: Report = { ...sentToCustomer, id: 'a1_r2_2026-W48', week: '2026-W48' };
		underlag([nextWeekSent]);
		act(() => feeds.entries([late]));
		await userEvent.click(screen.getByText(/^22:00–/).closest('.kh-row') as HTMLElement);
		const dialog = screen.getByRole('dialog');
		expect(within(dialog).getByText('Veckan är skickad')).toBeTruthy();
		await userEvent.type(within(dialog).getByLabelText('Skäl'), 'Fel kväll');
		await userEvent.click(within(dialog).getByRole('button', { name: 'Radera' }));
		expect(entryWrites.saveEntry).toHaveBeenCalledWith(
			expect.anything(),
			'testperson-1',
			late,
			null,
			[nextWeekSent],
			'Fel kväll'
		);
	});

	it('opens a whole-day row too', async () => {
		const vacation = absentAllDay('2026-11-18', 'semester');
		underlag([]);
		act(() => feeds.entries([vacation]));
		await userEvent.click(screen.getByText('Hela dagen').closest('.kh-row') as HTMLElement);
		const dialog = screen.getByRole('dialog');
		await userEvent.click(within(dialog).getByRole('button', { name: 'Radera' }));
		expect(entryWrites.saveEntry.mock.calls[0]![2]).toEqual(vacation);
	});

	it('says when a save fails', async () => {
		entryWrites.saveEntry.mockRejectedValue(new Error('permission-denied'));
		underlag([]);
		await userEvent.click(row('14:00–16:00'));
		await userEvent.click(
			within(screen.getByRole('dialog')).getByRole('button', { name: 'Radera' })
		);
		expect(await screen.findByText('Det gick inte att spara')).toBeTruthy();
	});

	it('only reads the rows until the reports are known', async () => {
		render(<UnderlagRutt db={{} as Firestore} uid="testperson-1" week={WEEK} online />);
		feed([]);
		await userEvent.click(screen.getByText('08:00–16:30'));
		expect(screen.queryByRole('dialog')).toBeNull();
	});
});
