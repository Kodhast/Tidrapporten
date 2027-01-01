// @vitest-environment jsdom
// The report settings per receiver (ADR 0024, issue 154): the rows of a receiver's time report at
// the employer and the customer, and the row chosen for each code in an assignment.
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { rowSources } from '../../domain/mottagare.ts';
import {
	absenceTypes,
	assignment,
	code,
	customer,
	employer,
	scopedReceiver
} from '../../domain/testdata.ts';
import { PartVy } from './PartVy';
import { RapportRader } from './RapportRader';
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

const sheet = (name: string | RegExp) => screen.getByRole('dialog', { name });

// Made-up data: the employer's receiver has the rows Arbete, Internt and Frånvaro; c1 and c2 land
// on Arbete, and c3 has no row.
const a1 = assignment({ name: 'Uppdrag A', employerId: 'g1', customerId: 'k1' });
const codes = [
	code('c1', { name: 'Utveckling', order: 0 }),
	code('c2', { name: 'Möten', order: 1 }),
	code('c3', { name: 'Resor', order: 2 })
];
const receiver = scopedReceiver();
const sources = rowSources(receiver.scope, [a1], { a1: codes }, absenceTypes);

describe('RapportRader', () => {
	it('lists the rows with what lands on each, and warns for what has no row', () => {
		render(<RapportRader receiver={receiver} sources={sources} online onSave={vi.fn()} />);
		expect(
			screen.getByRole('heading', { name: 'Rader i Exempelkonsult AB:s tidrapport' })
		).toBeTruthy();
		expect(screen.getByText('← Uppdrag A · Utveckling, Uppdrag A · Möten')).toBeTruthy();
		expect(screen.getByText('← Semester, Komptid')).toBeTruthy();
		expect(screen.getByText('Uppdrag A · Resor har ingen rad')).toBeTruthy();
		expect(
			screen.getByText('Tiden kommer inte med i rapporten förrän den fått en rad.')
		).toBeTruthy();
	});

	it('adds a row with the time that lands on it, saved at once', async () => {
		const user = userEvent.setup();
		const onSave = vi.fn().mockResolvedValue(undefined);
		render(<RapportRader receiver={receiver} sources={sources} online onSave={onSave} />);
		await user.click(screen.getByRole('button', { name: 'Lägg till rad' }));
		const add = within(sheet('Ny rad')).getByRole('button', { name: 'Lägg till' });
		expect(add).toHaveProperty('disabled', true);
		await user.type(within(sheet('Ny rad')).getByLabelText('Kod och namn'), ' 4711 Resor ');
		// A source that already has a row says which; choosing it here moves it.
		expect(
			within(sheet('Ny rad')).getByRole('switch', { name: /Uppdrag A · Möten/ })
		).toHaveProperty('checked', false);
		expect(within(sheet('Ny rad')).getAllByText('Nu på Arbete')).toHaveLength(2);
		await user.click(within(sheet('Ny rad')).getByRole('switch', { name: /Uppdrag A · Resor/ }));
		await user.click(within(sheet('Ny rad')).getByRole('switch', { name: /Uppdrag A · Möten/ }));
		await user.click(add);
		expect(onSave).toHaveBeenCalledOnce();
		const after = onSave.mock.calls[0]![0];
		expect(after.rows).toHaveLength(4);
		expect(after.rows[3]).toEqual({ id: expect.any(String), name: '4711 Resor' });
		expect(after.mapping).toMatchObject({
			c1: 'R-arbete',
			c2: after.rows[3].id,
			c3: after.rows[3].id
		});
		await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
	});

	it('renames a row, takes time off it and removes it', async () => {
		const user = userEvent.setup();
		const onSave = vi.fn().mockResolvedValue(undefined);
		render(<RapportRader receiver={receiver} sources={sources} online onSave={onSave} />);
		await user.click(screen.getByText('Arbete'));
		const done = within(sheet('Ändra rad')).getByRole('button', { name: 'Klar' });
		expect(done).toHaveProperty('disabled', true);
		await user.click(within(sheet('Ändra rad')).getByRole('switch', { name: /Möten/ }));
		await user.clear(within(sheet('Ändra rad')).getByLabelText('Kod och namn'));
		await user.type(within(sheet('Ändra rad')).getByLabelText('Kod och namn'), 'Kund A');
		await user.click(done);
		const renamed = onSave.mock.calls[0]![0];
		expect(renamed.rows[0]).toEqual({ id: 'R-arbete', name: 'Kund A' });
		expect(renamed.mapping.c1).toBe('R-arbete');
		expect('c2' in renamed.mapping).toBe(false);
		await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

		await user.click(screen.getByText('Internt'));
		await user.click(within(sheet('Ändra rad')).getByRole('button', { name: 'Ta bort raden' }));
		const removed = onSave.mock.calls[1]![0];
		expect(removed.rows.map((r: { id: string }) => r.id)).toEqual(['R-arbete', 'R-ledigt']);
		expect('utbildning' in removed.mapping).toBe(false);
	});

	it('chooses how the suggestion is made and whether the period breaks at the end of the month', async () => {
		const user = userEvent.setup();
		const onSave = vi.fn().mockResolvedValue(undefined);
		render(<RapportRader receiver={receiver} sources={sources} online onSave={onSave} />);
		await user.click(screen.getByRole('radio', { name: 'Faktisk tid' }));
		expect(onSave).toHaveBeenLastCalledWith({ ...receiver, suggestionMode: 'actualQuarter' });
		await user.click(screen.getByRole('switch', { name: /Bryt perioden vid månadsskifte/ }));
		expect(onSave).toHaveBeenLastCalledWith({ ...receiver, breakAtMonthEnd: false });
	});

	it('says when a save fails, and saves nothing offline', async () => {
		const user = userEvent.setup();
		const onSave = vi.fn().mockRejectedValue(new Error('nej'));
		const view = render(
			<RapportRader receiver={receiver} sources={sources} online onSave={onSave} />
		);
		await user.click(screen.getByRole('switch', { name: /Bryt perioden vid månadsskifte/ }));
		await screen.findByText('Det gick inte att spara');
		view.rerender(
			<RapportRader receiver={receiver} sources={sources} online={false} onSave={onSave} />
		);
		expect(screen.getByRole('button', { name: 'Lägg till rad' })).toHaveProperty('disabled', true);
		expect(screen.getByRole('switch', { name: /Bryt perioden vid månadsskifte/ })).toHaveProperty(
			'disabled',
			true
		);
	});
});

