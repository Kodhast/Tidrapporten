// @vitest-environment jsdom
// The guide that reports a period (ADR 0024, issue 149) and the week tab that leads to it, with
// Firestore replaced by feeds the tests fill. Made-up data.
import { act, cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { Firestore } from 'firebase/firestore';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
	absenceTypes,
	assignment,
	at,
	code,
	customer,
	employer,
	receiverReport,
	scopedReceiver,
	work,
	sickLeave
} from '../../domain/testdata.ts';
import type { Break, Employer, Entry, Report, Timer } from '../../domain/types.ts';
import { VeckaRutt } from '../vecka/VeckaRutt';
import { PeriodArk } from './PeriodArk';
import { RapporteraRutt } from './RapporteraRutt';

const feeds = vi.hoisted(() => ({
	entries: [] as ((entries: Entry[]) => void)[],
	breaks: [] as ((breaks: Break[]) => void)[],
	timer: [] as ((timer: Timer | null) => void)[],
	collections: new Map<string, (values: unknown[]) => void>()
}));

vi.mock('../../data/dag.ts', () => ({
	watchEntriesIn: (...args: unknown[]) => {
		feeds.entries.push(args[4] as (entries: Entry[]) => void);
		return () => {};
	},
	watchBreaksIn: (...args: unknown[]) => {
		feeds.breaks.push(args[4] as (breaks: Break[]) => void);
		return () => {};
	}
}));

vi.mock('../../data/timer.ts', () => ({
	watchTimer: (_db: unknown, _uid: unknown, on: (timer: Timer | null) => void) => {
		feeds.timer.push(on);
		return () => {};
	},
	watchEntries: (_db: unknown, _uid: unknown, on: (e: Entry[]) => void) => {
		feeds.collections.set('allEntries', on as (values: unknown[]) => void);
		return () => {};
	},
	watchReports: (_db: unknown, _uid: unknown, on: (r: unknown[]) => void) => {
		feeds.collections.set('allReports', on);
		return () => {};
	}
}));

vi.mock('../../data/reports.ts', () => ({
	unlockReport: vi.fn(),
	sendReport: vi.fn(),
	watchWeekReports: (...args: unknown[]) => {
		feeds.collections.set('weekReports', args[3] as (values: unknown[]) => void);
		return () => {};
	}
}));

