import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { atLocalTime } from '../../src/domain/tid.ts';
import { pickTime, seed, seedAssignment, signIn, stored, swipeLeft, uid } from './hjalp.ts';

// The day view against the emulators (issue 29): an interval is corrected, a gap becomes a pause,
// an overlap warns, and a correction in a sent week needs a reason and is logged. A fixed day in
// week 48 of 2026, with made-up assignments and codes.

const DAY = '2026-11-24';

const seedEntry = (
	request: APIRequestContext,
	user: string,
	id: string,
	start: string,
	end: string
) =>
	seed(request, user, `entries/${id}`, {
		assignmentId: 'a1',
		subject: { kind: 'code', codeId: 'c1' },
		time: {
			kind: 'interval',
			start: new Date(atLocalTime(DAY, start)),
			end: new Date(atLocalTime(DAY, end))
		},
		note: '',
		schemaVersion: 1,
		createdAt: new Date(),
		updatedAt: new Date()
	});

const openDay = async (page: Page) => {
	await page.goto(`/#/dag/${DAY}`);
	await expect(page.getByRole('button', { name: /Tisdag 24 november/ })).toBeVisible();
};

const endOnServer = async (request: APIRequestContext, user: string, id: string) => {
	const entry = (await stored(request, user, 'entries')).find((e) => e.id === id);
	const time = (entry?.fields.time as { mapValue: { fields: Record<string, unknown> } })?.mapValue
		.fields;
	return time ? Date.parse((time.end as { timestampValue: string }).timestampValue) : null;
};

test('an interval is corrected and a gap marked as a pause', async ({ page, request }) => {
	const user = uid('dag');
	await seedAssignment(request, user, ['Utveckling', 'Möten']);
	await seedEntry(request, user, 'e1', '08:00', '11:45');
	await seedEntry(request, user, 'e2', '12:30', '16:00');
	await signIn(page, user);
	await openDay(page);

	await expect(page.getByText('Lucka 11:45–12:30')).toBeVisible();
	await page.getByRole('button', { name: /08:00–11:45/ }).click();
	const sheet = page.getByRole('dialog', { name: 'Ändra intervall' });
	await pickTime(page, sheet, 'Slut', '12:00');
	await sheet.getByRole('button', { name: 'Spara' }).click();
	await expect(sheet).toBeHidden();
	await expect(page.getByRole('button', { name: /08:00–12:00/ })).toBeVisible();
	await expect.poll(() => endOnServer(request, user, 'e1')).toBe(atLocalTime(DAY, '12:00'));

	await page.getByRole('button', { name: 'Paus', exact: true }).click();
	await expect(page.getByText('Paus 12:00–12:30')).toBeVisible();
	await expect(page.getByText(/^Lucka/)).toBeHidden();
	// A pause of its own with the kind other (ADR 0022), and no mark for the day.
	await expect
		.poll(async () => (await stored(request, user, 'breaks')).map((p) => p.fields.kind))
		.toEqual([{ stringValue: 'other' }]);
	expect(await stored(request, user, 'pauses')).toEqual([]);
});

