import { expect, test } from '@playwright/test';
import { pickTime, seedAssignment, signIn, stored, uid } from './hjalp.ts';

// The standard day against the emulators (issue 24): it is set on the assignment and offered on
// an empty workday, which gets its intervals with one press. Its pause cuts the pass and marks the
// day (issue 104). Tuesday 24 November 2026 is an
// ordinary workday in the past; the assignment and codes are made up.

test('a standard day is set on the assignment and added on an empty day', async ({
	page,
	request
}) => {
	const user = uid('standarddag');
	await seedAssignment(request, user, ['Utveckling', 'Möten']);
	await signIn(page, user);

	await page.goto('/#/installningar/uppdrag/a1');
	const addSlot = async (start: string, end: string, code: string) => {
		await page.getByRole('button', { name: 'Lägg till pass' }).click();
		const sheet = page.getByRole('dialog', { name: 'Pass i standarddagen' });
		await pickTime(page, sheet, 'Start', start);
		await pickTime(page, sheet, 'Slut', end);
		await sheet.getByRole('button', { name: code }).click();
		await sheet.getByRole('button', { name: 'Klar' }).click();
		await expect(sheet).toBeHidden();
	};
	await addSlot('08:00', '17:00', 'Utveckling');
	await page.getByRole('button', { name: 'Lägg till paus' }).click();
	const pauseSheet = page.getByRole('dialog', { name: 'Paus i standarddagen' });
	await pickTime(page, pauseSheet, 'Start', '12:00');
	await pickTime(page, pauseSheet, 'Slut', '12:30');
	await pauseSheet.getByRole('button', { name: 'Klar' }).click();
	await expect(pauseSheet).toBeHidden();
	await page.getByRole('button', { name: 'Spara' }).click();
	await expect(page.getByRole('button', { name: 'Spara' })).toBeDisabled();

	await page.goto('/#/dag/2026-11-24');
	await expect(page.getByText('FÖRSLAG · STANDARDDAG')).toBeVisible();
	await expect(page.getByText('Summa 8 h 30 min')).toBeVisible();
	await page.getByRole('button', { name: 'Lägg in' }).click();

	await expect(page.getByRole('button', { name: /08:00–12:00/ })).toBeVisible();
	await expect(page.getByRole('button', { name: /12:30–17:00/ })).toBeVisible();
	await expect(page.getByText('Paus 12:00–12:30')).toBeVisible();
	await expect(page.getByText('FÖRSLAG · STANDARDDAG')).toBeHidden();
	await expect.poll(async () => (await stored(request, user, 'entries')).length).toBe(2);
});