const writes = vi.hoisted(() => {
	class PeriodTakenError extends Error {}
	return {
		saveDraft: vi.fn(),
		saveScopedReceiver: vi.fn(),
		sendPeriodReport: vi.fn(),
		unlockPeriodReport: vi.fn(),
		PeriodTakenError
	};
});
vi.mock('../../data/periodrapporter.ts', () => ({
	...writes,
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
	employersPath: 'employers',
	customersPath: 'customers',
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
		// No sick leaves unless a test feeds them.
		if (path === 'sickLeaves') on(noLeaves);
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

// Week 51 of 2026 (14–20 December) has ended; it is Monday 21 December.
const NOW = at('2026-12-21', '10:00');
const TODAY = '2026-12-21';

beforeEach(() => {
	vi.spyOn(Date, 'now').mockReturnValue(NOW);
	writes.saveDraft.mockReset().mockResolvedValue(undefined);
	writes.saveScopedReceiver.mockReset().mockResolvedValue(undefined);
	writes.sendPeriodReport.mockReset().mockResolvedValue(undefined);
	writes.unlockPeriodReport.mockReset().mockResolvedValue(undefined);
	feeds.collections.clear();
	feeds.entries = [];
	feeds.breaks = [];
	feeds.timer = [];
	location.hash = '';
});

afterEach(() => {
	cleanup();
	vi.restoreAllMocks();
});

const a1 = assignment({ name: 'Uppdrag A', employerId: 'g1', customerId: 'k1' });
const m1 = scopedReceiver({
	suggestionMode: 'actualQuarter',
	rows: [{ id: 'R-arbete', name: 'Arbete' }],
	mapping: { c1: 'R-arbete' }
});
const before = receiverReport('2026-12-07', '2026-12-13', 'sent');
// 8 h 30 min Monday to Thursday; Friday has no time.
const entries = ['14', '15', '16', '17'].map((d) => work(`2026-12-${d}`, '08:00', '16:30'));

const feed = (
	reports: Report[] = [before],
	receivers = [m1],
	codes = [code('c1', { name: 'Utveckling' })],
	employers: Employer[] = [employer()]
) => {
	act(() => {
		feeds.collections.get('assignments')?.([a1]);
		feeds.collections.get('customers')?.([customer()]);
		feeds.collections.get('employers')?.(employers);
		feeds.collections.get('absenceTypes')?.(absenceTypes);
		feeds.collections.get('freeDays')?.([]);
		feeds.collections.get('receivers')?.(receivers);
		feeds.collections.get('weekReports')?.([]);
		feeds.timer.forEach((on) => on(null));
	});
	// The reports, the codes and the days are followed once the receivers and assignments are known.
	act(() => {
		feeds.collections.get('periodReports')?.(reports);
		feeds.collections.get('assignments/a1/codes')?.(codes);
		feeds.collections.get('assignments/a1/receivers')?.([]);
	});
	act(() => {
		feeds.entries.forEach((on) => on(entries));
		feeds.breaks.forEach((on) => on([]));
		feeds.timer.forEach((on) => on(null));
	});
};

const db = {} as Firestore;

describe('VeckaRutt with receivers on the top level', () => {
	it('says which period waits and lists the receivers’ periods and the days', () => {
		render(<VeckaRutt db={db} uid="testperson-1" week="2026-W51" />);
		feed();
		expect(screen.getByText('1 period att rapportera')).toBeTruthy();
		expect(screen.getByText('Vecka 51 är slut och inte rapporterad')).toBeTruthy();
		expect(screen.getByRole('link', { name: 'Rapportera vecka 51' }).getAttribute('href')).toBe(
			'#/rapportera/m1/2026-12-14'
		);
		// 34 h actual against a 40-hour norm; no flex until the period is reported.
		expect(screen.getByText('34 h')).toBeTruthy();
		expect(screen.getByText('40 h')).toBeTruthy();
		expect(screen.queryByText('FLEX')).toBeNull();
		const report = screen.getByRole('link', { name: /Exempelkonsult AB/ });
		expect(report.textContent).toBe(
			'Exempelkonsult ABVecka 51 · 14–20 dec · inte rapporteradEj skickad'
		);
		const days = within(screen.getByRole('heading', { name: 'Dagar' }).parentElement!).getAllByRole(
			'link'
		);
		expect(days.map((d) => d.textContent)).toEqual([
			'Mån 14 dec8,5 h av 8 h · 08:00–16:30',
			'Tis 15 dec8,5 h av 8 h · 08:00–16:30',
			'Ons 16 dec8,5 h av 8 h · 08:00–16:30',
			'Tors 17 dec8,5 h av 8 h · 08:00–16:30',
			'Fre 18 decIngen tid, normen är 8 hSe över',
			'Lör 19 decLedig · Helg',
			'Sön 20 decLedig · Helg'
		]);
		expect(days[4]!.getAttribute('href')).toBe('#/dag/2026-12-18');
	});

	it('opens the current week on Monday, where the card names the week that waits', () => {
		render(<VeckaRutt db={db} uid="testperson-1" week={null} />);
		feed();
		expect(screen.getByText('Vecka 52 · 21–27 dec')).toBeTruthy();
		expect(screen.getByText('Vecka 51 är slut och inte rapporterad')).toBeTruthy();
		expect(screen.getByRole('link', { name: /Exempelkonsult AB/ }).textContent).toContain('pågår');
	});

	it('counts a sick leave’s day as time in the week (ADR 0025)', () => {
		render(<VeckaRutt db={db} uid="testperson-1" week="2026-W51" />);
		feed();
		act(() =>
			feeds.collections.get('sickLeaves')!([
				sickLeave({
					employerId: a1.employerId,
					assignmentId: a1.employerId === null ? a1.id : null,
					from: '2026-12-18'
				})
			])
		);
		// 34 h worked and the Friday without time sick.
		expect(screen.getByText('42 h')).toBeTruthy();
		expect(screen.queryByText(/Ingen tid, normen är 8 h/)).toBeNull();
	});

	it('has nothing to report when the period is sent', () => {
		render(<VeckaRutt db={db} uid="testperson-1" week="2026-W51" />);
		feed([before, receiverReport('2026-12-14', '2026-12-20', 'sent')]);
		expect(screen.getByText('Inget att rapportera')).toBeTruthy();
		expect(screen.queryByText(/är slut och inte rapporterad/)).toBeNull();
		expect(screen.getByRole('link', { name: /Exempelkonsult AB/ }).textContent).toContain('Låst');
	});

	it('gives the period another end as a draft', async () => {
		const user = userEvent.setup();
		render(<VeckaRutt db={db} uid="testperson-1" week="2026-W51" />);
		feed();
		await user.click(screen.getByRole('button', { name: 'Ändra perioden' }));
		const sheet = screen.getByRole('dialog', { name: 'Ändra perioden' });
		expect(within(sheet).getByText('7 dagar · veckan ut (förslaget)')).toBeTruthy();
		await user.click(within(sheet).getByRole('button', { name: 'Minska Antal dagar' }));
		await user.click(within(sheet).getByRole('button', { name: 'Spara' }));
		expect(writes.saveDraft).toHaveBeenCalledTimes(1);
		const [, , draft, stored] = writes.saveDraft.mock.calls[0]!;
		expect(draft).toMatchObject({
			id: 'm1_2026-12-14',
			from: '2026-12-14',
			to: '2026-12-19',
			status: 'draft',
			mode: 'actualQuarter'
		});
		expect(stored).toBe(false);
	});

	it('says when the period could not be changed, and saves nothing for the same end', async () => {
		const user = userEvent.setup();
		writes.saveDraft.mockRejectedValue(new Error('offline'));
		render(<VeckaRutt db={db} uid="testperson-1" week="2026-W51" />);
		feed();
		await user.click(screen.getByRole('button', { name: 'Ändra perioden' }));
		await user.click(screen.getByRole('button', { name: 'Spara' }));
		expect(writes.saveDraft).not.toHaveBeenCalled();
		await user.click(screen.getByRole('button', { name: 'Ändra perioden' }));
		await user.click(screen.getByRole('button', { name: 'Minska Antal dagar' }));
		await user.click(screen.getByRole('button', { name: 'Spara' }));
		expect(await screen.findByText('Det gick inte att ändra perioden')).toBeTruthy();
	});
});

describe('PeriodArk', () => {
	it('offers the month’s end and the whole week, and at most 14 days', async () => {
		const user = userEvent.setup();
		const onSave = vi.fn();
		render(
			<PeriodArk
				receiverName="Exempelkonsult AB"
				from="2026-12-28"
				to="2026-12-31"
				breakAtMonthEnd
				today={TODAY}
				onSave={onSave}
				onClose={() => {}}
			/>
		);
		expect(screen.getByText('4 dagar · månaden ut (förslaget)')).toBeTruthy();
		expect(screen.getByText(/Perioden blir 28–31 dec, till och med tors 31 dec/)).toBeTruthy();
		await user.click(screen.getByRole('button', { name: /hela veckan, över månadsskiftet/ }));
		expect(screen.getByText(/till och med sön 3 jan/)).toBeTruthy();
		for (let i = 0; i < 9; i++)
			await user.click(screen.getByRole('button', { name: 'Öka Antal dagar' }));
		await user.click(screen.getByRole('button', { name: 'Spara' }));
		expect(onSave).toHaveBeenCalledWith('2027-01-10');
	});
});

const guide = (online = true) => (
	<RapporteraRutt db={db} uid="testperson-1" receiverId="m1" from="2026-12-14" online={online} />
);

describe('RapporteraRutt', () => {
	it('lists the days, then shows the report, and keeps a changed figure as a draft', async () => {
		const user = userEvent.setup();
		render(guide());
		feed();
		expect(screen.getByRole('heading', { level: 1, name: 'Rapportera vecka 51' })).toBeTruthy();
		expect(screen.getByText('14–20 dec')).toBeTruthy();
		expect(screen.getByRole('link', { name: /Fre 18 dec/ }).textContent).toContain('Se över');
		expect(screen.getByRole('link', { name: /Lör 19 dec/ }).textContent).toContain('Ledig · Helg');
		expect(screen.getByText('All tid har en rad hos Exempelkonsult AB.')).toBeTruthy();
		expect(screen.getByText('Går att fortsätta ändå. En dag behöver ses över.')).toBeTruthy();

		await user.click(screen.getByRole('button', { name: 'Fortsätt till Exempelkonsult AB' }));
		expect(screen.getByRole('heading', { name: 'Exempelkonsult AB:s tidrapport' })).toBeTruthy();
		// Actual time to the quarter: 4 × 8,5 h, and no flex against it.
		expect(screen.getAllByText('34 h')).toHaveLength(2);
		expect(screen.getByText('UPPDRAG A · KUND A')).toBeTruthy();

		await user.click(screen.getByRole('button', { name: /^Arbete mån 14 dec/ }));
		const sheet = screen.getByRole('dialog', { name: 'Arbete' });
		await user.click(within(sheet).getByRole('button', { name: 'Minska Timmar' }));
		await user.click(within(sheet).getByRole('button', { name: 'Klar' }));
		const [, , draft, stored] = writes.saveDraft.mock.calls[0]!;
		expect(draft).toMatchObject({
			id: 'm1_2026-12-14',
			to: '2026-12-20',
			status: 'draft',
			overrides: [{ rowId: 'R-arbete', date: '2026-12-14', minutes: 495 }]
		});
		expect(stored).toBe(false);

		await user.click(screen.getByRole('radio', { name: 'Fyll mot normen' }));
		expect(writes.saveDraft.mock.calls[1]![2]).toMatchObject({ mode: 'fillNorm' });

		// Back goes to the first step, not out of the guide.
		await user.click(screen.getByRole('button', { name: 'Tillbaka' }));
		expect(screen.getByRole('button', { name: 'Fortsätt till Exempelkonsult AB' })).toBeTruthy();
	});

	it('fills the employer’s report against the employment’s day (issue 216)', async () => {
		const user = userEvent.setup();
		render(guide());
		// The assignment's day is 8 h and the employment's 8,5 h, which is what was worked.
		const terms = [{ from: '2026-01-01', scopePercent: 100, workdayMinutes: 510 }];
		const draft = receiverReport('2026-12-14', '2026-12-20', 'draft');
		feed([before, draft], undefined, undefined, [employer({ terms })]);
		await user.click(screen.getByRole('button', { name: 'Fortsätt till Exempelkonsult AB' }));
		expect(screen.getByRole('radio', { name: 'Fyll mot normen' }).ariaChecked).toBe('true');
		expect(screen.getAllByText('34 h')).toHaveLength(2);
	});

	it('suggests a sick leave’s time in the report (ADR 0025)', () => {
		render(<RapporteraRutt db={db} uid="testperson-1" receiverId="m1" from="2026-12-14" online />);
		feed();
		expect(screen.getByText(/Fre 18 dec/).closest('a')!.textContent).toContain('Se över');
		act(() =>
			feeds.collections.get('sickLeaves')!([
				sickLeave({
					employerId: a1.employerId,
					assignmentId: a1.employerId === null ? a1.id : null,
					from: '2026-12-18'
				})
			])
		);
		expect(screen.getByText(/Fre 18 dec/).closest('a')!.textContent).not.toContain('Se över');
	});

	it('shows the draft’s changed figure and sends the report with it', async () => {
		const user = userEvent.setup();
		const draft = receiverReport('2026-12-14', '2026-12-20', 'draft', {
			mode: 'actualQuarter',
			overrides: [{ rowId: 'R-arbete', date: '2026-12-14', minutes: 480 }]
		});
		render(guide());
		feed([before, draft]);
		await user.click(screen.getByRole('button', { name: 'Fortsätt till Exempelkonsult AB' }));
		expect(screen.getByRole('button', { name: /^Arbete mån 14 dec/ }).textContent).toBe('8');
		expect(screen.getByText('33,5 h')).toBeTruthy();
		expect(screen.getByText('+0,5 h')).toBeTruthy();

		await user.click(screen.getByRole('button', { name: 'Markera som skickad' }));
		const [, , sent, stored] = writes.sendPeriodReport.mock.calls[0]!;
		expect(sent).toMatchObject({
			status: 'sent',
			lines: [{ rowId: 'R-arbete', minutesPerDay: [480, 510, 510, 510, 0, 0, 0] }],
			snapshot: { receiverName: 'Exempelkonsult AB', actualMinutes: 2040 }
		});
		expect(stored).toBe(draft);
		expect(
			await screen.findByRole('heading', { level: 1, name: 'Vecka 51 är rapporterad' })
		).toBeTruthy();
	});

	it('opens a sent period on the last step, as it was sent', () => {
		const sent = receiverReport('2026-12-14', '2026-12-20', 'sent', {
			mode: 'actualQuarter',
			lines: [{ rowId: 'R-arbete', minutesPerDay: [480, 480, 480, 480, 0, 0, 0] }],
			byAssignment: { a1: 1920 },
			snapshot: {
				sentAt: at('2026-12-20', '21:40'),
				receiverName: 'Exempelkonsult AB',
				rowNames: { 'R-arbete': 'Arbete' },
				assignmentNames: { a1: 'Uppdrag A' },
				actualMinutes: 2040
			}
		});
		render(guide());
		feed([before, sent]);
		act(() => {
			(feeds.collections.get('allEntries') as unknown as (e: Entry[]) => void)(entries);
			feeds.collections.get('allReports')?.([]);
		});
		expect(screen.getByRole('heading', { level: 1, name: 'Vecka 51 är rapporterad' })).toBeTruthy();
		expect(screen.getByText('32 h · skickad sön 20 dec 21:40')).toBeTruthy();
		expect(screen.getByText('Låst')).toBeTruthy();
		expect(screen.getByText('SALDO')).toBeTruthy();
		// The figures cannot be changed.
		expect(screen.queryByRole('button', { name: /^Arbete mån 14 dec/ })).toBeNull();
		expect(screen.getByRole('link', { name: 'Underlag för veckan' }).getAttribute('href')).toBe(
			'#/underlag/2026-W51'
		);
	});

	const sentWeek = (status: 'sent' | 'unlocked' = 'sent') =>
		receiverReport('2026-12-14', '2026-12-20', status, {
			mode: 'actualQuarter',
			lines: [{ rowId: 'R-arbete', minutesPerDay: [480, 480, 480, 480, 0, 0, 0] }],
			overrides: [{ rowId: 'R-arbete', date: '2026-12-14', minutes: 480 }],
			byAssignment: { a1: 1920 },
			snapshot: {
				sentAt: at('2026-12-20', '21:40'),
				receiverName: 'Exempelkonsult AB',
				rowNames: { 'R-arbete': 'Arbete' },
				assignmentNames: { a1: 'Uppdrag A' },
				actualMinutes: 2040
			}
		});

	it('unlocks a sent period with a reason', async () => {
		const user = userEvent.setup();
		const sent = sentWeek();
		render(guide());
		feed([before, sent]);
		await user.click(screen.getByRole('button', { name: 'Lås upp' }));
		const dialog = screen.getByRole('alertdialog', { name: 'Lås upp rapporten?' });
		expect(within(dialog).getByRole('button', { name: 'Lås upp' }).hasAttribute('disabled')).toBe(
			true
		);
		await user.type(within(dialog).getByLabelText(/Skäl/), 'Fel dag');
		await user.click(within(dialog).getByRole('button', { name: 'Lås upp' }));
		expect(writes.unlockPeriodReport).toHaveBeenCalledWith(db, 'testperson-1', sent, 'Fel dag');
	});

	it('opens an unlocked period on the report, keeps changes here and sends it again', async () => {
		const user = userEvent.setup();
		const unlocked = sentWeek('unlocked');
		render(guide());
		feed([before, unlocked]);
		expect(
			screen.getByText('Ändringarna loggas när rapporten markeras som skickad igen.')
		).toBeTruthy();
		expect(screen.getByRole('heading', { name: 'Exempelkonsult AB:s tidrapport' })).toBeTruthy();
		// The cell changed before the first send is still changed; another one is changed now.
		expect(screen.getByRole('button', { name: /^Arbete mån 14 dec/ }).textContent).toBe('8');
		await user.click(screen.getByRole('button', { name: /^Arbete tis 15 dec/ }));
		const sheet = screen.getByRole('dialog', { name: 'Arbete' });
		await user.click(within(sheet).getByRole('button', { name: 'Minska Timmar' }));
		await user.click(within(sheet).getByRole('button', { name: 'Klar' }));
		expect(writes.saveDraft).not.toHaveBeenCalled();
		expect(screen.getByRole('button', { name: /^Arbete tis 15 dec/ }).textContent).toBe('8,25');

		await user.click(screen.getByRole('button', { name: 'Markera som skickad' }));
		const [, , again, stored] = writes.sendPeriodReport.mock.calls[0]!;
		expect(again).toMatchObject({
			id: 'm1_2026-12-14',
			status: 'sent',
			lines: [{ rowId: 'R-arbete', minutesPerDay: [480, 495, 510, 510, 0, 0, 0] }]
		});
		expect(stored).toBe(unlocked);
	});

	it('asks before the guide is left with unsent changes to an unlocked period', async () => {
		const user = userEvent.setup();
		render(guide());
		feed([before, sentWeek('unlocked')]);
		await user.click(screen.getByRole('button', { name: /^Arbete tis 15 dec/ }));
		const sheet = screen.getByRole('dialog', { name: 'Arbete' });
		await user.click(within(sheet).getByRole('button', { name: 'Minska Timmar' }));
		await user.click(within(sheet).getByRole('button', { name: 'Klar' }));
		await user.click(screen.getByRole('button', { name: 'Tillbaka' }));
		await user.click(screen.getByRole('button', { name: 'Tillbaka' }));
		expect(screen.getByRole('alertdialog', { name: 'Lämna utan att skicka?' })).toBeTruthy();
	});

	it('drops the changes to an unlocked period when it is unlocked again elsewhere', async () => {
		const user = userEvent.setup();
		render(guide());
		feed([before, sentWeek('unlocked')]);
		await user.click(screen.getByRole('button', { name: /^Arbete tis 15 dec/ }));
		const sheet = screen.getByRole('dialog', { name: 'Arbete' });
		await user.click(within(sheet).getByRole('button', { name: 'Minska Timmar' }));
		await user.click(within(sheet).getByRole('button', { name: 'Klar' }));
		expect(screen.getByRole('button', { name: /^Arbete tis 15 dec/ }).textContent).toBe('8,25');
		feed([before, { ...sentWeek('unlocked'), lastChangeId: 'another-change' }]);
		expect(screen.getByRole('button', { name: /^Arbete tis 15 dec/ }).textContent).toBe('8,5');
	});

	it('goes on to the customer’s period once the employer’s is sent', () => {
		const m2 = scopedReceiver({
			id: 'm2',
			name: 'Kund A',
			scope: { kind: 'customer', id: 'k1' },
			rows: [{ id: 'K1', name: 'Konsulttid' }],
			mapping: { c1: 'K1' },
			breakAtMonthEnd: false,
			order: 1
		});
		const beforeCustomer = receiverReport('2026-12-07', '2026-12-13', 'sent', {
			receiverId: 'm2',
			id: 'm2_2026-12-07'
		});
		render(guide());
		feed([before, beforeCustomer, sentWeek()], [m1, m2]);
		const next = screen.getByRole('link', { name: 'Fortsätt till Kund A' });
		expect(next.getAttribute('href')).toBe('#/rapportera/m2/2026-12-14');
		expect(screen.getByRole('button', { name: 'Klar för nu' })).toBeTruthy();
	});

	it('does not send offline, and says why a send failed', async () => {
		const user = userEvent.setup();
		const { rerender } = render(guide(false));
		feed();
		await user.click(screen.getByRole('button', { name: 'Fortsätt till Exempelkonsult AB' }));
		expect(screen.getByText('Ingen anslutning')).toBeTruthy();
		expect(
			screen.getByRole('button', { name: 'Markera som skickad' }).hasAttribute('disabled')
		).toBe(true);

		rerender(guide(true));
		writes.sendPeriodReport.mockRejectedValueOnce(new writes.PeriodTakenError('taken'));
		await user.click(screen.getByRole('button', { name: 'Markera som skickad' }));
		expect(await screen.findByText('Perioden är redan skickad till en del')).toBeTruthy();
		writes.sendPeriodReport.mockRejectedValueOnce(new Error('network'));
		await user.click(screen.getByRole('button', { name: 'Markera som skickad' }));
		expect(await screen.findByText('Det gick inte att skicka')).toBeTruthy();
	});

	it('warns that a period with days left locks them too', async () => {
		const user = userEvent.setup();
		render(<RapporteraRutt db={db} uid="testperson-1" receiverId="m1" from="2026-12-21" online />);
		feed([before, receiverReport('2026-12-14', '2026-12-20', 'sent')]);
		await user.click(screen.getByRole('button', { name: 'Fortsätt till Exempelkonsult AB' }));
		expect(screen.getByText('Perioden är inte slut')).toBeTruthy();
		expect(screen.getByText(/Den går till och med sön 27 dec/)).toBeTruthy();
	});

	const unmapped = { ...m1, mapping: {} };
	const addRow = { name: 'Lägg till rad för Uppdrag A · Utveckling' };

	it('gives time without a row a new row, with the name filled in', async () => {
		const user = userEvent.setup();
		render(guide());
		feed([before], [unmapped]);
		expect(screen.getByText('Tid utan rad hos Exempelkonsult AB')).toBeTruthy();
		// The days off are listed with the warning too.
		expect(screen.getByRole('link', { name: /Sön 20 dec/ })).toBeTruthy();
		await user.click(screen.getByRole('button', addRow));
		const sheet = screen.getByRole('dialog', { name: 'Rad för Utveckling' });
		const name = within(sheet).getByLabelText<HTMLInputElement>('Kod och namn');
		expect(name.value).toBe('Utveckling');
		const add = within(sheet).getByRole('button', { name: 'Lägg till raden' });
		await user.clear(name);
		expect(add.hasAttribute('disabled')).toBe(true);
		await user.type(name, '100 Utveckling');
		await user.click(add);
		const [, , was, after] = writes.saveScopedReceiver.mock.calls[0]!;
		expect(was).toBe(unmapped);
		expect(after.rows).toEqual([
			{ id: 'R-arbete', name: 'Arbete' },
			{ id: expect.any(String), name: '100 Utveckling' }
		]);
		expect(after.mapping).toEqual({ c1: after.rows[1].id });

		// The saved receiver comes back: the warning goes and the time is in the report.
		feed([before], [after]);
		expect(screen.queryByText('Tid utan rad hos Exempelkonsult AB')).toBeNull();
		await user.click(screen.getByRole('button', { name: 'Fortsätt till Exempelkonsult AB' }));
		expect(screen.getByRole('button', { name: /^100 Utveckling mån 14 dec/ }).textContent).toBe(
			'8,5'
		);
	});

	it('puts time without a row on a row the receiver has, from the report’s step', async () => {
		const user = userEvent.setup();
		render(guide());
		feed([before], [unmapped]);
		await user.click(screen.getByRole('button', { name: 'Fortsätt till Exempelkonsult AB' }));
		await user.click(screen.getByRole('button', addRow));
		await user.click(screen.getByRole('button', { name: /^Rad hos Exempelkonsult AB/ }));
		await user.click(screen.getByRole('button', { name: 'Arbete' }));
		expect(screen.queryByLabelText('Kod och namn')).toBeNull();
		await user.click(screen.getByRole('button', { name: 'Spara' }));
		expect(writes.saveScopedReceiver.mock.calls[0]![3]).toEqual({
			...unmapped,
			mapping: { c1: 'R-arbete' }
		});
	});

	it('offers only a new row at a receiver without rows, also for an archived code', async () => {
		const user = userEvent.setup();
		render(guide());
		feed(
			[before],
			[{ ...unmapped, rows: [] }],
			[code('c1', { name: 'Utveckling', archived: true })]
		);
		await user.click(screen.getByRole('button', { name: 'Lägg till rad för Utveckling' }));
		expect(screen.queryByRole('button', { name: /^Rad hos/ })).toBeNull();
		expect(screen.getByLabelText('Kod och namn')).toBeTruthy();
	});

	it('says in the sheet when the row could not be saved, and keeps what was typed', async () => {
		const user = userEvent.setup();
		// Offline, or the receiver was changed on another device meanwhile.
		writes.saveScopedReceiver.mockRejectedValueOnce(new Error('changed'));
		render(guide());
		feed([before], [unmapped]);
		await user.click(screen.getByRole('button', addRow));
		const sheet = screen.getByRole('dialog', { name: 'Rad för Utveckling' });
		await user.type(within(sheet).getByLabelText('Kod och namn'), ' 2');
		await user.click(within(sheet).getByRole('button', { name: 'Lägg till raden' }));
		expect(await within(sheet).findByText('Det gick inte att spara')).toBeTruthy();
		expect(within(sheet).getByLabelText<HTMLInputElement>('Kod och namn').value).toBe(
			'Utveckling 2'
		);
		// Opened again, the sheet has forgotten the failed try.
		await user.keyboard('{Escape}');
		await user.click(screen.getByRole('button', addRow));
		expect(screen.queryByText('Det gick inte att spara')).toBeNull();
	});

	it('does not add a row offline', () => {
		render(guide(false));
		feed([before], [unmapped]);
		expect(screen.getByRole('button', addRow).hasAttribute('disabled')).toBe(true);
	});

	it('keeps the changes to an unlocked report when a row is added, and says that they stay', async () => {
		const user = userEvent.setup();
		render(guide());
		// Monday is changed by hand to 6 h, which no suggestion gives: 8 h to the norm, 8,5 h actual.
		const report = {
			...sentWeek('unlocked'),
			overrides: [{ rowId: 'R-arbete', date: '2026-12-14', minutes: 360 }]
		};
		feed([before, report], [unmapped]);
		await user.click(screen.getByRole('radio', { name: 'Fyll mot normen' }));
		await user.click(screen.getByRole('button', addRow));
		await user.click(screen.getByRole('button', { name: /^Rad hos Exempelkonsult AB/ }));
		await user.click(screen.getByRole('button', { name: 'Arbete' }));
		expect(screen.getByText('Raden har timmar du ändrat för hand')).toBeTruthy();
		await user.click(screen.getByRole('button', { name: 'Spara' }));
		feed([before, report], [writes.saveScopedReceiver.mock.calls[0]![3]]);
		expect(screen.queryByText('Tid utan rad hos Exempelkonsult AB')).toBeNull();
		expect(screen.getByRole('radio', { name: 'Fyll mot normen' }).ariaChecked).toBe('true');
		expect(screen.getByRole('button', { name: /^Arbete mån 14 dec/ }).textContent).toBe('6');
		expect(writes.saveDraft).not.toHaveBeenCalled();
	});

	it('lists every day of a period of 14 days', () => {
		render(guide());
		feed([before, receiverReport('2026-12-14', '2026-12-27', 'draft')]);
		expect(screen.getAllByRole('link', { name: / dec/ })).toHaveLength(14);
		expect(screen.getByRole('link', { name: /Tors 24 dec/ }).textContent).toContain('Julafton');
	});

	it('says that a period that is not the receiver’s does not exist', () => {
		render(<RapporteraRutt db={db} uid="testperson-1" receiverId="m1" from="2026-11-02" online />);
		feed();
		expect(screen.getByText('Perioden finns inte.')).toBeTruthy();
		cleanup();
		render(
			<RapporteraRutt db={db} uid="testperson-1" receiverId="okand" from="2026-12-14" online />
		);
		feed();
		expect(screen.getByText('Perioden finns inte.')).toBeTruthy();
	});

	it('copies a row’s hours for the days shown', async () => {
		const user = userEvent.setup();
		const writeText = vi.fn().mockResolvedValue(undefined);
		Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
		render(guide());
		feed();
		await user.click(screen.getByRole('button', { name: 'Fortsätt till Exempelkonsult AB' }));
		await user.click(screen.getByRole('button', { name: 'Kopiera Arbete' }));
		expect(writeText).toHaveBeenCalledWith('8,5\t8,5\t8,5\t8,5\t0');
		expect(await screen.findByText('Kopierat: Arbete')).toBeTruthy();
	});
});