test('a pause is moved and deleted from its own sheet (issue 115)', async ({ page, request }) => {
	const user = uid('paus-efterhand');
	await seedAssignment(request, user, ['Utveckling']);
	await seedEntry(request, user, 'e1', '08:00', '12:00');
	await seedEntry(request, user, 'e2', '12:40', '17:00');
	await seed(request, user, `pauses/${DAY}`, {
		schemaVersion: 1,
		createdAt: new Date(),
		updatedAt: new Date()
	});
	await signIn(page, user);
	await openDay(page);

	await page.getByRole('button', { name: /Paus 12:00–12:40/ }).click();
	const sheet = page.getByRole('dialog', { name: 'Paus' });
	await pickTime(page, sheet, 'Slutade', '12:30');
	await sheet.getByRole('button', { name: 'Spara' }).click();
	await expect(sheet).toBeHidden();
	await expect(page.getByRole('button', { name: /Paus 12:00–12:30/ })).toBeVisible();
	await expect(page.getByRole('button', { name: /12:30–17:00/ })).toBeVisible();
	// The old mark has become a pause of its own (ADR 0022).
	await expect.poll(async () => (await stored(request, user, 'breaks')).length).toBe(1);
	await expect.poll(async () => (await stored(request, user, 'pauses')).length).toBe(0);

	await page.getByRole('button', { name: /Paus 12:00–12:30/ }).click();
	await page
		.getByRole('dialog', { name: 'Paus' })
		.getByRole('button', { name: 'Radera pausen' })
		.click();
	await expect(page.getByText(/^Paus/)).toBeHidden();
	await expect(page.getByRole('button', { name: /08:00–12:30/ })).toBeVisible();
	await expect.poll(() => endOnServer(request, user, 'e1')).toBe(atLocalTime(DAY, '12:30'));
	await expect.poll(async () => (await stored(request, user, 'breaks')).length).toBe(0);
});

test('a swipe to the left on the phone, or Radera in the sheet, deletes an interval (issue 115)', async ({
	page,
	request
}) => {
	// The swipe takes a finger, never the mouse; on the computer Radera is in the sheet.
	const touch = test.info().project.use.hasTouch === true;
	const user = uid('svep');
	await seedAssignment(request, user, ['Utveckling']);
	await seedEntry(request, user, 'e1', '08:00', '12:00');
	await seedEntry(request, user, 'e2', '13:00', '17:00');
	await signIn(page, user);
	await openDay(page);

	const row = page.getByRole('button', { name: /13:00–17:00/ });
	if (touch) {
		await swipeLeft(page, row);
		const dialog = page.getByRole('alertdialog', { name: 'Radera intervallet?' });
		await dialog.getByRole('button', { name: 'Radera' }).click();
	} else {
		await row.click();
		await page
			.getByRole('dialog', { name: 'Ändra intervall' })
			.getByRole('button', { name: 'Radera' })
			.click();
	}
	await expect(page.getByRole('button', { name: /13:00–17:00/ })).toBeHidden();
	await expect
		.poll(async () => (await stored(request, user, 'entries')).map((e) => e.id))
		.toEqual(['e1']);
});

test('vacation on three workdays in one go (issue 118)', async ({ page, request }) => {
	const user = uid('franvaro-dagar');
	await seedAssignment(request, user, ['Utveckling']);
	await signIn(page, user);
	// Monday 30 November: 30 November, 1 and 2 December.
	await page.goto('/#/dag/2026-11-30');
	await expect(page.getByRole('button', { name: /Måndag 30 november/ })).toBeVisible();

	await page.getByRole('button', { name: 'Lägg till intervall' }).click();
	const sheet = page.getByRole('dialog', { name: 'Nytt intervall' });
	await sheet.getByRole('button', { name: 'Semester' }).click();
	await sheet.getByText('Hela dagen').click();
	const more = sheet.getByRole('button', { name: 'Öka arbetsdagar' });
	await more.click();
	await more.click();
	await expect(sheet.getByText('Till och med onsdag 2 december')).toBeVisible();
	const summary = sheet.getByText(/3 arbetsdagar läggs in: 30 november, 1 och 2 december\./);
	await expect(summary).toBeVisible();
	// On a small phone the sheet is taller than the screen: it scrolls, and the row keeps its
	// height instead of drawing its text over the summary (web-ui 3.14.1).
	await page.setViewportSize({ width: 320, height: 640 });
	const row = sheet.locator('.kh-row', { hasText: 'Antal arbetsdagar' });
	const rowBox = (await row.boundingBox())!;
	const textBox = (await row.locator('.kh-row__text').boundingBox())!;
	expect(textBox.y + textBox.height).toBeLessThanOrEqual(rowBox.y + rowBox.height);
	expect(rowBox.y + rowBox.height).toBeLessThanOrEqual((await summary.boundingBox())!.y);
	await sheet.getByRole('button', { name: 'Lägg in 3 dagar' }).click();
	await expect(sheet).toBeHidden();

	for (const day of ['2026-11-30', '2026-12-01', '2026-12-02']) {
		await page.goto(`/#/dag/${day}`);
		await expect(page.getByText(/Semester/)).toBeVisible();
	}
	await expect.poll(async () => (await stored(request, user, 'entries')).length).toBe(3);
});

