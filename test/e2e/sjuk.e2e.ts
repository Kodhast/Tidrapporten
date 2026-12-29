import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { meta, seed, seedAssignment, signIn, stored, uid } from './hjalp.ts';

// A sick leave against the emulators (issue 187, ADR 0025): it is made from an interval's sheet at
// 50 % with a schedule, counts in the day and the week, gets another grade and ends; vacation in its
// days is replaced or kept. The clock stands at Wednesday 25 November 2026; made-up data.

const WEDNESDAY = '2026-11-25';

const setUp = async (page: Page, request: APIRequestContext, name: string) => {
	const user = uid(name);
	await seed(request, user, 'employers/g1', {
		name: 'Exempelkonsult AB',
		suggestionMode: 'fillNorm',
		archived: false,
		order: 0,
		...meta()
	});
	await seedAssignment(request, user, ['Utveckling'], 'a1', 'Exempeluppdraget', [], {
		employerId: 'g1'
	});
	await page.clock.setFixedTime(new Date(`${WEDNESDAY}T10:00:00Z`));
	await signIn(page, user);
	return user;
};

/** The only sick leave on the server, or null. */
const leaveOf = async (request: APIRequestContext, user: string) =>
	(await stored(request, user, 'sickLeaves'))[0]?.fields ?? null;

test('half sick by a schedule, then a quarter, then well', async ({ page, request }) => {
	const user = await setUp(page, request, 'sjuk-grad');
	await page.goto(`/#/dag/${WEDNESDAY}`);
	await page.getByRole('button', { name: 'Lägg till intervall' }).click();
	const interval = page.getByRole('dialog', { name: 'Nytt intervall' });
	await interval.getByText('Sjukdom', { exact: true }).click();
	await interval.getByRole('button', { name: /^Sjukskrivning/ }).click();

	await expect(page.getByLabel('Från och med')).toHaveValue(WEDNESDAY);
	await page.getByLabel('Från och med').fill('2026-11-23');
	await page.getByText('50 %', { exact: true }).click();
	await expect(page.getByText('Jobbar 4 h')).toHaveCount(5);
	// A quarter a press.
	await page.getByRole('button', { name: 'Minska sjuktid fredag' }).click();
	await page.getByRole('button', { name: 'Minska sjuktid fredag' }).click();
	await expect(
		page.getByText('19 h 30 min sjuk av 40 h i veckan. Det är 49 %, inte 50 %.')
	).toBeVisible();
	await page.getByRole('button', { name: 'Spara' }).click();
	await expect(page.getByText('50 % sjuk', { exact: true })).toBeVisible();
	await expect(page.getByText('Dag 3, sedan måndag 23 november')).toBeVisible();

	// The day and the week count it, and the day's row leads back.
	await page.goto('/#/vecka/2026-W48');
	await expect(page.getByText('19,5 h', { exact: true })).toBeVisible();
	await page.goto(`/#/dag/${WEDNESDAY}`);
	await page.getByRole('button', { name: /Sjukskrivning 50 %/ }).click();

	await page.getByRole('button', { name: 'Byt grad' }).click();
	const step = page.getByRole('dialog', { name: 'Byt grad' });
	await step.getByText('25 %', { exact: true }).click();
	await step.getByRole('button', { name: 'Spara' }).click();
	await expect(page.getByText('25 % sjuk', { exact: true })).toBeVisible();

	await page.getByRole('button', { name: 'Jag är frisk' }).click();
	const well = page.getByRole('dialog', { name: 'Jag är frisk' });
	await expect(well.getByLabel('Sista sjukdagen')).toHaveValue('2026-11-24');
	await well.getByRole('button', { name: 'Avsluta' }).click();
	await expect(page.getByText('AVSLUTAD')).toBeVisible();
	await expect
		.poll(async () => (await leaveOf(request, user))?.to)
		.toEqual({ stringValue: '2026-11-24' });
	// The step that would begin after the end is gone, and each change is logged.
	const steps = (await leaveOf(request, user))!.steps as { arrayValue: { values: unknown[] } };
	expect(steps.arrayValue.values).toHaveLength(1);
	expect(
		(await stored(request, user, 'changeLog'))
			.map((l) => (l.fields.action as { stringValue: string }).stringValue)
			.sort()
	).toEqual(['create', 'update', 'update']);
});