describe('PartVy with receivers on the top level', () => {
	const employed = employer({
		terms: [{ from: '2026-01-01', scopePercent: 100, workdayMinutes: 480 }]
	});

	it("shows the employer's rows and lets its suggestion be chosen with them", () => {
		render(
			<PartVy
				kind="employer"
				value={employed}
				nextOrder={1}
				online
				report={{ receiver, sources, onSave: vi.fn() }}
				onSave={vi.fn()}
				onDelete={vi.fn()}
			/>
		);
		expect(screen.queryByRole('heading', { name: 'Veckorapporten till arbetsgivaren' })).toBeNull();
		expect(
			screen.getByRole('heading', { name: 'Rader i Exempelkonsult AB:s tidrapport' })
		).toBeTruthy();
		expect(
			screen.getByRole('heading', { name: 'Förslag i Exempelkonsult AB:s rapport' })
		).toBeTruthy();
	});

	it('saves an internal code with the row chosen for it at the employer', async () => {
		const user = userEvent.setup();
		const onSave = vi.fn().mockResolvedValue(undefined);
		const internal = [code('i1', { assignmentId: 'internt-g1', name: 'Internmöte' })];
		render(
			<PartVy
				kind="employer"
				value={employed}
				nextOrder={1}
				online
				internal={{ codes: internal, onSave, onDelete: vi.fn() }}
				report={{ receiver, sources, onSave: vi.fn() }}
				onSave={vi.fn()}
				onDelete={vi.fn()}
			/>
		);
		// The code's row at the employer stands under it.
		expect(screen.getByRole('button', { name: /^Internmöte/ }).textContent).toContain(
			'Exempelkonsult AB: Internt'
		);
		await user.click(screen.getByRole('button', { name: /^Internmöte/ }));
		await user.click(
			within(sheet('Ändra tidkod')).getByRole('button', { name: /Rad hos Exempelkonsult AB/ })
		);
		await user.click(
			within(sheet('Rad hos Exempelkonsult AB')).getByRole('button', { name: 'Arbete' })
		);
		await user.click(within(sheet('Ändra tidkod')).getByRole('button', { name: 'Klar' }));
		expect(onSave).toHaveBeenLastCalledWith(
			{ before: internal[0], after: internal[0] },
			'R-arbete'
		);

		// A new code has no row chosen: it gets one of its own.
		await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
		await user.click(screen.getByRole('button', { name: 'Lägg till intern tidkod' }));
		expect(
			within(sheet('Ny tidkod')).getByRole('button', { name: /Rad hos Exempelkonsult AB/ })
				.textContent
		).toContain('Egen ny rad');
		await user.type(within(sheet('Ny tidkod')).getByLabelText('Namn'), 'Utbildning');
		await user.click(within(sheet('Ny tidkod')).getByRole('button', { name: 'Lägg till' }));
		expect(onSave).toHaveBeenLastCalledWith(
			{ before: null, after: expect.objectContaining({ name: 'Utbildning' }) },
			''
		);
	});

	it('turns the report to a customer on and off, with its rows when it is on', async () => {
		const user = userEvent.setup();
		const onToggle = vi.fn().mockResolvedValue(undefined);
		const k = customer();
		const base = { kind: 'customer', value: k, nextOrder: 1, online: true } as const;
		const view = render(
			<PartVy
				{...base}
				report={{ receiver: null, sources, onSave: vi.fn(), onToggle }}
				onSave={vi.fn()}
				onDelete={vi.fn()}
			/>
		);
		expect(screen.queryByRole('heading', { name: /^Rader i/ })).toBeNull();
		await user.click(screen.getByRole('switch', { name: /Kunden får en egen rapport/ }));
		expect(onToggle).toHaveBeenLastCalledWith(true);

		const own = scopedReceiver({
			id: 'customer-k1',
			name: 'Kund A',
			scope: { kind: 'customer', id: 'k1' },
			rows: [{ id: 'K-1', name: 'Systemutveckling' }],
			mapping: { c1: 'K-1' },
			breakAtMonthEnd: false
		});
		view.rerender(
			<PartVy
				{...base}
				report={{ receiver: own, sources, onSave: vi.fn(), onToggle }}
				onSave={vi.fn()}
				onDelete={vi.fn()}
			/>
		);
		expect(screen.getByRole('heading', { name: 'Rader i Kund A:s tidrapport' })).toBeTruthy();
		expect(screen.getByText('← Uppdrag A · Utveckling')).toBeTruthy();
		// A customer is not asked for rows for absence, only for the codes.
		expect(
			screen.getByText(/^2 har ingen rad: Uppdrag A · Möten, Uppdrag A · Resor$/)
		).toBeTruthy();
		await user.click(screen.getByRole('switch', { name: /Kunden får en egen rapport/ }));
		expect(onToggle).toHaveBeenLastCalledWith(false);

		// Turned off: the receiver is archived and its rows are not shown.
		view.rerender(
			<PartVy
				{...base}
				report={{ receiver: { ...own, archived: true }, sources, onSave: vi.fn(), onToggle }}
				onSave={vi.fn()}
				onDelete={vi.fn()}
			/>
		);
		expect(screen.queryByRole('heading', { name: /^Rader i/ })).toBeNull();
	});

	it('shows no report settings for a customer in an account without receivers', () => {
		render(
			<PartVy
				kind="customer"
				value={customer()}
				nextOrder={1}
				online
				onSave={vi.fn()}
				onDelete={vi.fn()}
			/>
		);
		expect(screen.queryByRole('switch', { name: /Kunden får en egen rapport/ })).toBeNull();
	});
});