test('two overlapping intervals warn but are saved', async ({ page, request }) => {
	const user = uid('overlapp');
	await seedAssignment(request, user, ['Utveckling']);
	await seedEntry(request, user, 'e1', '09:00', '10:00');
	await signIn(page, user);
	await openDay(page);

	await page.getByRole('button', { name: 'Lägg till intervall' }).click();
	const sheet = page.getByRole('dialog', { name: 'Nytt intervall' });
	await pickTime(page, sheet, 'Start', '09:30');
	await pickTime(page, sheet, 'Slut', '10:15');
	await expect(sheet.getByText('Överlappar 09:00–10:00')).toBeVisible();
	await sheet.getByRole('button', { name: 'Spara' }).click();

	await expect(page.getByText('Två intervall överlappar')).toBeVisible();
	await expect(page.getByText('Överlapp', { exact: true })).toHaveCount(2);
	await expect.poll(async () => (await stored(request, user, 'entries')).length).toBe(2);
});

test('an interval inside another splits it with one press (issue 117)', async ({
	page,
	request
}) => {
	const user = uid('dela');
	await seedAssignment(request, user, ['Utveckling', 'Möten']);
	await seedEntry(request, user, 'e1', '12:30', '18:00');
	await signIn(page, user);
	await openDay(page);

	await page.getByRole('button', { name: 'Lägg till intervall' }).click();
	const sheet = page.getByRole('dialog', { name: 'Nytt intervall' });
	await pickTime(page, sheet, 'Start', '15:00');
	await pickTime(page, sheet, 'Slut', '16:00');
	await sheet.getByRole('button', { name: 'Möten' }).click();
	await sheet.getByRole('button', { name: 'Dela det' }).click();
	await expect(
		sheet.getByText('Det blir 12:30–15:00 och 16:00–18:00 när du sparar.')
	).toBeVisible();
	await sheet.getByRole('button', { name: 'Spara' }).click();
	await expect(sheet).toBeHidden();

	await expect(page.getByRole('button', { name: /12:30–15:00/ })).toBeVisible();
	await expect(page.getByRole('button', { name: /15:00–16:00/ })).toBeVisible();
	await expect(page.getByRole('button', { name: /16:00–18:00/ })).toBeVisible();
	await expect(page.getByText('Två intervall överlappar')).toBeHidden();
	await expect.poll(async () => (await stored(request, user, 'entries')).length).toBe(3);
	await expect.poll(() => endOnServer(request, user, 'e1')).toBe(atLocalTime(DAY, '15:00'));
});

test('a correction in a sent week needs a reason and is logged', async ({ page, request }) => {
	const user = uid('skickad');
	await seedAssignment(request, user, ['Utveckling']);
	await seedEntry(request, user, 'e1', '08:00', '16:00');
	await seed(request, user, 'reports/a1_r1_2026-W48', {
		assignmentId: 'a1',
		receiverId: 'r1',
		week: '2026-W48',
		status: 'sent',
		mode: 'fillNorm',
		lines: [],
		snapshot: null,
		lastChangeId: null
	});
	await signIn(page, user);
	await expect(page.getByText('Ingen anslutning')).toBeHidden({ timeout: 10_000 });
	await openDay(page);

	await page.getByRole('button', { name: /08:00–16:00/ }).click();
	const sheet = page.getByRole('dialog', { name: 'Ändra intervall' });
	await expect(sheet.getByText('Tiden är skickad')).toBeVisible();
	await pickTime(page, sheet, 'Slut', '16:30');
	const save = sheet.getByRole('button', { name: 'Spara' });
	await expect(save).toBeDisabled();
	await sheet.getByLabel('Skäl').fill('Glömde stoppa timern');
	await save.click();

	await expect.poll(() => endOnServer(request, user, 'e1')).toBe(atLocalTime(DAY, '16:30'));
	await expect
		.poll(async () =>
			(await stored(request, user, 'changeLog')).map(
				(c) => (c.fields.reason as { stringValue: string }).stringValue
			)
		)
		.toEqual(['Glömde stoppa timern']);
});

