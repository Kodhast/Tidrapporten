// @vitest-environment jsdom
// What the settings views do when the owner types and presses, in jsdom with Testing Library.
// The same flows run against the emulators in a real Chrome in test/e2e/installningar.e2e.ts.
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { DEFAULT_ABSENCE_TYPES } from '../../domain/installningar.ts';
import { assignment, code, customer, employer, sickLeave } from '../../domain/testdata.ts';
import type { LegacyReceiver } from '../../domain/types.ts';
import { useRoute } from '../rutter.ts';
import { exportFile } from '../../data/exportformat.ts';
import { MoveRefusedError } from '../../data/flytt.ts';
import { scopedReceiver } from '../../domain/testdata.ts';
import { Byte } from './Byte';
import { Export } from './Export';
import { FranvaroVy } from './FranvaroVy';
import { MottagareVy } from './MottagareVy';
import { PaminnelserVy } from './PaminnelserVy';
import { PartVy } from './PartVy';
import { DEFAULT_SETTINGS } from '../../data/dokument.ts';
import { pickTime } from '../tidshjul.test-helper.ts';
import { UppdragVy } from './UppdragVy';

beforeAll(() => {
	// jsdom has <dialog> but not showModal() or close(), which the sheets use (web-ui-react 0002).
	HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
		this.setAttribute('open', '');
	};
	HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) {
		if (!this.hasAttribute('open')) return;
		this.removeAttribute('open');
		this.dispatchEvent(new Event('close'));
	};
});

afterEach(cleanup);

const spara = () => screen.getByRole('button', { name: 'Spara' });
const sheet = () => screen.getByRole('dialog');

const codes = [
	code('c1', { name: 'Utveckling', order: 0 }),
	code('c2', { name: 'Intern tid', billable: false, order: 1 })
];

