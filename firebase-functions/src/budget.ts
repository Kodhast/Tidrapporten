// The budget function (issue 28, decisions 0010 and 0028). Cloud Billing publishes the status of the
// budget "Tidrapporten 100 kr" on the Pub/Sub topic `budget` in the drift project every half hour
// or so. From 90 % the status is written for the app's warning, and once more when it is under 90 %
// again (the budget was raised), so that the warning goes. Nothing is ever stopped.
// The Google clients are injected (index.ts), so that this file runs in Vitest without them.
import {
	budgetPercent,
	monthOf,
	WARNING_PERCENT,
	type BudgetStatus
} from '../../src/domain/budget.ts';

/** The fields of Cloud Billing's budget notification that the function reads. */
export interface BudgetMessage {
	costAmount: number;
	budgetAmount: number;
	currencyCode: string;
	/** RFC 3339, the start of the budget month (midnight Pacific time). */
	costIntervalStart: string;
}

export interface BudgetEffects {
	/** Whether the stored status is one the app warns of. */
	warned(): Promise<boolean>;
	writeStatus(status: BudgetStatus): Promise<void>;
	error(message: string, fields: Record<string, unknown>): void;
}

/** The notification, or null when it lacks a field the function needs. */
export function parseBudgetMessage(json: unknown): BudgetMessage | null {
	if (typeof json !== 'object' || json === null) return null;
	const m = json as Record<string, unknown>;
	const { costAmount, budgetAmount, currencyCode, costIntervalStart } = m;
	if (
		typeof costAmount !== 'number' ||
		typeof budgetAmount !== 'number' ||
		typeof currencyCode !== 'string' ||
		typeof costIntervalStart !== 'string' ||
		Number.isNaN(Date.parse(costIntervalStart))
	) {
		return null;
	}
	return { costAmount, budgetAmount, currencyCode, costIntervalStart };
}

export type BudgetAction = 'none' | 'warned' | 'cleared' | 'failed';

/** Handles one notification; never throws, every failure is logged. */
export async function handleBudget(json: unknown, effects: BudgetEffects): Promise<BudgetAction> {
	const message = parseBudgetMessage(json);
	if (!message) {
		effects.error('budget: okänt meddelande', {});
		return 'none';
	}
	const percent = budgetPercent(message.costAmount, message.budgetAmount);
	const over = percent >= WARNING_PERCENT;
	try {
		if (!over && !(await effects.warned())) return 'none';
		await effects.writeStatus({
			percent,
			cost: message.costAmount,
			budget: message.budgetAmount,
			currency: message.currencyCode,
			month: monthOf(Date.parse(message.costIntervalStart))
		});
		return over ? 'warned' : 'cleared';
	} catch (e) {
		effects.error('budget: statusen kunde inte skrivas', {
			reason: e instanceof Error ? e.message : String(e)
		});
		return 'failed';
	}
}