test('an interval from the evening before shows on its second day and keeps its day', async ({
	page,
	request
}) => {
	const user = uid('natt');
	await seedAssignment(request, user, ['Utveckling']);
	await seed(request, user, 'entries/e1', {
		assignmentId: 'a1',
		subject: { kind: 'code', codeId: 'c1' },
		time: {
			kind: 'interval',
			start: new Date(atLocalTime('2026-11-23', '22:00')),
			end: new Date(atLocalTime(DAY, '01:30'))
		},
		note: '',
		schemaVersion: 1,
		createdAt: new Date(),
		updatedAt: new Date()
	});
	await signIn(page, user);
	await openDay(page);

	await page.getByRole('button', { name: /22:00–01:30/ }).click();
	const sheet = page.getByRole('dialog', { name: 'Ändra intervall' });
	await pickTime(page, sheet, 'Slut', '02:00');
	await sheet.getByRole('button', { name: 'Spara' }).click();
	await expect(page.getByRole('button', { name: /22:00–02:00/ })).toBeVisible();
	await expect.poll(() => endOnServer(request, user, 'e1')).toBe(atLocalTime(DAY, '02:00'));
});

test('a lunch is put into a saved interval afterwards, which is split around it (issue 168)', async ({
	page,
	request
}) => {
	const user = uid('lunch-efterhand');
	await seedAssignment(request, user, ['Utveckling']);
	await seedEntry(request, user, 'e1', '07:20', '14:20');
	await signIn(page, user);
	await openDay(page);

	await page.getByRole('button', { name: /07:20–14:20/ }).click();
	await page
		.getByRole('dialog', { name: 'Ändra intervall' })
		.getByRole('button', { name: 'Lunch' })
		.click();
	const lunch = page.getByRole('dialog', { name: 'Lunch' });
	await lunch.getByRole('button', { name: 'Lunch 11:30–12:00' }).click();
	await expect(lunch).toBeHidden();

	await expect(page.getByRole('button', { name: /07:20–11:30/ })).toBeVisible();
	await expect(page.getByRole('button', { name: /Lunch 11:30–12:00/ })).toBeVisible();
	await expect(page.getByRole('button', { name: /12:00–14:20/ })).toBeVisible();
	await expect.poll(() => endOnServer(request, user, 'e1')).toBe(atLocalTime(DAY, '11:30'));
	await expect.poll(async () => (await stored(request, user, 'entries')).length).toBe(2);
	await expect
		.poll(async () => (await stored(request, user, 'breaks')).map((p) => p.fields.kind))
		.toEqual([{ stringValue: 'lunch' }]);
});