describe('UppdragVy', () => {
	const base = {
		codes: [],
		receivers: [],
		employers: [employer()],
		customers: [customer(), customer({ id: 'k2', name: 'Kund B', order: 1 })],
		sickLeaves: [],
		nextOrder: 2,
		today: '2026-11-26',
		online: true,
		onLastDay: vi.fn().mockResolvedValue({ day: '2026-11-20', sharedSickTo: null }),
		onDelete: vi.fn(),
		onDeleteCode: vi.fn()
	};

	it('keeps the employer of an assignment with a sick leave (ADR 0025)', async () => {
		const user = userEvent.setup();
		const props = {
			...base,
			employers: [employer(), employer({ id: 'g2', name: 'Annat AB', order: 1 })],
			assignment: assignment({ employerId: 'g1' }),
			onSave: vi.fn()
		};
		const { rerender } = render(<UppdragVy {...props} sickLeaves={[sickLeave()]} />);
		await user.click(screen.getByRole('button', { name: /^Arbetsgivare/ }));
		await user.click(within(sheet()).getByRole('button', { name: 'Annat AB' }));
		expect(screen.getByText(/Uppdraget har en sjukskrivning/)).toBeTruthy();
		expect((spara() as HTMLButtonElement).disabled).toBe(true);
		rerender(<UppdragVy {...props} sickLeaves={[]} />);
		expect((spara() as HTMLButtonElement).disabled).toBe(false);
	});

	it('saves a new assignment with its codes, under the only employer, with both receivers', async () => {
		const user = userEvent.setup();
		const onSave = vi.fn().mockResolvedValue(undefined);
		render(<UppdragVy {...base} assignment={null} onSave={onSave} />);
		expect((spara() as HTMLButtonElement).disabled).toBe(true);

		await user.type(screen.getByLabelText('Namn'), 'Exempeluppdraget');
		await user.click(screen.getByRole('button', { name: /26 nov 2026 – tills vidare/ }));
		await user.clear(within(sheet()).getByLabelText('Omfattning'));
		await user.type(within(sheet()).getByLabelText('Omfattning'), '80');
		await user.click(within(sheet()).getByRole('button', { name: 'Klar' }));
		await user.click(screen.getByRole('button', { name: 'Lägg till tidkod' }));
		await user.type(within(sheet()).getByLabelText('Namn'), 'Utveckling');
		await user.click(within(sheet()).getByRole('switch', { name: /Debiterbar/ }));
		await user.click(within(sheet()).getByRole('button', { name: 'Lägg till' }));
		expect(screen.getByText('Inte debiterbar')).toBeTruthy();
		expect(screen.getByText('Exempelkonsult AB')).toBeTruthy();
		await user.click(screen.getByRole('button', { name: /^Kund/ }));
		await user.click(within(sheet()).getByRole('button', { name: 'Kund B' }));
		expect(screen.getByRole('switch', { name: /Kunden får också veckorapporten/ })).toBeTruthy();
		await user.click(spara());

		expect(onSave).toHaveBeenCalledOnce();
		const [before, after, codeChanges, receivers] = onSave.mock.calls[0]!;
		expect(before).toBeNull();
		expect(after).toMatchObject({
			name: 'Exempeluppdraget',
			startDate: '2026-11-26',
			terms: [{ from: '2026-11-26', scopePercent: 80, workdayMinutes: 480 }],
			order: 2,
			employerId: 'g1',
			customerId: 'k2'
		});
		expect(codeChanges).toEqual([
			{
				before: null,
				after: expect.objectContaining({
					assignmentId: after.id,
					name: 'Utveckling',
					billable: false,
					order: 0
				})
			}
		]);
		expect(receivers).toMatchObject([
			{ name: 'Exempelkonsult AB', position: 1, party: { kind: 'employer', id: 'g1' } },
			{ name: 'Kund B', position: 2, party: { kind: 'customer', id: 'k2' } }
		]);
		expect(receivers[0].mapping).toEqual({ [codeChanges[0].after.id]: receivers[0].codes[0].id });
	});

	it('needs an employer chosen when there are several, and the customer as receiver is optional', async () => {
		const user = userEvent.setup();
		const onSave = vi.fn().mockResolvedValue(undefined);
		render(
			<UppdragVy
				{...base}
				employers={[employer(), employer({ id: 'g2', name: 'Annan konsult AB', order: 1 })]}
				assignment={null}
				onSave={onSave}
			/>
		);
		await user.type(screen.getByLabelText('Namn'), 'Internt');
		expect((spara() as HTMLButtonElement).disabled).toBe(true);
		await user.click(screen.getByRole('button', { name: /^Arbetsgivare/ }));
		await user.click(within(sheet()).getByRole('button', { name: 'Annan konsult AB' }));
		await user.click(screen.getByRole('button', { name: /^Kund/ }));
		await user.click(within(sheet()).getByRole('button', { name: 'Kund A' }));
		await user.click(screen.getByRole('switch', { name: /Kunden får också veckorapporten/ }));
		await user.click(spara());
		const [, after, , receivers] = onSave.mock.calls[0]!;
		expect(after).toMatchObject({ employerId: 'g2', customerId: 'k1' });
		expect(receivers).toMatchObject([{ name: 'Annan konsult AB', position: 1 }]);
		expect(receivers).toHaveLength(1);
	});

	it('shows an error in the period sheet, and the period is not changed (ADR 0021)', async () => {
		const user = userEvent.setup();
		render(<UppdragVy {...base} assignment={assignment()} codes={codes} onSave={vi.fn()} />);
		await user.click(screen.getByRole('button', { name: /1 jan 2026 – tills vidare/ }));
		await user.clear(within(sheet()).getByLabelText('Omfattning'));
		await user.type(within(sheet()).getByLabelText('Omfattning'), '120');
		expect(within(sheet()).getByText('Mellan 0 och 100 %')).toBeTruthy();
		const klar = within(sheet()).getByRole('button', { name: 'Klar' }) as HTMLButtonElement;
		expect(klar.disabled).toBe(true);
		expect((spara() as HTMLButtonElement).disabled).toBe(true);
	});

	it('saves a renamed code with a changed billable flag and archives, and says when a save fails', async () => {
		const user = userEvent.setup();
		const onSave = vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValue(undefined);
		const a = assignment();
		render(<UppdragVy {...base} assignment={a} codes={codes} onSave={onSave} />);
		await user.click(screen.getByRole('button', { name: /Intern tid/ }));
		expect(within(sheet()).getByText('Ändra tidkod')).toBeTruthy();
		const klar = () => within(sheet()).getByRole('button', { name: 'Klar' }) as HTMLButtonElement;
		expect(klar().disabled).toBe(true);
		await user.clear(within(sheet()).getByLabelText('Namn'));
		await user.type(within(sheet()).getByLabelText('Namn'), 'Interna möten');
		await user.click(within(sheet()).getByRole('switch', { name: /Debiterbar/ }));
		await user.click(klar());
		expect(screen.getByText('Interna möten')).toBeTruthy();
		expect(screen.getByText('Ändringar som påverkar flexen skrivs i ändringsloggen.')).toBeTruthy();
		await user.click(spara());
		await screen.findByText('Det gick inte att spara');
		expect(onSave.mock.calls[0]![2]).toEqual([
			{ before: codes[1], after: { ...codes[1], name: 'Interna möten', billable: true } }
		]);

		await user.click(screen.getByRole('button', { name: 'Arkivera uppdraget' }));
		await screen.findByLabelText('Sista dag');
		await user.click(within(sheet()).getByRole('button', { name: 'Arkivera' }));
		await waitFor(() => expect(screen.queryByText('Det gick inte att spara')).toBeNull());
		expect(onSave.mock.calls[1]).toEqual([
			a,
			{ ...a, archived: true, endDate: '2026-11-20' },
			[],
			[],
			[]
		]);
	});

	describe('archiving gives the assignment an end (issue 217)', () => {
		const a = assignment({
			terms: [{ from: '2026-09-01', scopePercent: 100, workdayMinutes: 480 }]
		});
		const archive = { name: 'Arkivera uppdraget' };
		const lastDay = () => screen.getByLabelText<HTMLInputElement>('Sista dag');
		const confirm = () =>
			within(sheet()).getByRole<HTMLButtonElement>('button', { name: 'Arkivera' });

		it('suggests the last day with time, and refuses a day before the last period', async () => {
			const user = userEvent.setup();
			const onSave = vi.fn().mockResolvedValue(undefined);
			render(<UppdragVy {...base} assignment={a} onSave={onSave} />);
			await user.click(screen.getByRole('button', archive));
			expect((await screen.findByLabelText<HTMLInputElement>('Sista dag')).value).toBe(
				'2026-11-20'
			);
			expect(screen.getByText('Senaste dagen med tid på uppdraget.')).toBeTruthy();
			expect(onSave).not.toHaveBeenCalled();
			await user.clear(lastDay());
			expect(confirm().disabled).toBe(true);
			await user.type(lastDay(), '2026-08-31');
			expect(screen.getByText('Tidigast 1 september 2026, då sista perioden börjar.')).toBeTruthy();
			expect(confirm().disabled).toBe(true);
			await user.clear(lastDay());
			await user.type(lastDay(), '2026-10-30');
			await user.click(confirm());
			expect(onSave).toHaveBeenCalledExactlyOnceWith(
				a,
				{ ...a, archived: true, endDate: '2026-10-30' },
				[],
				[],
				[]
			);
			expect(screen.queryByRole('dialog')).toBeNull();
		});

		it('suggests nothing when the last day cannot be read', async () => {
			const user = userEvent.setup();
			const onLastDay = vi.fn().mockRejectedValue(new Error('offline'));
			render(<UppdragVy {...base} assignment={a} onSave={vi.fn()} onLastDay={onLastDay} />);
			await user.click(screen.getByRole('button', archive));
			expect((await screen.findByLabelText<HTMLInputElement>('Sista dag')).value).toBe('');
			expect(
				screen.getByText('Senaste dagen med tid gick inte att läsa. Välj datum.')
			).toBeTruthy();
			expect(confirm().disabled).toBe(true);
		});

		it('says when later sick days are shared with another assignment', async () => {
			const user = userEvent.setup();
			const onLastDay = vi
				.fn()
				.mockResolvedValue({ day: '2026-11-13', sharedSickTo: '2026-11-20' });
			render(<UppdragVy {...base} assignment={a} onSave={vi.fn()} onLastDay={onLastDay} />);
			await user.click(screen.getByRole('button', archive));
			expect((await screen.findByLabelText<HTMLInputElement>('Sista dag')).value).toBe(
				'2026-11-13'
			);
			expect(screen.getByText(/till och med 20 november 2026 delas med ett annat/)).toBeTruthy();
		});

		it('archives one that has an end, and an internal one, as they are', async () => {
			const user = userEvent.setup();
			const onSave = vi.fn().mockResolvedValue(undefined);
			for (const own of [assignment({ endDate: '2026-12-31' }), assignment({ internal: true })]) {
				render(<UppdragVy {...base} assignment={own} onSave={onSave} />);
				await user.click(screen.getByRole('button', archive));
				expect(onSave).toHaveBeenLastCalledWith(own, { ...own, archived: true }, [], [], []);
				cleanup();
			}
		});

		it('says that unsaved periods are dropped, so that they cannot take the end away', async () => {
			const user = userEvent.setup();
			const onSave = vi.fn().mockResolvedValue(undefined);
			const { rerender } = render(<UppdragVy {...base} assignment={a} onSave={onSave} />);
			await user.click(screen.getByRole('button', { name: /tills vidare/ }));
			await user.clear(within(sheet()).getByLabelText('Omfattning'));
			await user.type(within(sheet()).getByLabelText('Omfattning'), '50');
			await user.click(within(sheet()).getByRole('button', { name: 'Klar' }));
			await user.click(screen.getByRole('button', archive));
			await screen.findByLabelText('Sista dag');
			expect(
				screen.getByText('Ändringarna du inte sparat under Omfattning försvinner.')
			).toBeTruthy();
			await user.click(confirm());
			const saved = onSave.mock.calls[0]![1];
			rerender(<UppdragVy {...base} assignment={saved} onSave={onSave} />);
			await waitFor(() =>
				expect(screen.getByRole('button', { name: /– 20 nov 2026/ })).toBeTruthy()
			);
			expect((spara() as HTMLButtonElement).disabled).toBe(true);
		});

		it('says that an archived one has no end, and sets it without restoring it', async () => {
			const user = userEvent.setup();
			const onSave = vi.fn().mockResolvedValue(undefined);
			const archived = { ...a, archived: true };
			render(<UppdragVy {...base} assignment={archived} onSave={onSave} />);
			expect(screen.getByText('Slutdatum saknas')).toBeTruthy();
			await user.click(screen.getByRole('button', { name: 'Sätt slutdatum' }));
			await screen.findByLabelText('Sista dag');
			await user.click(within(sheet()).getByRole('button', { name: 'Spara' }));
			expect(onSave).toHaveBeenCalledExactlyOnceWith(
				archived,
				{ ...archived, endDate: '2026-11-20' },
				[],
				[],
				[]
			);
		});

		it('says that a restored one still has its end', () => {
			const restored = { ...a, endDate: '2026-11-20' };
			const { rerender } = render(<UppdragVy {...base} assignment={restored} onSave={vi.fn()} />);
			expect(screen.getByText('Uppdraget slutade 20 november 2026')).toBeTruthy();
			rerender(<UppdragVy {...base} assignment={{ ...a, endDate: base.today }} onSave={vi.fn()} />);
			expect(screen.queryByText(/^Uppdraget slutade/)).toBeNull();
		});
	});

	it('adds a period from a chosen day and ends the last one (ADR 0021)', async () => {
		const user = userEvent.setup();
		const onSave = vi.fn().mockResolvedValue(undefined);
		render(<UppdragVy {...base} assignment={assignment()} codes={codes} onSave={onSave} />);
		await user.click(screen.getByRole('button', { name: 'Ny period' }));
		const from = within(sheet()).getByLabelText('Från') as HTMLInputElement;
		expect(from.value).toBe('2026-11-26');
		await user.clear(from);
		await user.type(from, '2026-10-05');
		await user.clear(within(sheet()).getByLabelText('Omfattning'));
		await user.type(within(sheet()).getByLabelText('Omfattning'), '0');
		await user.type(within(sheet()).getByLabelText('Till'), '2027-06-30');
		await user.click(within(sheet()).getByRole('button', { name: 'Lägg till' }));
		expect(screen.getByRole('button', { name: /1 jan – 4 okt 2026/ })).toBeTruthy();
		expect(screen.getByRole('button', { name: /5 okt 2026 – 30 jun 2027/ })).toBeTruthy();
		await user.click(spara());
		const [, after] = onSave.mock.calls[0]!;
		expect(after).toMatchObject({
			startDate: '2026-01-01',
			endDate: '2027-06-30',
			terms: [
				{ from: '2026-01-01', scopePercent: 100, workdayMinutes: 480 },
				{ from: '2026-10-05', scopePercent: 0, workdayMinutes: 480 }
			]
		});
	});

	it('moves where a period starts, and removes one (ADR 0021)', async () => {
		const user = userEvent.setup();
		const onSave = vi.fn().mockResolvedValue(undefined);
		// 80 % from 2 November, but it really applied from 5 October.
		const a = assignment({
			terms: [
				{ from: '2026-01-01', scopePercent: 100, workdayMinutes: 480 },
				{ from: '2026-11-02', scopePercent: 80, workdayMinutes: 480 }
			]
		});
		render(<UppdragVy {...base} assignment={a} codes={codes} onSave={onSave} />);
		expect(
			screen.getByRole('button', { name: /2 nov 2026 – tills vidare.*gäller nu/ })
		).toBeTruthy();
		await user.click(screen.getByRole('button', { name: /2 nov 2026 – tills vidare/ }));
		const from = within(sheet()).getByLabelText('Från');
		await user.clear(from);
		await user.type(from, '2026-10-05');
		await user.click(within(sheet()).getByRole('button', { name: 'Klar' }));
		await user.click(spara());
		expect(onSave.mock.calls[0]![1].terms).toEqual([
			{ from: '2026-01-01', scopePercent: 100, workdayMinutes: 480 },
			{ from: '2026-10-05', scopePercent: 80, workdayMinutes: 480 }
		]);

		await user.click(screen.getByRole('button', { name: /5 okt 2026 – tills vidare/ }));
		await user.click(within(sheet()).getByRole('button', { name: 'Ta bort perioden' }));
		expect(screen.getByRole('button', { name: /1 jan 2026 – tills vidare/ })).toBeTruthy();
	});

	it('will not end a period before it starts', async () => {
		const user = userEvent.setup();
		render(<UppdragVy {...base} assignment={assignment()} codes={codes} onSave={vi.fn()} />);
		await user.click(screen.getByRole('button', { name: /1 jan 2026 – tills vidare/ }));
		expect(within(sheet()).queryByRole('button', { name: 'Ta bort perioden' })).toBeNull();
		await user.type(within(sheet()).getByLabelText('Till'), '2025-12-31');
		expect(within(sheet()).getByText('Tidigast periodens start')).toBeTruthy();
	});

	it('follows newer values from the server in what has not been touched (cache, then server)', async () => {
		const user = userEvent.setup();
		const props = { ...base, codes, onSave: vi.fn() };
		const { rerender } = render(<UppdragVy {...props} assignment={assignment()} />);
		rerender(
			<UppdragVy
				{...props}
				assignment={assignment({ endDate: '2027-06-30' })}
				codes={[{ ...codes[0]!, name: 'Systemutveckling' }, ...codes.slice(1)]}
			/>
		);
		expect(screen.getByRole('button', { name: /1 jan 2026 – 30 jun 2027/ })).toBeTruthy();
		expect(screen.getByRole('button', { name: /^Systemutveckling/ })).toBeTruthy();
		expect((spara() as HTMLButtonElement).disabled).toBe(true);

		await user.clear(screen.getByLabelText('Namn'));
		await user.type(screen.getByLabelText('Namn'), 'Eget namn');
		rerender(<UppdragVy {...props} assignment={assignment({ name: 'Från servern' })} />);
		expect((screen.getByLabelText('Namn') as HTMLInputElement).value).toBe('Eget namn');
	});

	it('deletes after the confirmation, and shows why when it may not', async () => {
		const user = userEvent.setup();
		const onDelete = vi
			.fn()
			.mockResolvedValueOnce('Uppdraget har skickade veckor. Arkivera det i stället.')
			.mockResolvedValue(null);
		render(<UppdragVy {...base} assignment={assignment()} onSave={vi.fn()} onDelete={onDelete} />);
		expect(screen.queryByRole('button', { name: 'Radera uppdraget' })).toBeTruthy();
		const remove = async () => {
			await user.click(screen.getByRole('button', { name: 'Radera uppdraget' }));
			const dialog = await screen.findByRole('alertdialog', { name: 'Radera uppdraget?' });
			await user.click(within(dialog).getByRole('button', { name: 'Radera' }));
		};
		await remove();
		expect(
			await screen.findByText('Uppdraget har skickade veckor. Arkivera det i stället.')
		).toBeTruthy();
		await remove();
		await waitFor(() => expect(screen.queryByText(/skickade veckor\. Arkivera/)).toBeNull());
		expect(onDelete).toHaveBeenCalledWith('a1');
		expect(onDelete).toHaveBeenCalledTimes(2);
	});

	it('offers no delete for a new assignment', () => {
		render(<UppdragVy {...base} assignment={null} onSave={vi.fn()} />);
		expect(screen.queryByRole('button', { name: 'Radera uppdraget' })).toBeNull();
	});

	it('adds, changes and removes standard-day slots, and saves them with the assignment', async () => {
		const user = userEvent.setup();
		const onSave = vi.fn().mockResolvedValue(undefined);
		const saved = assignment({
			name: 'Uppdrag A',
			employerId: 'g1',
			standardDay: [{ start: '12:45', end: '16:45', codeId: 'c2' }]
		});
		render(<UppdragVy {...base} codes={codes} assignment={saved} onSave={onSave} />);
		expect(screen.getByText('12:45–16:45')).toBeTruthy();

		await user.click(screen.getByRole('button', { name: 'Lägg till pass' }));
		const klar = () => within(sheet()).getByRole('button', { name: 'Klar' }) as HTMLButtonElement;
		expect(klar().disabled).toBe(true);
		// The standard day goes in quarters (ADR 0013).
		await user.click(within(sheet()).getByRole('textbox', { name: 'Start' }));
		expect(screen.getByRole('spinbutton', { name: 'Minut' }).getAttribute('aria-valuemax')).toBe(
			'45'
		);
		await user.click(screen.getByRole('button', { name: 'Avbryt' }));
		await pickTime(user, 'Start', '08:00');
		await pickTime(user, 'Slut', '13:00');
		expect(within(sheet()).getByText('Överlappar ett annat pass')).toBeTruthy();
		expect(klar().disabled).toBe(true);
		await pickTime(user, 'Slut', '07:00');
		expect(within(sheet()).getByText('Slutet ska vara efter starten')).toBeTruthy();
		await pickTime(user, 'Slut', '12:00');
		await user.click(klar());
		expect(screen.getByText('08:00–12:00')).toBeTruthy();

		// The afternoon slot moves to Utveckling, then goes.
		await user.click(screen.getByRole('button', { name: /12:45–16:45/ }));
		await user.click(within(sheet()).getByRole('button', { name: 'Utveckling' }));
		await user.click(klar());
		await user.click(screen.getByRole('button', { name: /12:45–16:45/ }));
		await user.click(within(sheet()).getByRole('button', { name: 'Ta bort' }));
		expect(screen.queryByText('12:45–16:45')).toBeNull();

		await user.click(spara());
		const [, after] = onSave.mock.calls[0]!;
		expect(after.standardDay).toEqual([{ start: '08:00', end: '12:00', codeId: 'c1' }]);
	});

	it('adds a pause within a pass, and holds the save while a pause is outside (issue 104)', async () => {
		const user = userEvent.setup();
		const onSave = vi.fn().mockResolvedValue(undefined);
		const saved = assignment({
			name: 'Uppdrag A',
			employerId: 'g1',
			standardDay: [{ start: '08:00', end: '17:00', codeId: 'c1' }]
		});
		render(<UppdragVy {...base} codes={codes} assignment={saved} onSave={onSave} />);
		const klar = () => within(sheet()).getByRole('button', { name: 'Klar' }) as HTMLButtonElement;

		await user.click(screen.getByRole('button', { name: 'Lägg till paus' }));
		expect(within(sheet()).queryByText('TIDKOD')).toBeNull();
		await pickTime(user, 'Start', '17:00');
		await pickTime(user, 'Slut', '17:30');
		expect(within(sheet()).getByText('Pausen ska ligga inom ett pass')).toBeTruthy();
		expect(klar().disabled).toBe(true);
		await pickTime(user, 'Start', '12:00');
		await pickTime(user, 'Slut', '12:30');
		await user.click(klar());
		expect(screen.getByText('12:00–12:30')).toBeTruthy();
		expect(screen.getByText('Paus')).toBeTruthy();

		// The pass shrinks past the pause: the row says so and the assignment cannot be saved.
		await user.click(screen.getByRole('button', { name: /08:00–17:00/ }));
		await pickTime(user, 'Slut', '11:00');
		await user.click(klar());
		expect(screen.getByText('Pausen ska ligga inom ett pass')).toBeTruthy();
		expect((spara() as HTMLButtonElement).disabled).toBe(true);
		await user.click(screen.getByRole('button', { name: /08:00–11:00/ }));
		await pickTime(user, 'Slut', '17:00');
		await user.click(klar());

		await user.click(spara());
		const [, after] = onSave.mock.calls[0]!;
		expect(after.standardDay).toEqual([
			{ start: '08:00', end: '17:00', codeId: 'c1' },
			{ start: '12:00', end: '12:30', codeId: '', kind: 'pause' }
		]);
	});
});

