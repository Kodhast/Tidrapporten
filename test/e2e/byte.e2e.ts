import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';
import { signIn, stored, uid } from './hjalp.ts';

// The move to a report per receiver against the emulators (ADR 0024, issue 164): an account with
// receivers below its assignment downloads a copy and gets its receivers on the top level, under
// the rules. Made-up names only.

test('an account with receivers per assignment moves to a report per receiver', async ({
	page,
	request
}) => {
	const user = uid('byte');
	await signIn(page, user);
	await page.getByRole('link', { name: 'Kom igång' }).click();
	await page.getByLabel('Arbetsgivare').fill('Exempelkonsult AB');
	await page.getByRole('button', { name: 'Nästa' }).click();
	await page.getByLabel('Kundens namn').fill('Kund A');
	await page.getByRole('button', { name: 'Nästa' }).click();
	await page.getByLabel('Uppdragets namn').fill('Uppdrag A');
	await page.getByRole('button', { name: 'Nästa' }).click();
	await page.getByRole('button', { name: 'Lägg till tidkod' }).click();
	await page.getByRole('dialog').getByLabel('Namn').fill('Utveckling');
	await page.getByRole('dialog').getByRole('button', { name: 'Lägg till', exact: true }).click();
	await page.getByRole('button', { name: 'Spara och börja' }).click();
	await expect(page.getByRole('button', { name: /^Byt tidkod/ })).toHaveText(/Utveckling/);
	expect(await stored(request, user, 'receivers')).toHaveLength(0);

	await page.goto('/#/installningar');
	await page.getByRole('button', { name: 'Byt till rapport per mottagare' }).click();
	const dialog = page.getByRole('alertdialog', { name: 'Byta till rapport per mottagare?' });
	const [download] = await Promise.all([
		page.waitForEvent('download'),
		dialog.getByRole('button', { name: 'Ladda ner och byt' }).click()
	]);
	await expect(page.getByText('Kontot rapporterar nu per mottagare')).toBeVisible();
	await expect(page.getByRole('button', { name: 'Byt till rapport per mottagare' })).toBeHidden();

	// The copy is from before the move.
	const copy = JSON.parse(await readFile((await download.path())!, 'utf8')) as {
		documents: Record<string, unknown>;
	};
	expect(Object.keys(copy.documents).some((path) => path.startsWith('receivers/'))).toBe(false);

	const receivers = await stored(request, user, 'receivers');
	expect(receivers.map((r) => r.fields.name!.stringValue).sort()).toEqual([
		'Exempelkonsult AB',
		'Kund A'
	]);
	// The first period is fixed to a Monday, so that the week of the move stays asked for.
	for (const r of receivers) expect(r.fields.firstFrom!.stringValue).toMatch(/^\d{4}-\d{2}-\d{2}$/);
	const log = (await stored(request, user, 'changeLog')).filter(
		(l) => l.fields.path!.stringValue === 'receivers'
	);
	expect(log).toHaveLength(1);
	expect(log[0]!.fields.reason!.stringValue).toBe('Bytt till rapport per mottagare');

	// The week is the new one, with a report per receiver.
	await page.goto('/#/vecka');
	await expect(page.getByRole('heading', { name: 'Rapporter' })).toBeVisible();
	// The employer's report settings are on its page.
	await page.goto('/#/installningar');
	await page.getByRole('link', { name: /^Arbetsgivaren/ }).click();
	// The row the employer's old receiver had, with the code that landed on it.
	await expect(page.getByRole('row', { name: 'Utveckling' })).toContainText(
		'Uppdrag A · Utveckling'
	);
});
