// @vitest-environment jsdom
// The sheet that changes the pause the timer is in (issue 115), with made-up data in jsdom.
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { at, work } from '../../domain/testdata.ts';
import type { Timer } from '../../domain/types.ts';
import { pickTime } from '../tidshjul.test-helper.ts';
import { AndraPaus, type AndraPausProps } from './AndraPaus';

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

afterEach(cleanup);

const lunch = at('2026-12-02', '11:52');
const open: Timer = {
	assignmentId: 'a1',
	subject: { kind: 'code', codeId: 'c1' },
	start: lunch,
	pausedSince: lunch,
	pauseKind: 'lunch'
};
const before = {
	...work('2026-12-02', '08:15', '11:52'),
	id: `timer-${at('2026-12-02', '08:15')}`
};

const props = (overrides: Partial<AndraPausProps> = {}): AndraPausProps => ({
	timer: open,
	before,
	from: lunch,
	now: at('2026-12-02', '12:10'),
	code: 'Utveckling',
	online: true,
	onSave: () => {},
	onDelete: () => {},
	onClose: () => {},
	...overrides
});

const sheet = () => screen.getByRole('dialog', { name: 'Ändra pausen' });

describe('AndraPaus', () => {
	it('keeps an open pause open, with a new beginning', async () => {
		const user = userEvent.setup();
		const onSave = vi.fn();
		const onClose = vi.fn();
		render(<AndraPaus {...props({ onSave, onClose })} />);
		expect(
			within(sheet()).getByRole('radio', { name: 'När jag trycker' }).getAttribute('aria-checked')
		).toBe('true');
		expect(screen.queryByLabelText('Slutar')).toBeNull();
		await pickTime(user, 'Började', '11:45');
		await user.click(within(sheet()).getByRole('button', { name: 'Spara' }));
		expect(onSave).toHaveBeenCalledWith(at('2026-12-02', '11:45'), null);
		expect(onClose).toHaveBeenCalled();
	});

	it('gives an open pause an end, from a length or a clock time of its own', async () => {
		const user = userEvent.setup();
		const onSave = vi.fn();
		render(<AndraPaus {...props({ onSave })} />);
		await user.click(within(sheet()).getByRole('radio', { name: '45 min' }));
		await user.click(within(sheet()).getByRole('button', { name: 'Spara' }));
		expect(onSave).toHaveBeenLastCalledWith(lunch, at('2026-12-02', '12:37'));

		await pickTime(user, 'Slutar', '12:20');
		await user.click(within(sheet()).getByRole('button', { name: 'Spara' }));
		expect(onSave).toHaveBeenLastCalledWith(lunch, at('2026-12-02', '12:20'));
	});

	it('opens a pause with an end on its length, and makes it open again', async () => {
		const user = userEvent.setup();
		const onSave = vi.fn();
		const ending: Timer = { ...open, start: at('2026-12-02', '12:22'), pausedSince: null };
		render(<AndraPaus {...props({ timer: ending, onSave })} />);
		expect(
			within(sheet()).getByRole('radio', { name: '30 min' }).getAttribute('aria-checked')
		).toBe('true');
		await user.click(within(sheet()).getByRole('radio', { name: 'När jag trycker' }));
		await user.click(within(sheet()).getByRole('button', { name: 'Spara' }));
		expect(onSave).toHaveBeenCalledWith(lunch, null);
	});

	it('refuses a beginning that leaves no minute of the interval before, or later than now', async () => {
		const user = userEvent.setup();
		render(<AndraPaus {...props()} />);
		await pickTime(user, 'Började', '08:15');
		expect(screen.getByText('Pausen kan börja tidigast 08:16')).toBeTruthy();
		expect(within(sheet()).getByRole('button', { name: 'Spara' }).hasAttribute('disabled')).toBe(
			true
		);
		await pickTime(user, 'Började', '12:30');
		expect(screen.getByText('Pausen kan inte börja senare än nu')).toBeTruthy();
	});

	it('asks to delete the pause, and offers it only when it can be deleted', async () => {
		const user = userEvent.setup();
		const onDelete = vi.fn();
		render(<AndraPaus {...props({ onDelete })} />);
		await user.click(within(sheet()).getByRole('button', { name: 'Radera pausen' }));
		expect(onDelete).toHaveBeenCalled();
		cleanup();
		render(<AndraPaus {...props({ onDelete: undefined })} />);
		expect(screen.queryByRole('button', { name: 'Radera pausen' })).toBeNull();
	});

	it('needs the network', () => {
		render(<AndraPaus {...props({ online: false })} />);
		expect(screen.getByText('Ingen uppkoppling')).toBeTruthy();
		expect(within(sheet()).getByRole('button', { name: 'Spara' }).hasAttribute('disabled')).toBe(
			true
		);
		expect(
			within(sheet()).getByRole('button', { name: 'Radera pausen' }).hasAttribute('disabled')
		).toBe(true);
	});
});