describe('PartVy', () => {
	it('saves a new employer with its suggestion for the report', async () => {
		const user = userEvent.setup();
		const onSave = vi.fn().mockResolvedValue(undefined);
		render(
			<PartVy
				kind="employer"
				value={null}
				nextOrder={3}
				online
				onSave={onSave}
				onDelete={vi.fn()}
			/>
		);
		await user.type(screen.getByLabelText('Arbetsgivare'), '  Exempelkonsult AB ');
		await user.click(screen.getByRole('radio', { name: 'Faktisk tid' }));
		await user.click(spara());
		expect(onSave).toHaveBeenCalledWith(null, {
			id: expect.any(String),
			name: 'Exempelkonsult AB',
			suggestionMode: 'actualQuarter',
			archived: false,
			order: 3,
			terms: [],
			endDate: null,
			openingFlex: 0
		});
	});

	it('gives the employment its periods and opening balance (ADR 0021)', async () => {
		const user = userEvent.setup();
		const onSave = vi.fn().mockResolvedValue(undefined);
		const g = employer();
		render(
			<PartVy
				kind="employer"
				value={g}
				nextOrder={3}
				online
				today="2026-11-26"
				onSave={onSave}
				onDelete={vi.fn()}
			/>
		);
		expect(screen.getByText(/Utan omfattning räknas flexen bara per uppdrag/)).toBeTruthy();
		await user.click(screen.getByRole('button', { name: 'Ny period' }));
		await user.type(within(sheet()).getByLabelText('Från'), '2026-01-05');
		await user.click(within(sheet()).getByRole('button', { name: 'Lägg till' }));
		await user.click(screen.getByRole('button', { name: 'Ny period' }));
		expect((within(sheet()).getByLabelText('Från') as HTMLInputElement).value).toBe('2026-11-26');
		await user.clear(within(sheet()).getByLabelText('Omfattning'));
		await user.type(within(sheet()).getByLabelText('Omfattning'), '80');
		await user.click(within(sheet()).getByRole('button', { name: 'Lägg till' }));
		await user.clear(screen.getByLabelText('Ingående flexsaldo'));
		await user.type(screen.getByLabelText('Ingående flexsaldo'), '-2,5');
		await user.click(spara());
		expect(onSave).toHaveBeenCalledWith(g, {
			...g,
			terms: [
				{ from: '2026-01-05', scopePercent: 100, workdayMinutes: 480 },
				{ from: '2026-11-26', scopePercent: 80, workdayMinutes: 480 }
			],
			endDate: null,
			openingFlex: -150
		});
	});

	it('removes the only period, and follows a newer stored value it has not changed', async () => {
		const user = userEvent.setup();
		const onSave = vi.fn().mockResolvedValue(undefined);
		const g = employer({
			terms: [{ from: '2026-01-05', scopePercent: 100, workdayMinutes: 480 }],
			endDate: '2026-12-31',
			openingFlex: 240
		});
		const view = (value: typeof g) => (
			<PartVy
				kind="employer"
				value={value}
				nextOrder={3}
				online
				today="2026-11-26"
				onSave={onSave}
				onDelete={vi.fn()}
			/>
		);
		const { rerender } = render(view(g));
		// A positive balance shows with its sign and is not a change.
		expect((screen.getByLabelText('Ingående flexsaldo') as HTMLInputElement).value).toBe('+4');
		expect((spara() as HTMLButtonElement).disabled).toBe(true);
		// The server's newer value replaces what the form had, untouched.
		rerender(view({ ...g, openingFlex: 60 }));
		expect((screen.getByLabelText('Ingående flexsaldo') as HTMLInputElement).value).toBe('+1');
		await user.click(screen.getByRole('button', { name: /^5 jan – 31 dec 2026/ }));
		expect(within(sheet()).getByText(/skrivs i ändringsloggen/)).toBeTruthy();
		await user.click(within(sheet()).getByRole('button', { name: 'Ta bort perioden' }));
		await user.click(spara());
		expect(onSave).toHaveBeenCalledWith(
			{ ...g, openingFlex: 60 },
			{ ...g, openingFlex: 60, terms: [], endDate: null }
		);
	});

	it('adds, changes and archives an internal code, each saved at once (ADR 0024)', async () => {
		const user = userEvent.setup();
		const onSave = vi.fn().mockResolvedValue(undefined);
		const employed = employer({
			terms: [{ from: '2026-01-01', scopePercent: 100, workdayMinutes: 480 }]
		});
		const internal = [code('m1', { assignmentId: 'i1', name: 'Internmöte', billable: false })];
		render(
			<PartVy
				kind="employer"
				value={employed}
				nextOrder={1}
				online
				internal={{ codes: internal, onSave, onDelete: vi.fn() }}
				onSave={vi.fn()}
				onDelete={vi.fn()}
			/>
		);
		expect(screen.getByRole('heading', { name: 'Interna tidkoder' })).toBeTruthy();
		await user.click(screen.getByRole('button', { name: 'Lägg till intern tidkod' }));
		// An internal code starts as not billable.
		expect(within(sheet()).getByRole('switch', { name: 'Debiterbar' })).toHaveProperty(
			'checked',
			false
		);
		await user.type(within(sheet()).getByLabelText('Namn'), ' Utbildning ');
		await user.click(within(sheet()).getByRole('button', { name: 'Lägg till' }));
		expect(onSave).toHaveBeenLastCalledWith({
			before: null,
			after: {
				id: expect.any(String),
				assignmentId: '',
				name: 'Utbildning',
				billable: false,
				archived: false,
				order: 1
			}
		});
		await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

		await user.click(screen.getByRole('button', { name: /^Internmöte/ }));
		await user.click(within(sheet()).getByRole('switch', { name: 'Debiterbar' }));
		await user.click(within(sheet()).getByRole('button', { name: 'Klar' }));
		expect(onSave).toHaveBeenLastCalledWith({
			before: internal[0],
			after: { ...internal[0], billable: true }
		});
		await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

		await user.click(screen.getByRole('button', { name: /^Internmöte/ }));
		await user.click(within(sheet()).getByRole('button', { name: 'Arkivera tidkoden' }));
		expect(onSave).toHaveBeenLastCalledWith({
			before: internal[0],
			after: { ...internal[0], archived: true }
		});
	});

	it('asks for the employment before an internal code, and keeps the sheet open when the save fails', async () => {
		const user = userEvent.setup();
		const onSave = vi.fn().mockRejectedValue(new Error('offline'));
		const view = (value: ReturnType<typeof employer>) => (
			<PartVy
				kind="employer"
				value={value}
				nextOrder={1}
				online
				internal={{ codes: [], onSave, onDelete: vi.fn() }}
				onSave={vi.fn()}
				onDelete={vi.fn()}
			/>
		);
		const { rerender } = render(view(employer()));
		expect(screen.queryByRole('button', { name: 'Lägg till intern tidkod' })).toBeNull();
		expect(screen.getByText(/Lägg till anställningens omfattning och spara först/)).toBeTruthy();
		rerender(
			view(employer({ terms: [{ from: '2026-01-01', scopePercent: 100, workdayMinutes: 480 }] }))
		);
		await user.click(screen.getByRole('button', { name: 'Lägg till intern tidkod' }));
		await user.type(within(sheet()).getByLabelText('Namn'), 'Administration');
		await user.click(within(sheet()).getByRole('button', { name: 'Lägg till' }));
		await waitFor(() => expect(screen.getByText('Det gick inte att spara')).toBeTruthy());
		expect(within(sheet()).getByLabelText('Namn')).toHaveProperty('value', 'Administration');
	});

	it('renames a customer, and Spara is off until the name changes', async () => {
		const user = userEvent.setup();
		const onSave = vi.fn().mockResolvedValue(undefined);
		const k = customer();
		render(
			<PartVy kind="customer" value={k} nextOrder={3} online onSave={onSave} onDelete={vi.fn()} />
		);
		expect((spara() as HTMLButtonElement).disabled).toBe(true);
		await user.clear(screen.getByLabelText('Kund'));
		await user.type(screen.getByLabelText('Kund'), 'Kund C');
		await user.click(spara());
		expect(onSave).toHaveBeenCalledWith(k, { ...k, name: 'Kund C' });
	});
});