test('Lägg till paus splits an interval, and works beside absence without times (issue 210)', async ({
	page,
	request
}) => {
	const user = uid('lagg-till-paus');
	await seedAssignment(request, user, ['Utveckling']);
	await seedEntry(request, user, 'e1', '08:00', '16:30');
	await seed(request, user, 'entries/f1', {
		assignmentId: 'a1',
		subject: { kind: 'absence', absenceTypeId: 'semester' },
		time: { kind: 'duration', date: '2026-11-25', minutes: 360 },
		note: '',
		schemaVersion: 1,
		createdAt: new Date(),
		updatedAt: new Date()
	});
	await signIn(page, user);
	await openDay(page);

	const sheet = page.getByRole('dialog', { name: 'Ny paus' });
	await page.getByRole('button', { name: 'Lägg till paus' }).click();
	await expect(
		sheet.getByText('Dras av från 08:00–16:30, som delas i 08:00–11:30 och 12:00–16:30.')
	).toBeVisible();
	await sheet.getByRole('button', { name: 'Spara' }).click();
	await expect(sheet).toBeHidden();
	await expect(page.getByRole('button', { name: /08:00–11:30/ })).toBeVisible();
	await expect(page.getByRole('button', { name: /Lunch 11:30–12:00/ })).toBeVisible();
	await expect(page.getByRole('button', { name: /12:00–16:30/ })).toBeVisible();
	await expect(page.locator('.summa')).toContainText('8 h');
	await expect.poll(async () => (await stored(request, user, 'entries')).length).toBe(3);

	await page.getByRole('button', { name: 'Nästa dag' }).click();
	await expect(page.getByRole('button', { name: /Resten av dagen/ })).toBeVisible();
	await page.getByRole('button', { name: 'Lägg till paus' }).click();
	await sheet.getByRole('button', { name: 'Spara' }).click();
	await expect(page.getByRole('button', { name: /Lunch 11:30–12:00/ })).toBeVisible();
	await expect.poll(async () => (await stored(request, user, 'breaks')).length).toBe(2);
	expect((await stored(request, user, 'entries')).length).toBe(3);

	// Work added over the pause afterwards is saved beside it.
	await page.getByRole('button', { name: 'Lägg till intervall' }).click();
	const added = page.getByRole('dialog', { name: 'Nytt intervall' });
	await pickTime(page, added, 'Start', '09:00');
	await pickTime(page, added, 'Slut', '15:00');
	await expect(added.getByText('det blir 09:00–11:30 och 12:00–15:00')).toBeVisible();
	await added.getByRole('button', { name: 'Spara' }).click();
	await expect(page.getByRole('button', { name: /09:00–11:30/ })).toBeVisible();
	await expect.poll(async () => (await stored(request, user, 'entries')).length).toBe(5);

	// So is an interval changed from the basis for the week.
	await page.goto('/#/underlag/2026-W48');
	await page.getByRole('button', { name: /12:00–15:00/ }).click();
	const change = page.getByRole('dialog', { name: 'Ändra intervall' });
	await pickTime(page, change, 'Start', '11:00');
	await expect(change.getByText('det blir 11:00–11:30 och 12:00–15:00')).toBeVisible();
});

test('an errand in a sent week needs a reason and is logged (issue 168)', async ({
	page,
	request
}) => {
	const user = uid('arende-skickad');
	await seedAssignment(request, user, ['Utveckling']);
	await seedEntry(request, user, 'e1', '08:00', '16:00');
	await seed(request, user, 'reports/a1_r1_2026-W48', {
		assignmentId: 'a1',
		receiverId: 'r1',
		week: '2026-W48',
		status: 'sent',
		mode: 'fillNorm',
		lines: [],
		snapshot: null,
		lastChangeId: null
	});
	await signIn(page, user);
	await expect(page.getByText('Ingen anslutning')).toBeHidden({ timeout: 10_000 });
	await openDay(page);

	await page.getByRole('button', { name: /08:00–16:00/ }).click();
	await page
		.getByRole('dialog', { name: 'Ändra intervall' })
		.getByRole('button', { name: 'Ärende' })
		.click();
	const errand = page.getByRole('dialog', { name: 'Ärende' });
	await expect(errand.getByText('Tiden är skickad')).toBeVisible();
	const save = errand.getByRole('button', { name: 'Ärende 11:45–12:15' });
	await expect(save).toBeDisabled();
	await errand.getByLabel('Skäl').fill('Tandläkaren');
	await save.click();

	await expect.poll(() => endOnServer(request, user, 'e1')).toBe(atLocalTime(DAY, '11:45'));
	await expect
		.poll(async () =>
			(await stored(request, user, 'changeLog')).map(
				(c) => (c.fields.reason as { stringValue: string }).stringValue
			)
		)
		.toEqual(['Tandläkaren', 'Tandläkaren']);
});
