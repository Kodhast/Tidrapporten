import { describe, expect, it, vi } from 'vitest';
import {
	handleBudget,
	parseBudgetMessage,
	type BudgetEffects
} from '../firebase-functions/src/budget.ts';

/** Cloud Billing's notification with made-up figures; the budget is 100 kr (decision 0010). */
const message = (costAmount: number, overrides: Record<string, unknown> = {}) => ({
	budgetDisplayName: 'Påhittad budget',
	alertThresholdExceeded: 0.9,
	costAmount,
	costIntervalStart: '2026-11-01T07:00:00Z',
	budgetAmount: 100,
	budgetAmountType: 'SPECIFIED_AMOUNT',
	currencyCode: 'SEK',
	...overrides
});

const effects = (overrides: Partial<BudgetEffects> = {}) => {
	const fake = {
		warned: vi.fn(async () => false),
		writeStatus: vi.fn(async () => {}),
		error: vi.fn(),
		...overrides
	};
	return fake satisfies BudgetEffects;
};

describe('parseBudgetMessage', () => {
	it('reads the fields the function needs', () => {
		expect(parseBudgetMessage(message(92))).toEqual({
			costAmount: 92,
			budgetAmount: 100,
			currencyCode: 'SEK',
			costIntervalStart: '2026-11-01T07:00:00Z'
		});
	});

	it.each([
		['null', null],
		['a string', 'budget'],
		['no cost', message(92, { costAmount: undefined })],
		['a cost as text', message(92, { costAmount: '92' })],
		['no budget', message(92, { budgetAmount: undefined })],
		['no currency', message(92, { currencyCode: undefined })],
		['no month', message(92, { costIntervalStart: undefined })],
		['a month that is not a date', message(92, { costIntervalStart: 'november' })]
	])('refuses %s', (_, json) => {
		expect(parseBudgetMessage(json)).toBeNull();
	});
});

describe('handleBudget', () => {
	it('does nothing under 90 %', async () => {
		const fx = effects();
		expect(await handleBudget(message(89.99), fx)).toBe('none');
		expect(fx.writeStatus).not.toHaveBeenCalled();
	});

	it('takes the warning back under 90 %, as when the budget is raised', async () => {
		const fx = effects({ warned: vi.fn(async () => true) });
		expect(await handleBudget(message(95, { budgetAmount: 200 }), fx)).toBe('cleared');
		expect(fx.writeStatus).toHaveBeenCalledWith(
			expect.objectContaining({ percent: 47.5, budget: 200 })
		);
	});

	it('logs a stored status it could not read', async () => {
		const fx = effects({ warned: vi.fn().mockRejectedValue(new Error('UNAVAILABLE')) });
		expect(await handleBudget(message(10), fx)).toBe('failed');
		expect(fx.error).toHaveBeenCalledWith('budget: statusen kunde inte skrivas', {
			reason: 'UNAVAILABLE'
		});
	});

	it('writes the status from 90 %', async () => {
		const fx = effects();
		expect(await handleBudget(message(92), fx)).toBe('warned');
		expect(fx.writeStatus).toHaveBeenCalledWith({
			percent: 92,
			cost: 92,
			budget: 100,
			currency: 'SEK',
			month: '2026-11'
		});
	});

	it.each([100, 150])('keeps writing the status at %i %%', async (cost) => {
		const fx = effects();
		expect(await handleBudget(message(cost), fx)).toBe('warned');
		expect(fx.writeStatus).toHaveBeenCalledWith(expect.objectContaining({ percent: cost }));
		expect(fx.error).not.toHaveBeenCalled();
	});

	it('logs a failed write as an error', async () => {
		const fx = effects({ writeStatus: vi.fn().mockRejectedValue('UNAVAILABLE') });
		expect(await handleBudget(message(100), fx)).toBe('failed');
		expect(fx.error).toHaveBeenCalledWith('budget: statusen kunde inte skrivas', {
			reason: 'UNAVAILABLE'
		});
	});

	it('logs an unknown message and does nothing', async () => {
		const fx = effects();
		expect(await handleBudget({ hej: 1 }, fx)).toBe('none');
		expect(fx.error).toHaveBeenCalledWith('budget: okänt meddelande', {});
		expect(fx.writeStatus).not.toHaveBeenCalled();
	});
});