const kund: LegacyReceiver = {
	id: 'r1',
	assignmentId: 'a1',
	name: 'Kund A',
	position: 2,
	suggestionMode: 'fillNorm',
	codes: [
		{ id: 'k1', name: '1001 Utveckling' },
		{ id: 'k2', name: '1002 Möten' }
	],
	mapping: { c1: 'k1', semester: 'k2' },
	archived: false,
	party: null
};

describe('MottagareVy', () => {
	const base = {
		onDelete: vi.fn(),
		assignmentId: 'a1',
		codes,
		absenceTypes: DEFAULT_ABSENCE_TYPES,
		online: true
	};

	it('saves a new receiver last in the chain with its codes and mapping', async () => {
		const user = userEvent.setup();
		const onSave = vi.fn().mockResolvedValue(undefined);
		render(<MottagareVy {...base} receiver={null} receivers={[kund]} onSave={onSave} />);
		await user.type(screen.getByLabelText('Namn'), 'Mellanhanden');
		await user.click(screen.getByRole('radio', { name: 'Faktisk tid' }));
		await user.click(screen.getByRole('button', { name: 'Lägg till kod' }));
		await user.type(within(sheet()).getByLabelText('Kod och namn'), 'M-1 Konsult');
		await user.click(within(sheet()).getByRole('button', { name: 'Lägg till' }));
		await user.click(screen.getByRole('button', { name: /^Utveckling/ }));
		await user.click(within(sheet()).getByRole('button', { name: 'M-1 Konsult' }));
		expect(screen.getByText('Intern tid saknar kod hos Mellanhanden')).toBeTruthy();
		await user.click(spara());

		const [before, after] = onSave.mock.calls[0]!;
		expect(before).toBeNull();
		const own = after.codes[0];
		expect(after).toEqual({
			id: expect.stringMatching(/^[A-Za-z0-9]{20}$/),
			assignmentId: 'a1',
			name: 'Mellanhanden',
			position: 3,
			suggestionMode: 'actualQuarter',
			codes: [{ id: own.id, name: 'M-1 Konsult' }],
			mapping: { c1: own.id },
			archived: false,
			party: null
		});
	});

	it('leaves an absence type out of the report', async () => {
		const user = userEvent.setup();
		const onSave = vi.fn().mockResolvedValue(undefined);
		render(<MottagareVy {...base} receiver={kund} receivers={[kund]} onSave={onSave} />);
		expect((spara() as HTMLButtonElement).disabled).toBe(true);
		await user.click(screen.getByRole('button', { name: /^Semester/ }));
		await user.click(within(sheet()).getByRole('button', { name: 'Rapporteras inte' }));
		await user.click(spara());
		expect(onSave).toHaveBeenCalledWith(kund, { ...kund, mapping: { c1: 'k1' } });
	});
});

