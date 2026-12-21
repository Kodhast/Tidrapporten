import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';
import { meta, seed, seedAssignment, signIn, stored, uid } from './hjalp.ts';

// The move to a report per receiver against the emulators (ADR 0024, issue 164): an account with
// receivers below its assignment downloads a copy and gets its receivers on the top level, under
// the rules. Made-up names only.

test('an account with receivers per assignment moves to a report per receiver', async ({
	page,
	request
}) => {
	const user = uid('byte');
	// An account from before ADR 0024: an employer, a customer and an assignment with a code and
	// both as receivers below it.
	await seed(request, user, 'employers/g1', {
		name: 'Exempelkonsult AB',
		suggestionMode: 'fillNorm',
		archived: false,
		order: 0,
		terms: [],
		endDate: null,
		openingFlex: 0,
		lastChangeId: null,
		...meta()
	});
	await seed(request, user, 'customers/k1', {
		name: 'Kund A',
		archived: false,
		order: 0,
		...meta()
	});
	await seedAssignment(request, user, ['Utveckling'], 'a1', 'Uppdrag A', [], {
		employerId: 'g1',
		customerId: 'k1'
	});
	for (const [position, [id, kind, partyId, name]] of (
		[
			['r1', 'employer', 'g1', 'Exempelkonsult AB'],
			['r2', 'customer', 'k1', 'Kund A']
		] as const
	).entries()) {
		await seed(request, user, `assignments/a1/receivers/${id}`, {
			name,
			position: position + 1,
			suggestionMode: 'fillNorm',
			codes: [{ id: `R-${id}`, name: 'Utveckling' }],
			mapping: { c1: `R-${id}` },
			archived: false,
			party: { kind, id: partyId },
			lastChangeId: null,
			...meta()
		});
	}
	await signIn(page, user);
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
