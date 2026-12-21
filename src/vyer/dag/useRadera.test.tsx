// @vitest-environment jsdom
// The question before a swipe deletes (issue 115), with the writes recorded and made-up data.
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { Firestore } from 'firebase/firestore';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { dayRows } from '../../domain/dag.ts';
import { at, report, work } from '../../domain/testdata.ts';
import type { DayPauses } from '../../domain/pauser.ts';
import type { Entry, LegacyReport, Timer } from '../../domain/types.ts';
import { useRadera, type DeleteTarget } from './useRadera';

const writes = vi.hoisted(() => ({
	saveEntry: vi.fn(),
	saveEntries: vi.fn(),
	savePauses: vi.fn(),
	deleteTimerPause: vi.fn()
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
	for (const write of Object.values(writes)) write.mockReset().mockResolvedValue(undefined);
});
afterEach(cleanup);

const DAY = '2026-11-24';
const first = { ...work(DAY, '08:00', '12:00'), id: 'e1' };
const second = { ...work(DAY, '12:40', '17:00'), id: 'e2' };

function Harness({
	target,
	reports = [],
	online = true,
	timer = null,
	entries = [],
	pauses = { breaks: [], marked: false }
}: {
	target: DeleteTarget;
	reports?: LegacyReport[];
	online?: boolean;
	timer?: Timer | null;
	entries?: Entry[];
	pauses?: DayPauses;
}) {
	const radera = useRadera({
		db: {} as Firestore,
		uid: 'testperson-1',
		reports,
		online,
		describe: () => 'Uppdrag A · Utveckling',
		timer,
		entries,
		day: { date: DAY, entries, pauses },
		write: (save) => void save()
	});
	return (
		<>
			<button type="button" onClick={() => radera.ask(target)}>
				Svep
			</button>
			{radera.dialog}
		</>
	);
}

describe('useRadera', () => {
	it('asks before an interval is deleted, and deletes it', async () => {
		render(<Harness target={{ kind: 'entry', entry: second }} />);
		await userEvent.click(screen.getByRole('button', { name: 'Svep' }));
		const dialog = screen.getByRole('alertdialog', { name: 'Radera intervallet?' });
		expect(dialog.textContent).toContain(
			'12:40–17:00 · Uppdrag A · Utveckling, 4 h 20 min. Det går inte att ångra.'
		);
		await userEvent.click(within(dialog).getByRole('button', { name: 'Radera' }));
		expect(writes.saveEntry).toHaveBeenCalledWith({}, 'testperson-1', second, null, [], '');
	});

	it('deletes a pause by letting the interval before run up to the one after', async () => {
		const lunch = {
			id: 'b1',
			start: at(DAY, '12:00'),
			end: at(DAY, '12:40'),
			kind: 'lunch' as const
		};
		const pauses = { breaks: [lunch], marked: false };
		const rows = dayRows([first, second], DAY, pauses);
		const row = rows.find((r) => r.kind === 'pause')!;
		render(
			<Harness target={{ kind: 'pause', row, rows }} entries={[first, second]} pauses={pauses} />
		);
		await userEvent.click(screen.getByRole('button', { name: 'Svep' }));
		const dialog = screen.getByRole('alertdialog', { name: 'Radera pausen?' });
		expect(dialog.textContent).toContain(
			'Lunch 12:00–12:40 försvinner. Uppdrag A · Utveckling före pausen går fram till 12:40, så 40 min räknas som arbetad tid.'
		);
		await userEvent.click(within(dialog).getByRole('button', { name: 'Radera' }));
		expect(writes.saveEntries).toHaveBeenCalledWith(
			{},
			'testperson-1',
			[
				[
					first,
					{ ...first, time: { kind: 'interval', start: at(DAY, '08:00'), end: at(DAY, '12:40') } }
				]
			],
			[],
			'',
			{ before: lunch, after: null, marked: null }
		);
	});

	it('deletes a pause between no intervals alone, and takes the old mark away', async () => {
		const late = {
			id: 'b2',
			start: at(DAY, '17:00'),
			end: at(DAY, '17:30'),
			kind: 'other' as const
		};
		const pauses = { breaks: [late], marked: true };
		const rows = dayRows([first, second], DAY, pauses);
		const row = rows.find((r) => r.kind === 'pause')!;
		render(
			<Harness target={{ kind: 'pause', row, rows }} entries={[first, second]} pauses={pauses} />
		);
		await userEvent.click(screen.getByRole('button', { name: 'Svep' }));
		const dialog = screen.getByRole('alertdialog', { name: 'Radera pausen?' });
		expect(dialog.textContent).toContain('Paus 17:00–17:30 försvinner. Ingen tid ändras.');
		await userEvent.click(within(dialog).getByRole('button', { name: 'Radera' }));
		expect(writes.savePauses).toHaveBeenCalledWith({}, 'testperson-1', {
			before: late,
			after: null,
			marked: { date: DAY, gaps: [] }
		});
	});

	it('needs a reason in a sent week, and the network', async () => {
		const sent = [report('2026-W48', 'sent', [0, 0, 0, 0, 0, 0, 0])];
		const target = { kind: 'entry' as const, entry: second };
		const { rerender } = render(<Harness target={target} reports={sent} />);
		await userEvent.click(screen.getByRole('button', { name: 'Svep' }));
		const dialog = screen.getByRole('alertdialog', { name: 'Radera intervallet?' });
		const confirm = within(dialog).getByRole('button', { name: 'Radera' });
		expect(confirm.hasAttribute('disabled')).toBe(true);
		await userEvent.type(within(dialog).getByRole('textbox', { name: 'Skäl' }), 'Fel dag');
		expect(confirm.hasAttribute('disabled')).toBe(false);
		rerender(<Harness target={target} reports={sent} online={false} />);
		expect(
			within(screen.getByRole('alertdialog'))
				.getByRole('button', { name: 'Radera' })
				.hasAttribute('disabled')
		).toBe(true);
		rerender(<Harness target={target} reports={sent} />);
		await userEvent.click(
			within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Radera' })
		);
		expect(writes.saveEntry.mock.calls[0]![5]).toBe('Fel dag');
	});

	it('deletes the pause the timer is in', async () => {
		const lunch = at('2026-12-02', '11:52');
		const timer: Timer = {
			assignmentId: 'a1',
			subject: { kind: 'code', codeId: 'c1' },
			start: lunch,
			pausedSince: lunch,
			pauseKind: 'lunch'
		};
		const before = work('2026-12-02', '08:15', '11:52');
		render(<Harness target={{ kind: 'timerPause' }} timer={timer} entries={[before]} />);
		await userEvent.click(screen.getByRole('button', { name: 'Svep' }));
		const dialog = screen.getByRole('alertdialog', { name: 'Radera pausen?' });
		expect(dialog.textContent).toContain(
			'Timern går vidare från 08:15 som om pausen aldrig startats.'
		);
		await userEvent.click(within(dialog).getByRole('button', { name: 'Radera' }));
		expect(writes.deleteTimerPause).toHaveBeenCalledWith(
			{},
			'testperson-1',
			timer,
			before,
			[],
			'',
			null
		);
	});

	it('does not delete the pause after a code change in it, which would move the work to the new code', async () => {
		const lunch = at('2026-12-02', '11:52');
		const timer: Timer = {
			assignmentId: 'a1',
			subject: { kind: 'code', codeId: 'c2' },
			start: lunch,
			pausedSince: lunch,
			pauseKind: 'lunch'
		};
		render(
			<Harness
				target={{ kind: 'timerPause' }}
				timer={timer}
				entries={[work('2026-12-02', '08:15', '11:52')]}
			/>
		);
		await userEvent.click(screen.getByRole('button', { name: 'Svep' }));
		expect(screen.queryByRole('alertdialog')).toBeNull();
	});
});