describe('FranvaroVy', () => {
	const base = {
		onDeleteAbsenceType: vi.fn(),
		absenceTypes: DEFAULT_ABSENCE_TYPES,
		freeDays: [{ date: '2027-05-07', free: true, name: 'Klämdag' }],
		today: '2026-11-26',
		online: true
	};

	it('changes how an absence type counts, and adds a new one', async () => {
		const user = userEvent.setup();
		const onSaveAbsenceType = vi.fn().mockResolvedValue(undefined);
		render(<FranvaroVy {...base} onSaveAbsenceType={onSaveAbsenceType} onSaveFreeDay={vi.fn()} />);
		await user.click(screen.getByRole('button', { name: /^Bänktid/ }));
		await user.click(within(sheet()).getByRole('radio', { name: 'Arbetad tid' }));
		await user.click(within(sheet()).getByRole('button', { name: 'Spara' }));
		expect(onSaveAbsenceType).toHaveBeenLastCalledWith(DEFAULT_ABSENCE_TYPES[3], {
			...DEFAULT_ABSENCE_TYPES[3],
			counting: 'worked'
		});
		await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

		await user.click(screen.getByRole('button', { name: 'Lägg till frånvarotyp' }));
		await user.type(within(sheet()).getByLabelText('Namn'), 'Föräldramöte');
		await user.click(within(sheet()).getByRole('button', { name: 'Spara' }));
		expect(onSaveAbsenceType).toHaveBeenLastCalledWith(null, {
			id: expect.any(String),
			name: 'Föräldramöte',
			counting: 'fillsNorm',
			archived: false,
			order: 6
		});
	});

	it('makes an eve a workday with its switch', async () => {
		const user = userEvent.setup();
		const onSaveFreeDay = vi.fn().mockResolvedValue(undefined);
		render(<FranvaroVy {...base} onSaveAbsenceType={vi.fn()} onSaveFreeDay={onSaveFreeDay} />);
		await user.click(screen.getByRole('switch', { name: /Julafton 2026/ }));
		expect(onSaveFreeDay).toHaveBeenCalledWith(null, {
			date: '2026-12-24',
			free: false,
			name: 'Julafton'
		});
	});

	it('adds, renames and removes an own free day', async () => {
		const user = userEvent.setup();
		const onSaveFreeDay = vi.fn().mockResolvedValue(undefined);
		render(<FranvaroVy {...base} onSaveAbsenceType={vi.fn()} onSaveFreeDay={onSaveFreeDay} />);

		await user.click(screen.getByRole('button', { name: 'Lägg till ledig dag' }));
		await user.type(within(sheet()).getByLabelText('Datum'), '2027-05-07');
		expect(within(sheet()).getByText('Den dagen finns redan')).toBeTruthy();
		await user.clear(within(sheet()).getByLabelText('Datum'));
		await user.type(within(sheet()).getByLabelText('Datum'), '2027-05-14');
		await user.type(within(sheet()).getByLabelText('Namn'), 'Klämdag');
		await user.click(within(sheet()).getByRole('button', { name: 'Spara' }));
		expect(onSaveFreeDay).toHaveBeenLastCalledWith(null, {
			date: '2027-05-14',
			free: true,
			name: 'Klämdag'
		});
		await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

		await user.click(screen.getByRole('button', { name: /^Fredag 7 maj 2027/ }));
		await user.click(within(sheet()).getByRole('button', { name: 'Ta bort' }));
		expect(onSaveFreeDay).toHaveBeenLastCalledWith(base.freeDays[0], null);
	});
});

describe('useRoute', () => {
	function Shown() {
		const route = useRoute();
		return <p>{route.view}</p>;
	}

	it('follows the address after #', async () => {
		location.hash = '#/installningar';
		render(<Shown />);
		expect(screen.getByText('installningar')).toBeTruthy();
		act(() => {
			location.hash = '#/installningar/franvaro';
			window.dispatchEvent(new HashChangeEvent('hashchange'));
		});
		expect(screen.getByText('franvaro')).toBeTruthy();
	});
});