test('vacation in a sick leave is replaced on the chosen days and kept on the others', async ({
	page,
	request
}) => {
	const user = await setUp(page, request, 'sjuk-semester');
	for (const date of ['2026-11-26', '2026-11-27']) {
		await seed(request, user, `entries/ledig-${date}`, {
			assignmentId: 'a1',
			subject: { kind: 'absence', absenceTypeId: 'semester' },
			time: { kind: 'allDay', date },
			note: '',
			...meta()
		});
	}
	await page.goto(`/#/sjuk/ny/${WEDNESDAY}`);
	await page.getByRole('button', { name: 'Spara' }).click();
	const sheet = page.getByRole('dialog', { name: 'Semester i perioden' });
	await expect(sheet).toContainText('2 dagar har redan semester.');
	await sheet.getByText('Fredag 27 november').click();
	await sheet.getByRole('button', { name: 'Byt ut 1 dag' }).click();
	await expect(page.getByText('100 % sjuk', { exact: true })).toBeVisible();
	await expect(page.getByText('27 november', { exact: true })).toBeVisible();
	await expect
		.poll(async () => (await stored(request, user, 'entries')).map((e) => e.id))
		.toEqual(['ledig-2026-11-27']);

	await page.goto('/#/dag/2026-11-26');
	await expect(page.getByRole('button', { name: /Sjukskrivning 100 %/ })).toBeVisible();
	await page.goto('/#/dag/2026-11-27');
	await expect(page.getByText(/Semester/)).toBeVisible();
	await expect(page.getByText(/Sjukskrivning/)).toBeHidden();
});

test('Idag warns when the work passes the sick leave’s schedule', async ({ page, request }) => {
	const user = await setUp(page, request, 'sjuk-mer');
	await seed(request, user, 'sickLeaves/s1', {
		employerId: 'g1',
		assignmentId: null,
		absenceTypeId: 'sjukdom',
		from: '2026-11-09',
		to: null,
		steps: [
			{ from: '2026-11-09', percent: 100, weekdays: [null, null, null, null, null] },
			{ from: '2026-11-23', percent: 50, weekdays: [null, null, 240, 0, 0] }
		],
		exceptDates: [],
		lastChangeId: null,
		...meta()
	});
	await seed(request, user, 'entries/e1', {
		assignmentId: 'a1',
		subject: { kind: 'code', codeId: 'c1' },
		time: {
			kind: 'interval',
			start: new Date(`${WEDNESDAY}T05:00:00Z`),
			end: new Date(`${WEDNESDAY}T10:00:00Z`)
		},
		note: '',
		...meta()
	});
	await page.goto('/#/');
	await expect(page.getByText('1 h mer än schemat')).toBeVisible();
	await expect(page.getByText('Klar för idag')).toBeVisible();
	await expect(page.getByText('Sjukskrivning 50 %, från 11:00')).toBeVisible();
	await page.getByRole('button', { name: /Sjukskrivning 50 %/ }).click();
	await expect(page.getByText('Mån, tis hel · ons 4 h')).toBeVisible();
	await page.getByRole('button', { name: 'Tillbaka' }).click();
	await expect(page.getByText('1 h mer än schemat')).toBeVisible();
});

test('Idag says what is left to work, and that the sick time ends the day', async ({
	page,
	request
}) => {
	const user = await setUp(page, request, 'sjuk-idag');
	await seed(request, user, 'sickLeaves/s1', {
		employerId: 'g1',
		assignmentId: null,
		absenceTypeId: 'sjukdom',
		from: '2026-11-23',
		to: null,
		steps: [{ from: '2026-11-23', percent: 25, weekdays: [120, 120, 120, 120, 120] }],
		exceptDates: [],
		lastChangeId: null,
		...meta()
	});
	await page.goto('/#/');
	await expect(page.getByText('6 h att jobba idag')).toBeVisible();
	await expect(page.getByText('Sjukskrivning 25 %, efter arbetet')).toBeVisible();
	await page.getByRole('button', { name: 'Starta timern' }).click();
	await expect(page.getByText('Sjukskrivning 25 %, från cirka 17:00')).toBeVisible();
	// The timer is on the server before the page is loaded again, three hours later.
	await expect.poll(async () => (await stored(request, user, 'state')).length).toBe(1);
	await page.clock.setFixedTime(new Date(`${WEDNESDAY}T13:00:00Z`));
	await page.reload();
	await expect(page.getByText('3 h kvar av 6 h')).toBeVisible();
	await expect(page.getByText('sedan 2 h sjuk')).toBeVisible();
	await expect(page.getByText('Sjukskrivning 25 %, från cirka 17:00')).toBeVisible();
	await page.getByRole('button', { name: 'Sjuk 25 %' }).click();
	await expect(page.getByText('25 % sjuk', { exact: true })).toBeVisible();
});

