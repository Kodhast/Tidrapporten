// @vitest-environment jsdom
// The sheet that puts a lunch that has been on the running timer (issues 95 and 115), with made-up data in jsdom.
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { at } from '../../domain/testdata.ts';
import { parsePause } from '../../domain/timer.ts';
import type { Timer } from '../../domain/types.ts';
import { pickTime } from '../tidshjul.test-helper.ts';
import { lastLength, PausArk, type PausArkProps } from './PausArk';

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

beforeEach(() => localStorage.clear());
afterEach(cleanup);

const running: Timer = {
	assignmentId: 'a1',
	subject: { kind: 'code', codeId: 'c1' },
	start: at('2026-11-25', '08:15')
};

const onTimer = (now = at('2026-11-25', '11:52')) => ({
	start: now,
	parse: (start: string, minutes: number) => parsePause(start, minutes, running, now)
});

const props = (overrides: Partial<PausArkProps> = {}): PausArkProps => ({
	kind: 'lunch',
	...onTimer(),
	subtitle: 'Räknas av från Utveckling. Timern fortsätter själv när pausen är slut.',
	onSave: () => {},
	onClose: () => {},
	...overrides
});

const sheet = (name: string) => screen.getByRole('dialog', { name });

describe('PausArk', () => {
	it('starts a lunch now, 30 minutes long, and says what it does', async () => {
		const user = userEvent.setup();
		const onSave = vi.fn();
		const onClose = vi.fn();
		render(<PausArk {...props({ onSave, onClose })} />);
		const lunch = sheet('Lunch');
		expect(
			within(lunch).getByText(
				'Räknas av från Utveckling. Timern fortsätter själv när pausen är slut.'
			)
		).toBeTruthy();
		expect(within(lunch).getByRole('radio', { name: '30 min' }).getAttribute('aria-checked')).toBe(
			'true'
		);
		await user.click(within(lunch).getByRole('button', { name: 'Lunch 11:52–12:22' }));
		expect(onSave).toHaveBeenCalledWith(
			{
				from: at('2026-11-25', '11:52'),
				until: at('2026-11-25', '12:22')
			},
			''
		);
		expect(onClose).toHaveBeenCalled();
	});

	it('starts an errand of 30 minutes, and remembers another length for next time', async () => {
		const user = userEvent.setup();
		const onSave = vi.fn();
		render(<PausArk {...props({ kind: 'errand', onSave })} />);
		const errand = sheet('Ärende');
		expect(within(errand).getByRole('button', { name: 'Ärende 11:52–12:22' })).toBeTruthy();
		await user.click(within(errand).getByRole('radio', { name: '45 min' }));
		await user.click(within(errand).getByRole('button', { name: 'Ärende 11:52–12:37' }));
		expect(lastLength('errand')).toBe(45);
		expect(lastLength('lunch')).toBe(30);
	});

	it('takes a pause afterwards, from the time wheels', async () => {
		const user = userEvent.setup();
		const onSave = vi.fn();
		render(<PausArk {...props({ ...onTimer(at('2026-11-25', '14:30')), onSave })} />);
		await pickTime(user, 'Började', '11:40');
		await user.click(screen.getByRole('button', { name: 'Lunch 11:40–12:10' }));
		expect(onSave).toHaveBeenCalledWith(
			{
				from: at('2026-11-25', '11:40'),
				until: at('2026-11-25', '12:10')
			},
			''
		);
	});

	it('takes a length of one’s own from the end’s wheels, and refuses an end before the start', async () => {
		const user = userEvent.setup();
		const onSave = vi.fn();
		render(<PausArk {...props({ kind: 'errand', onSave })} />);
		await pickTime(user, 'Slutar', '12:40');
		for (const radio of screen.getAllByRole('radio')) {
			expect(radio.getAttribute('aria-checked')).toBe('false');
		}
		await user.click(screen.getByRole('button', { name: 'Ärende 11:52–12:40' }));
		expect(onSave).toHaveBeenCalledWith(
			{
				from: at('2026-11-25', '11:52'),
				until: at('2026-11-25', '12:40')
			},
			''
		);
		// A length of one's own is remembered too, and is a fourth button next time (issue 117).
		expect(lastLength('errand')).toBe(48);
		cleanup();
		render(<PausArk {...props({ kind: 'errand' })} />);
		expect(screen.getByRole('radio', { name: '48 min' }).getAttribute('aria-checked')).toBe('true');
		expect(screen.getAllByRole('radio')).toHaveLength(4);

		cleanup();
		render(<PausArk {...props()} />);
		await pickTime(user, 'Slutar', '11:30');
		expect(screen.getByText('Pausen måste sluta efter att den börjat')).toBeTruthy();
		expect(screen.getByRole('button', { name: 'Lunch' }).hasAttribute('disabled')).toBe(true);
	});

	it('refuses a start before the timer’s first minute', async () => {
		const user = userEvent.setup();
		render(<PausArk {...props()} />);
		await pickTime(user, 'Började', '08:00');
		expect(screen.getByText('Pausen kan börja tidigast 08:16')).toBeTruthy();
		expect(screen.getByRole('button', { name: 'Lunch' }).hasAttribute('disabled')).toBe(true);
	});

	it('asks for a reason in sent time, and saves only with the network', async () => {
		const user = userEvent.setup();
		const onSave = vi.fn();
		render(<PausArk {...props({ locked: true, onSave })} />);
		const save = screen.getByRole('button', { name: 'Lunch 11:52–12:22' });
		expect(screen.getByText('Tiden är skickad')).toBeTruthy();
		expect(save.hasAttribute('disabled')).toBe(true);
		await user.type(screen.getByRole('textbox', { name: 'Skäl' }), 'Glömde lunchen');
		await user.click(save);
		expect(onSave).toHaveBeenCalledWith(
			{ from: at('2026-11-25', '11:52'), until: at('2026-11-25', '12:22') },
			'Glömde lunchen'
		);

		cleanup();
		render(<PausArk {...props({ locked: true, online: false })} />);
		await user.type(screen.getByRole('textbox', { name: 'Skäl' }), 'Glömde lunchen');
		expect(screen.getByRole('button', { name: 'Lunch 11:52–12:22' }).hasAttribute('disabled')).toBe(
			true
		);
		expect(screen.getByText(/sparas bara med nät/)).toBeTruthy();
	});
});