describe('Export', () => {
	const button = () => screen.getByRole('button', { name: 'Exportera all data' });
	const restoreButton = () => screen.getByRole('button', { name: 'Återställ från fil' });
	const noRestore = () => Promise.resolve({ restored: 0, existed: 0 });
	const exported = exportFile(
		[
			{ path: 'entries/e1', data: { note: 'Påhittad' } },
			{ path: 'entries/e2', data: { note: 'Påhittad' } }
		],
		Date.UTC(2026, 10, 26, 9)
	);
	const pick = (user: ReturnType<typeof userEvent.setup>, content: string) =>
		user.upload(
			screen.getByLabelText('Fil att återställa'),
			new File([content], 'tidrapporten-2026-11-26.json', { type: 'application/json' })
		);

	it('exports on a press and says when it fails', async () => {
		const user = userEvent.setup();
		const onExport = vi
			.fn()
			.mockRejectedValueOnce(new Error('unavailable'))
			.mockResolvedValue(undefined);
		render(<Export online onExport={onExport} onRestore={noRestore} onEmpty={vi.fn()} />);
		await user.click(button());
		expect(await screen.findByText('Det gick inte att exportera')).toBeTruthy();
		await user.click(button());
		await waitFor(() => expect(screen.queryByText('Det gick inte att exportera')).toBeNull());
		expect(onExport).toHaveBeenCalledTimes(2);
	});

	it('waits for the network, since both read from and write to the server', () => {
		render(<Export online={false} onExport={vi.fn()} onRestore={noRestore} onEmpty={vi.fn()} />);
		expect(button().hasAttribute('disabled')).toBe(true);
		expect(restoreButton().hasAttribute('disabled')).toBe(true);
	});

	it('restores a chosen file after the confirmation and says what came back', async () => {
		const user = userEvent.setup({ applyAccept: false });
		const onRestore = vi.fn().mockResolvedValue({ restored: 1, existed: 1 });
		render(<Export online onExport={vi.fn()} onRestore={onRestore} onEmpty={vi.fn()} />);
		const click = vi.spyOn(HTMLInputElement.prototype, 'click');
		await user.click(restoreButton());
		expect(click).toHaveBeenCalled();
		await pick(user, JSON.stringify(exported));
		const dialog = await screen.findByRole('alertdialog', { name: 'Återställa från filen?' });
		expect(dialog.textContent).toContain('exporterad 26 nov. 2026 och har 2 dokument');
		await user.click(within(dialog).getByRole('button', { name: 'Återställ' }));
		expect(onRestore).toHaveBeenCalledWith(exported);
		expect(await screen.findByText('1 dokument återställt')).toBeTruthy();
		expect(screen.getByText('1 dokument fanns redan och lämnades orört.')).toBeTruthy();
	});

	it('refuses a file that is no export, and says when the restore fails', async () => {
		const user = userEvent.setup({ applyAccept: false });
		const onRestore = vi.fn().mockRejectedValue(new Error('internal'));
		render(<Export online onExport={vi.fn()} onRestore={onRestore} onEmpty={vi.fn()} />);
		await pick(user, 'inte json');
		expect(await screen.findByText('Filen är ingen export från Tidrapporten.')).toBeTruthy();
		await pick(user, JSON.stringify({ ...exported, schemaVersion: 9 }));
		expect(await screen.findByText('Filen har formatet 9, och appen läser 1.')).toBeTruthy();
		expect(onRestore).not.toHaveBeenCalled();

		await pick(user, JSON.stringify(exported));
		await user.click(
			within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Återställ' })
		);
		expect(await screen.findByText('Det gick inte att återställa')).toBeTruthy();
	});

	it('says when nothing was missing', async () => {
		const user = userEvent.setup({ applyAccept: false });
		render(
			<Export
				online
				onExport={vi.fn()}
				onRestore={() => Promise.resolve({ restored: 0, existed: 2 })}
				onEmpty={vi.fn()}
			/>
		);
		await pick(user, JSON.stringify(exported));
		await user.click(
			within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Återställ' })
		);
		expect(await screen.findByText('Inget saknades')).toBeTruthy();
		expect(screen.getByText('2 dokument fanns redan och lämnades orörda.')).toBeTruthy();
	});

	it('empties the account only after TÖM is typed, and says when it fails', async () => {
		const user = userEvent.setup();
		const onEmpty = vi
			.fn()
			.mockRejectedValueOnce(new Error('internal'))
			.mockResolvedValue(undefined);
		render(<Export online onExport={vi.fn()} onRestore={noRestore} onEmpty={onEmpty} />);
		const ask = async () => {
			await user.click(screen.getByRole('button', { name: 'Töm kontot' }));
			return screen.findByRole('alertdialog', { name: 'Töm kontot?' });
		};
		let dialog = await ask();
		const confirm = () => within(dialog).getByRole('button', { name: 'Ladda ner och töm' });
		expect(confirm().hasAttribute('disabled')).toBe(true);
		await user.type(within(dialog).getByLabelText('Skriv TÖM'), 'TÖ');
		expect(confirm().hasAttribute('disabled')).toBe(true);
		await user.type(within(dialog).getByLabelText('Skriv TÖM'), 'M');
		await user.click(confirm());
		expect(await screen.findByText('Det gick inte att tömma kontot')).toBeTruthy();

		// The word is asked for again each time.
		dialog = await ask();
		expect(confirm().hasAttribute('disabled')).toBe(true);
		await user.type(within(dialog).getByLabelText('Skriv TÖM'), 'töm');
		await user.click(confirm());
		await waitFor(() => expect(screen.queryByText('Det gick inte att tömma kontot')).toBeNull());
		expect(onEmpty).toHaveBeenCalledTimes(2);
	});

	it('puts the emptying in its own danger zone', () => {
		render(<Export online onExport={vi.fn()} onRestore={noRestore} onEmpty={vi.fn()} />);
		const zone = screen.getByRole('group', { name: 'Farozon' });
		expect(zone.className).toContain('farozon');
		expect(zone.className).toContain('kh-card--tone');
		expect(within(zone).getByRole('button', { name: 'Töm kontot' })).toBeTruthy();
		expect(within(zone).queryByRole('button', { name: 'Exportera all data' })).toBeNull();
	});

	it('does not empty offline', () => {
		render(<Export online={false} onExport={vi.fn()} onRestore={noRestore} onEmpty={vi.fn()} />);
		expect(screen.getByRole('button', { name: 'Töm kontot' }).hasAttribute('disabled')).toBe(true);
	});
});