describe('UppdragVy with receivers on the top level', () => {
	const own = scopedReceiver({
		id: 'customer-k1',
		name: 'Kund A',
		scope: { kind: 'customer', id: 'k1' },
		rows: [{ id: 'K-1', name: 'Systemutveckling' }],
		mapping: { c1: 'K-1' },
		breakAtMonthEnd: false,
		order: 1
	});
	const base = {
		assignment: a1,
		codes,
		receivers: [],
		employers: [employer()],
		customers: [customer()],
		sickLeaves: [],
		scoped: [own, receiver],
		nextOrder: 2,
		today: '2026-11-26',
		online: true,
		onDelete: vi.fn(),
		onLastDay: vi.fn(),
		onDeleteCode: vi.fn()
	};
	const spara = () => screen.getByRole('button', { name: 'Spara' });

	it('shows where each code lands, and who gets the report instead of the chain of receivers', () => {
		render(<UppdragVy {...base} onSave={vi.fn()} />);
		const utveckling = screen.getByRole('button', { name: /^Utveckling/ });
		expect(utveckling.textContent).toContain('Exempelkonsult AB: Arbete');
		expect(utveckling.textContent).toContain('Kund A: Systemutveckling');
		const resor = screen.getByRole('button', { name: /^Resor/ });
		expect(resor.textContent).toContain('Exempelkonsult AB: ingen rad vald');
		expect(resor.textContent).toContain('Kund A: rapporteras inte');
		expect(within(resor).getByText('Välj rad')).toBeTruthy();
		expect(within(utveckling).queryByText('Välj rad')).toBeNull();

		expect(screen.queryByRole('heading', { name: 'Mottagare i ordning' })).toBeNull();
		expect(screen.getByRole('heading', { name: 'Vem får rapporten' })).toBeTruthy();
		expect(screen.getByText('Arbetsgivaren får alltid all tid')).toBeTruthy();
		expect(screen.getByRole('link', { name: /^Kund A/ }).getAttribute('href')).toBe(
			'#/installningar/kund/k1'
		);
	});

	it('saves the row chosen for a code with the assignment', async () => {
		const user = userEvent.setup();
		const onSave = vi.fn().mockResolvedValue(undefined);
		render(<UppdragVy {...base} onSave={onSave} />);
		await user.click(screen.getByRole('button', { name: /^Resor/ }));
		await user.click(
			within(sheet('Ändra tidkod')).getByRole('button', { name: /Rad hos Exempelkonsult AB/ })
		);
		await user.click(
			within(sheet('Rad hos Exempelkonsult AB')).getByRole('button', { name: 'Arbete' })
		);
		await user.click(within(sheet('Ändra tidkod')).getByRole('button', { name: /Rad hos Kund A/ }));
		await user.click(
			within(sheet('Rad hos Kund A')).getByRole('button', { name: 'Systemutveckling' })
		);
		await user.click(within(sheet('Ändra tidkod')).getByRole('button', { name: 'Klar' }));
		expect(screen.getByRole('button', { name: /^Resor/ }).textContent).toContain(
			'Exempelkonsult AB: Arbete'
		);
		await user.click(spara());
		expect(onSave).toHaveBeenCalledOnce();
		const [, , codeChanges, legacy, rowChanges] = onSave.mock.calls[0]!;
		expect(codeChanges).toEqual([]);
		expect(legacy).toEqual([]);
		expect(rowChanges).toEqual([
			{
				before: receiver,
				after: { ...receiver, mapping: { ...receiver.mapping, c3: 'R-arbete' } }
			},
			{ before: own, after: { ...own, mapping: { c1: 'K-1', c3: 'K-1' } } }
		]);
	});

	it('gives a new code a row of its own at the employer, and none at the customer', async () => {
		const user = userEvent.setup();
		const onSave = vi.fn().mockResolvedValue(undefined);
		render(<UppdragVy {...base} onSave={onSave} />);
		await user.click(screen.getByRole('button', { name: 'Lägg till tidkod' }));
		await user.type(within(sheet('Ny tidkod')).getByLabelText('Namn'), 'Arkitektur');
		await user.click(within(sheet('Ny tidkod')).getByRole('button', { name: 'Lägg till' }));
		const added = screen.getByRole('button', { name: /^Arkitektur/ });
		expect(added.textContent).toContain('Exempelkonsult AB: egen ny rad');
		expect(within(added).queryByText('Välj rad')).toBeNull();
		await user.click(spara());
		const [, , codeChanges, , rowChanges] = onSave.mock.calls[0]!;
		const id = codeChanges[0].after.id;
		expect(rowChanges).toHaveLength(1);
		expect(rowChanges[0].before).toBe(receiver);
		expect(rowChanges[0].after.rows.at(-1)).toEqual({
			id: expect.any(String),
			name: 'Uppdrag A – Arkitektur'
		});
		expect(rowChanges[0].after.mapping[id]).toBe(rowChanges[0].after.rows.at(-1).id);
	});

	it('makes no receivers of the old kind for a new assignment', async () => {
		const user = userEvent.setup();
		const onSave = vi.fn().mockResolvedValue(undefined);
		render(<UppdragVy {...base} assignment={null} codes={[]} onSave={onSave} />);
		await user.type(screen.getByLabelText('Namn'), 'Uppdrag B');
		await user.click(screen.getByRole('button', { name: 'Lägg till tidkod' }));
		await user.type(within(sheet('Ny tidkod')).getByLabelText('Namn'), 'Test');
		await user.click(within(sheet('Ny tidkod')).getByRole('button', { name: 'Lägg till' }));
		expect(screen.queryByRole('switch', { name: /Kunden får också veckorapporten/ })).toBeNull();
		await user.click(spara());
		const [before, after, , legacy, rowChanges] = onSave.mock.calls[0]!;
		expect(before).toBeNull();
		expect(legacy).toEqual([]);
		expect(rowChanges).toHaveLength(1);
		expect(rowChanges[0].after.rows.at(-1).name).toBe(`${after.name} – Test`);
	});
});