test('a sick leave in the past is added from Inställningar and leads back to the list', async ({
	page,
	request
}) => {
	await setUp(page, request, 'sjuk-lista');
	await page.goto('/#/installningar');
	await page.getByRole('link', { name: /^Sjukskrivningar/ }).click();
	await expect(page.getByText('Inga sjukskrivningar än')).toBeVisible();
	await page.getByRole('button', { name: 'Lägg till sjukskrivning' }).click();
	await page.getByLabel('Från och med').fill('2026-11-16');
	await page.getByLabel('Till och med').fill('2026-11-18');
	await page.getByRole('button', { name: 'Spara' }).click();
	await expect(page.getByText('AVSLUTAD')).toBeVisible();
	await page.getByRole('button', { name: 'Tillbaka' }).click();
	const row = page.getByRole('link', { name: /16–18 november/ });
	await expect(row).toContainText('3 dagar');
	await expect(page.getByRole('heading', { name: 'AVSLUTADE' })).toBeVisible();

	await row.click();
	await page.getByRole('button', { name: 'Ta bort sjukskrivningen' }).click();
	await page.getByRole('button', { name: 'Ta bort', exact: true }).click();
	await expect(page.getByText('Inga sjukskrivningar än')).toBeVisible();
	await page.getByRole('button', { name: 'Tillbaka' }).click();
	await expect(page.getByRole('heading', { name: 'Inställningar' })).toBeVisible();

	await page.goto('/#/sjuk/ny/2026-11-17');
	await page.getByRole('button', { name: 'Spara' }).click();
	await expect(page.getByText('100 % sjuk', { exact: true })).toBeVisible();
	await page.goto('/#/dag/2026-11-17');
	await expect(page.getByRole('button', { name: /Sjukskrivning 100 %/ })).toBeVisible();
});

test('vacation fills the rest of the days, and follows another grade', async ({
	page,
	request
}) => {
	const user = await setUp(page, request, 'sjuk-resten');
	await seed(request, user, 'sickLeaves/s1', {
		employerId: 'g1',
		assignmentId: null,
		absenceTypeId: 'sjukdom',
		from: '2026-11-23',
		to: null,
		steps: [{ from: '2026-11-23', percent: 25, weekdays: [120, 120, 120, 120, 120] }],
		exceptDates: [],
		lastChangeId: null,
		...meta()
	});
	await page.goto('/#/dag/2026-11-26');
	await page.getByRole('button', { name: 'Lägg till intervall' }).click();
	const interval = page.getByRole('dialog', { name: 'Nytt intervall' });
	await interval.getByText('Semester', { exact: true }).click();
	await expect(interval.getByRole('switch', { name: /Resten av dagen/ })).toBeChecked();
	await expect(interval.getByText('2 h av dagen är redan sjuktid')).toBeVisible();
	await interval.getByRole('button', { name: 'Öka arbetsdagar' }).click();
	await expect(interval.getByText(/12 h sammanlagt/)).toBeVisible();
	await interval.getByRole('button', { name: 'Lägg in 2 dagar' }).click();
	const lengths = async () =>
		(await stored(request, user, 'entries'))
			.map((e) => e.fields.time as { mapValue: { fields: Record<string, unknown> } })
			.map((t) => t.mapValue.fields.minutes);
	await expect.poll(lengths).toEqual([{ integerValue: '360' }, { integerValue: '360' }]);
	await expect(page.getByRole('button', { name: /Semester/ })).toBeVisible();
	await expect(page.getByRole('button', { name: /Sjukskrivning 25 %/ })).toBeVisible();

	await page.goto('/#/sjuk/s1');
	await page.getByRole('button', { name: 'Byt grad' }).click();
	const step = page.getByRole('dialog', { name: 'Byt grad' });
	await step.getByText('50 %', { exact: true }).click();
	await step.getByRole('button', { name: 'Spara' }).click();
	const sheet = page.getByRole('dialog', { name: 'Semester räknas om' });
	await expect(sheet.getByText('Semester 6 h blir 4 h')).toHaveCount(2);
	await sheet.getByRole('button', { name: 'Spara' }).click();
	await expect(page.getByText('50 % sjuk', { exact: true })).toBeVisible();
	await expect.poll(lengths).toEqual([{ integerValue: '240' }, { integerValue: '240' }]);
});