describe('PaminnelserVy', () => {
	const device = { id: 'e1', fcmToken: 't', label: 'Chrome på dator', kind: 'web' as const };
	const setup = (overrides: Partial<React.ComponentProps<typeof PaminnelserVy>> = {}) => {
		const props = {
			settings: DEFAULT_SETTINGS,
			device,
			notificationsConfigured: true,
			androidPaired: false,
			online: true,
			onSave: vi.fn().mockResolvedValue(undefined),
			onEnableDevice: vi.fn().mockResolvedValue('on'),
			onDisableDevice: vi.fn().mockResolvedValue(undefined),
			onTest: vi.fn().mockResolvedValue(1),
			...overrides
		};
		render(<PaminnelserVy {...props} />);
		return props;
	};

	it('saves null, 0 and false when a reminder is turned off', async () => {
		const user = userEvent.setup();
		const { onSave } = setup();
		await user.click(screen.getByRole('switch', { name: 'Ingen timer igång' }));
		expect(onSave).toHaveBeenLastCalledWith({ ...DEFAULT_SETTINGS, noTimerBy: null });
		await user.click(screen.getByRole('switch', { name: 'Timern går sent' }));
		expect(onSave).toHaveBeenLastCalledWith({ ...DEFAULT_SETTINGS, timerRunningAt: null });
		await user.click(screen.getByRole('switch', { name: /^Dag utan tid/ }));
		expect(onSave).toHaveBeenLastCalledWith({ ...DEFAULT_SETTINGS, remindEmptyDay: false });
		await user.click(screen.getByRole('switch', { name: 'Veckorapporten inte skickad' }));
		expect(onSave).toHaveBeenLastCalledWith({ ...DEFAULT_SETTINGS, reportReminderFridayAt: null });
		await user.click(screen.getByRole('switch', { name: 'Flexsaldo över' }));
		expect(onSave).toHaveBeenLastCalledWith({ ...DEFAULT_SETTINGS, flexWarning: 0 });
	});

	it('saves the default when a reminder is turned on again', async () => {
		const user = userEvent.setup();
		const off = {
			...DEFAULT_SETTINGS,
			noTimerBy: null,
			timerRunningAt: null,
			remindEmptyDay: false,
			reportReminderFridayAt: null,
			flexWarning: 0,
			timerNotice: 'pauses' as const
		};
		const { onSave } = setup({ settings: off });
		await user.click(screen.getByRole('switch', { name: 'Timern går sent' }));
		expect(onSave).toHaveBeenLastCalledWith({ ...off, timerRunningAt: '19:00' });
		await user.click(screen.getByRole('switch', { name: 'Flexsaldo över' }));
		expect(onSave).toHaveBeenLastCalledWith({ ...off, flexWarning: 1200 });
		await user.click(screen.getByRole('switch', { name: 'Veckorapporten inte skickad' }));
		expect(onSave).toHaveBeenLastCalledWith({ ...off, reportReminderFridayAt: '15:00' });
		await user.click(screen.getByRole('switch', { name: /^Dag utan tid/ }));
		expect(onSave).toHaveBeenLastCalledWith({ ...off, remindEmptyDay: true });
	});

	it.each([
		['Mer arbete än schemat', 'remindOverSchedule'],
		['Läkarintyg behövs', 'remindCertificate'],
		['Sjuklönen tar slut', 'remindSickPayEnd'],
		['Slutdatumet närmar sig', 'remindSickLeaveEnd']
	] as const)('turns off "%s" of a sick leave, and on again (issue 187)', async (name, field) => {
		const user = userEvent.setup();
		const { onSave } = setup();
		await user.click(screen.getByRole('switch', { name: new RegExp(`^${name}`) }));
		expect(onSave).toHaveBeenLastCalledWith({ ...DEFAULT_SETTINGS, [field]: false });
		cleanup();
		const again = setup({ settings: { ...DEFAULT_SETTINGS, [field]: false } });
		await user.click(screen.getByRole('switch', { name: new RegExp(`^${name}`) }));
		expect(again.onSave).toHaveBeenLastCalledWith(DEFAULT_SETTINGS);
	});

	it('saves the Android notice for the whole day, offered only with the app paired (issue 169)', async () => {
		const user = userEvent.setup();
		setup();
		expect(screen.queryByRole('switch', { name: /^Notis hela dagen/ })).toBeNull();
		cleanup();
		const { onSave } = setup({ androidPaired: true });
		const allDay = screen.getByRole('switch', { name: /^Notis hela dagen/ });
		expect((allDay as HTMLInputElement).checked).toBe(false);
		await user.click(allDay);
		expect(onSave).toHaveBeenLastCalledWith({ ...DEFAULT_SETTINGS, timerNotice: 'allDay' });
		cleanup();
		const on = setup({
			androidPaired: true,
			settings: { ...DEFAULT_SETTINGS, timerNotice: 'allDay' }
		});
		await user.click(screen.getByRole('switch', { name: /^Notis hela dagen/ }));
		expect(on.onSave).toHaveBeenLastCalledWith({ ...DEFAULT_SETTINGS, timerNotice: 'pauses' });
	});

	it('saves a time from the wheels, in steps of five minutes', async () => {
		const user = userEvent.setup();
		const { onSave } = setup();
		await user.click(screen.getByRole('button', { name: /^Ändra timern går sent/ }));
		expect(
			within(sheet()).getByRole('textbox', { name: 'Klockslag' }).hasAttribute('readonly')
		).toBe(true);
		await user.click(within(sheet()).getByRole('textbox', { name: 'Klockslag' }));
		const minute = screen.getByRole('spinbutton', { name: 'Minut' });
		expect(minute.getAttribute('aria-valuemax')).toBe('55');
		await user.click(screen.getByRole('button', { name: 'Avbryt' }));
		await pickTime(user, 'Klockslag', '18:30');
		await user.click(spara());
		expect(onSave).toHaveBeenCalledWith({ ...DEFAULT_SETTINGS, timerRunningAt: '18:30' });
		await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
	});

	it('shows a saved time between the steps as it is', async () => {
		const user = userEvent.setup();
		setup({ settings: { ...DEFAULT_SETTINGS, timerRunningAt: '19:37' } });
		await user.click(screen.getByRole('button', { name: /^Ändra timern går sent/ }));
		expect(
			(within(sheet()).getByRole('textbox', { name: 'Klockslag' }) as HTMLInputElement).value
		).toBe('19:37');
	});

	it('saves a changed flex limit in minutes', async () => {
		const user = userEvent.setup();
		const { onSave } = setup();
		await user.click(screen.getByRole('button', { name: /^Ändra flexsaldo över/ }));
		const field = within(sheet()).getByLabelText('Gräns i timmar (±)');
		expect((field as HTMLInputElement).value).toBe('20');
		await user.clear(field);
		await user.type(field, '12,5');
		await user.click(spara());
		expect(onSave).toHaveBeenCalledWith({ ...DEFAULT_SETTINGS, flexWarning: 750 });
	});

	it('turns everything off offline', () => {
		setup({ online: false });
		for (const name of ['Ingen timer igång', /^Dag utan tid/, 'Flexsaldo över'])
			expect((screen.getByRole('switch', { name }) as HTMLInputElement).disabled).toBe(true);
		expect(
			(screen.getByRole('switch', { name: /^Notiser på den här/ }) as HTMLInputElement).disabled
		).toBe(true);
		expect(
			(screen.getByRole('button', { name: 'Skicka en provnotis' }) as HTMLButtonElement).disabled
		).toBe(true);
	});

	it('turns notifications on and off on the device, and says when Chrome blocks them', async () => {
		const user = userEvent.setup();
		const { onDisableDevice } = setup();
		await user.click(screen.getByRole('switch', { name: /^Notiser på den här/ }));
		expect(onDisableDevice).toHaveBeenCalledOnce();
		cleanup();

		const denied = setup({ device: null, onEnableDevice: vi.fn().mockResolvedValue('denied') });
		await user.click(screen.getByRole('switch', { name: /^Notiser på den här/ }));
		expect(denied.onEnableDevice).toHaveBeenCalledOnce();
		expect(await screen.findByText('Notiser är blockerade i Chrome')).toBeTruthy();
		cleanup();

		setup({ device: null, onEnableDevice: vi.fn().mockResolvedValue('unsupported') });
		await user.click(screen.getByRole('switch', { name: /^Notiser på den här/ }));
		expect(await screen.findByText('Den här webbläsaren kan inte ta emot notiser')).toBeTruthy();
	});

	it('sends a test notice and tells how many devices it reached', async () => {
		const user = userEvent.setup();
		const { onTest } = setup();
		await user.click(screen.getByRole('button', { name: 'Skicka en provnotis' }));
		expect(onTest).toHaveBeenCalledOnce();
		expect(await screen.findByText('Skickad till 1 enhet')).toBeTruthy();
	});
});

describe('archiving and deleting what was added (#80)', () => {
	const confirmDelete = async (user: ReturnType<typeof userEvent.setup>, noun: string) => {
		await user.click(screen.getByRole('button', { name: `Radera ${noun}` }));
		const dialog = await screen.findByRole('alertdialog', { name: `Radera ${noun}?` });
		await user.click(within(dialog).getByRole('button', { name: 'Radera' }));
	};

	it('archives and restores an employer, and shows why one with assignments is not deleted', async () => {
		const user = userEvent.setup();
		const onSave = vi.fn().mockResolvedValue(undefined);
		const onDelete = vi.fn().mockResolvedValue('Arbetsgivaren har uppdrag. Arkivera i stället.');
		const g = employer();
		const { rerender } = render(
			<PartVy kind="employer" value={g} nextOrder={1} online onSave={onSave} onDelete={onDelete} />
		);
		await user.click(screen.getByRole('button', { name: 'Arkivera arbetsgivaren' }));
		expect(onSave).toHaveBeenCalledWith(g, { ...g, archived: true });
		await confirmDelete(user, 'arbetsgivaren');
		expect(onDelete).toHaveBeenCalledWith('g1');
		expect(await screen.findByText('Arbetsgivaren har uppdrag. Arkivera i stället.')).toBeTruthy();
		expect(screen.getByText('Arbetsgivaren kan inte raderas')).toBeTruthy();

		const archived = { ...g, archived: true };
		rerender(
			<PartVy
				kind="employer"
				value={archived}
				nextOrder={1}
				online
				onSave={onSave}
				onDelete={onDelete}
			/>
		);
		await user.click(screen.getByRole('button', { name: 'Återställ arbetsgivaren' }));
		expect(onSave).toHaveBeenLastCalledWith(archived, g);
	});

	it('offers neither for a new customer', () => {
		render(
			<PartVy
				kind="customer"
				value={null}
				nextOrder={1}
				online
				onSave={vi.fn()}
				onDelete={vi.fn()}
			/>
		);
		expect(screen.queryByRole('button', { name: 'Radera kunden' })).toBeNull();
		expect(screen.queryByRole('button', { name: 'Arkivera kunden' })).toBeNull();
	});

	const assignmentProps = {
		receivers: [],
		employers: [employer()],
		customers: [customer()],
		sickLeaves: [],
		nextOrder: 2,
		today: '2026-11-26',
		online: true,
		onDelete: vi.fn()
	};

	it('archives a code with the assignment, and deletes an unused one at once', async () => {
		const user = userEvent.setup();
		const onSave = vi.fn().mockResolvedValue(undefined);
		const onDeleteCode = vi
			.fn()
			.mockResolvedValueOnce('Tidkoden används. Arkivera i stället.')
			.mockResolvedValue(null);
		render(
			<UppdragVy
				onLastDay={vi.fn()}
				{...assignmentProps}
				assignment={assignment()}
				codes={codes}
				onSave={onSave}
				onDeleteCode={onDeleteCode}
			/>
		);
		await user.click(screen.getByRole('button', { name: /^Utveckling/ }));
		await user.click(within(sheet()).getByRole('button', { name: 'Arkivera tidkoden' }));
		expect(screen.getByRole('button', { name: /^Utveckling/ }).textContent).toContain('Arkiverad');
		await user.click(spara());
		expect(onSave.mock.calls[0]![2]).toEqual([
			{ before: codes[0], after: { ...codes[0], archived: true } }
		]);

		await user.click(screen.getByRole('button', { name: /^Intern tid/ }));
		await confirmDelete(user, 'tidkoden');
		expect(await screen.findByText('Tidkoden används. Arkivera i stället.')).toBeTruthy();
		await confirmDelete(user, 'tidkoden');
		await waitFor(() => expect(screen.queryByRole('button', { name: /^Intern tid/ })).toBeNull());
		expect(onDeleteCode).toHaveBeenLastCalledWith('c2');
	});

	it('shows an archived receiver, so that it can be restored', () => {
		const archived: LegacyReceiver = { ...kund, archived: true };
		render(
			<UppdragVy
				onLastDay={vi.fn()}
				{...assignmentProps}
				assignment={assignment()}
				codes={codes}
				receivers={[archived]}
				onSave={vi.fn()}
				onDeleteCode={vi.fn()}
			/>
		);
		expect(screen.getByRole('link', { name: /Kund A/ }).textContent).toContain('Arkiverad');
	});

	const receiverProps = {
		assignmentId: 'a1',
		codes,
		absenceTypes: DEFAULT_ABSENCE_TYPES,
		online: true
	};

	it('archives a receiver as stored, and deletes one without sent weeks', async () => {
		const user = userEvent.setup();
		const onSave = vi.fn().mockResolvedValue(undefined);
		const onDelete = vi.fn().mockResolvedValue(null);
		render(
			<MottagareVy
				{...receiverProps}
				receiver={kund}
				receivers={[kund]}
				onSave={onSave}
				onDelete={onDelete}
			/>
		);
		await user.clear(screen.getByLabelText('Namn'));
		await user.type(screen.getByLabelText('Namn'), 'Osparat namn');
		await user.click(screen.getByRole('button', { name: 'Arkivera mottagaren' }));
		expect(onSave).toHaveBeenCalledWith(kund, { ...kund, archived: true });
		await confirmDelete(user, 'mottagaren');
		expect(onDelete).toHaveBeenCalledWith('r1');
	});

	it('renames and removes one of the receiver’s own codes, and the mapping to it goes', async () => {
		const user = userEvent.setup();
		const onSave = vi.fn().mockResolvedValue(undefined);
		render(
			<MottagareVy
				{...receiverProps}
				receiver={kund}
				receivers={[kund]}
				onSave={onSave}
				onDelete={vi.fn()}
			/>
		);
		await user.click(screen.getByText('1001 Utveckling'));
		expect(within(sheet()).getByText('Ändra kod')).toBeTruthy();
		await user.clear(within(sheet()).getByLabelText('Kod och namn'));
		await user.type(within(sheet()).getByLabelText('Kod och namn'), '1001 Systemutveckling');
		await user.click(within(sheet()).getByRole('button', { name: 'Klar' }));
		await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
		await user.click(screen.getByText('1002 Möten'));
		await user.click(within(sheet()).getByRole('button', { name: 'Ta bort koden' }));
		await user.click(spara());
		expect(onSave).toHaveBeenCalledWith(kund, {
			...kund,
			codes: [{ id: 'k1', name: '1001 Systemutveckling' }],
			mapping: { c1: 'k1' }
		});
	});

	it('archives an absence type from its sheet, and deletes an unused one', async () => {
		const user = userEvent.setup();
		const onSaveAbsenceType = vi.fn().mockResolvedValue(undefined);
		const onDeleteAbsenceType = vi.fn().mockResolvedValue(null);
		render(
			<FranvaroVy
				absenceTypes={DEFAULT_ABSENCE_TYPES}
				freeDays={[]}
				today="2026-11-26"
				online
				onSaveAbsenceType={onSaveAbsenceType}
				onSaveFreeDay={vi.fn()}
				onDeleteAbsenceType={onDeleteAbsenceType}
			/>
		);
		await user.click(screen.getByRole('button', { name: /^Bänktid/ }));
		await user.click(within(sheet()).getByRole('button', { name: 'Arkivera frånvarotypen' }));
		expect(onSaveAbsenceType).toHaveBeenCalledWith(DEFAULT_ABSENCE_TYPES[3], {
			...DEFAULT_ABSENCE_TYPES[3],
			archived: true
		});
		await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
		await user.click(screen.getByRole('button', { name: /^Komptid/ }));
		await confirmDelete(user, 'frånvarotypen');
		expect(onDeleteAbsenceType).toHaveBeenCalledWith('komptid');
		await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
	});
});

describe('Byte', () => {
	const open = async (user: ReturnType<typeof userEvent.setup>) => {
		await user.click(screen.getByRole('button', { name: 'Byt till rapport per mottagare' }));
		return screen.findByRole('alertdialog', { name: 'Byta till rapport per mottagare?' });
	};

	it('shows nothing for an account that is moved', () => {
		const { container } = render(<Byte online />);
		expect(container.textContent).toBe('');
	});

	it('moves after a confirmation and says who got a report and who was left', async () => {
		const user = userEvent.setup();
		const onMove = vi.fn().mockResolvedValue({
			receivers: [scopedReceiver()],
			left: ['Mellanhand'],
			unreported: ['Uppdrag C']
		});
		const { rerender } = render(<Byte online onMove={onMove} />);
		const dialog = await open(user);
		expect(dialog.textContent).toContain('Först laddas en kopia av all data ner.');
		expect(onMove).not.toHaveBeenCalled();
		await user.click(within(dialog).getByRole('button', { name: 'Ladda ner och byt' }));
		expect(await screen.findByText('Kontot rapporterar nu per mottagare')).toBeTruthy();
		expect(
			screen.getByText(/Exempelkonsult AB har fått sin rapport.*Inte flyttade: Mellanhand\./)
		).toBeTruthy();
		expect(
			screen.getByText(/Uppdrag utan arbetsgivare kommer inte med i någon rapport: Uppdrag C\./)
		).toBeTruthy();
		// The account is moved now: the result stays, the button does not.
		rerender(<Byte online />);
		expect(screen.getByText('Kontot rapporterar nu per mottagare')).toBeTruthy();
		expect(screen.queryByRole('button', { name: 'Byt till rapport per mottagare' })).toBeNull();
	});

	it('says why the move is refused, and when it fails', async () => {
		const user = userEvent.setup();
		const onMove = vi
			.fn()
			.mockRejectedValueOnce(new MoveRefusedError('unlocked'))
			.mockRejectedValueOnce(new Error('unavailable'));
		render(<Byte online onMove={onMove} />);
		await user.click(within(await open(user)).getByRole('button', { name: 'Ladda ner och byt' }));
		expect(await screen.findByText('En veckorapport är upplåst')).toBeTruthy();
		await user.click(within(await open(user)).getByRole('button', { name: 'Ladda ner och byt' }));
		expect(await screen.findByText('Det gick inte att byta')).toBeTruthy();
	});

	it('waits for the network', () => {
		render(<Byte online={false} onMove={vi.fn()} />);
		expect(
			screen
				.getByRole('button', { name: 'Byt till rapport per mottagare' })
				.hasAttribute('disabled')
		).toBe(true);
	});
});
