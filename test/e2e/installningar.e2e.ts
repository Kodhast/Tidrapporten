import { expect, test, type Page } from '@playwright/test';
import { atLocalTime } from '../../src/domain/tid.ts';
import { meta, seed, seedAssignment, signIn, stored, uid } from './hjalp.ts';

// The settings against the emulators (issue 17). Made-up names only; every test signs in as a
// user of its own so that the tests do not see each other's data.

const save = (page: Page) => page.getByRole('button', { name: 'Spara', exact: true });

const addInSheet = async (page: Page, button: string, field: string, name: string) => {
	await page.getByRole('button', { name: button, exact: true }).click();
	const sheet = page.getByRole('dialog');
	await sheet.getByLabel(field).fill(name);
	await sheet.getByRole('button', { name: 'Lägg till', exact: true }).click();
	await expect(sheet).toBeHidden();
};

const mapCode = async (page: Page, internal: string, target: string) => {
	await page.getByRole('button', { name: new RegExp(`^${internal}`) }).click();
	await page.getByRole('dialog').getByRole('button', { name: target }).click();
	await expect(page.getByRole('dialog')).toBeHidden();
};

const addReceiver = async (page: Page, name: string, code: string) => {
	await page.getByRole('link', { name: 'Lägg till mottagare' }).click();
	// The assignment view has a Namn field too: wait until the receiver view is shown.
	await expect(page.getByRole('heading', { level: 1, name: 'Ny mottagare' })).toBeVisible();
	await page.getByLabel('Namn').fill(name);
	await addInSheet(page, 'Lägg till kod', 'Kod och namn', code);
	await mapCode(page, 'Utveckling', code);
	await mapCode(page, 'Intern tid', code);
	await save(page).click();
	await expect(page.getByRole('heading', { level: 1, name })).toBeVisible();
	await expect(save(page)).toBeDisabled();
	await page.getByRole('button', { name: 'Tillbaka' }).click();
};

const addParty = async (page: Page, link: string, field: string, name: string) => {
	await page.getByRole('link', { name: link }).click();
	await page.getByLabel(field).fill(name);
	await save(page).click();
	await expect(page.getByRole('heading', { level: 1, name })).toBeVisible();
	await page.getByRole('button', { name: 'Tillbaka' }).click();
};

test('an employer, a customer and an assignment that gets both as receivers (ADR 0019)', async ({
	page
}) => {
	await signIn(page, uid('installningar'));
	await page.getByRole('button', { name: /^Konto och inställningar/ }).click();
	await page.getByRole('menuitem', { name: 'Inställningar' }).click();
	await addParty(page, 'Lägg till arbetsgivare', 'Arbetsgivare', 'Exempelkonsult AB');
	await addParty(page, 'Lägg till kund', 'Kund', 'Kund A');
	await expect(page.getByRole('link', { name: /Kund A/ })).toContainText('Inga uppdrag än');

	await page.getByRole('link', { name: 'Lägg till uppdrag' }).click();
	await expect(page.getByRole('heading', { level: 1, name: 'Nytt uppdrag' })).toBeVisible();
	await page.getByLabel('Namn').fill('Exempeluppdraget');
	// A new assignment starts with a period from today until further notice (ADR 0021).
	await page.getByRole('button', { name: /tills vidare/ }).click();
	await page.getByRole('dialog').getByLabel('Omfattning').fill('80');
	await page.getByRole('dialog').getByRole('button', { name: 'Klar' }).click();
	await expect(page.getByRole('dialog')).toBeHidden();
	await page.getByLabel('Ingående flexsaldo').fill('4,5');
	// The only employer is chosen from the start.
	await expect(page.getByRole('button', { name: /^Arbetsgivare/ })).toContainText(
		'Exempelkonsult AB'
	);
	await page.getByRole('button', { name: /^Kund/ }).click();
	await page.getByRole('dialog').getByRole('button', { name: 'Kund A' }).click();
	await expect(page.getByRole('switch', { name: /Kunden får också veckorapporten/ })).toBeChecked();
	await addInSheet(page, 'Lägg till tidkod', 'Namn', 'Utveckling');
	await page.getByRole('button', { name: 'Lägg till tidkod' }).click();
	await page.getByRole('dialog').getByLabel('Namn').fill('Intern tid');
	await page.getByRole('dialog').getByRole('switch', { name: 'Debiterbar' }).uncheck();
	await page.getByRole('dialog').getByRole('button', { name: 'Lägg till', exact: true }).click();
	await save(page).click();
	await expect(page.getByRole('link', { name: 'Lägg till mottagare' })).toBeVisible();

	await addReceiver(page, 'Mellanhanden', 'M-1 Konsult');

	await page.reload();
	await expect(page.getByRole('heading', { level: 1, name: 'Exempeluppdraget' })).toBeVisible();
	await expect(page.getByRole('button', { name: /tills vidare/ })).toContainText('80 %');
	await expect(page.getByLabel('Ingående flexsaldo')).toHaveValue('+4,5');
	await expect(page.getByRole('button', { name: /^Intern tid/ })).toContainText('Inte debiterbar');
	await expect(page.getByRole('button', { name: /^Utveckling/ })).toContainText('Debiterbar');
	await expect(page.getByRole('link', { name: /1 · Exempelkonsult AB/ })).toContainText(
		'flexen räknas härifrån'
	);
	await expect(page.getByRole('link', { name: /3 · Mellanhanden/ })).toBeVisible();
	// The customer's codes are ours, mapped one to one.
	await page.getByRole('link', { name: /2 · Kund A/ }).click();
	await expect(page.getByRole('button', { name: /^Utveckling/ })).toContainText('→ Utveckling');
	await expect(page.getByRole('button', { name: /^Intern tid/ })).toContainText('→ Intern tid');

	await page.getByRole('button', { name: 'Tillbaka' }).click();
	await page.getByRole('button', { name: 'Tillbaka' }).click();
	await expect(page.getByRole('heading', { level: 2, name: 'Exempelkonsult AB' })).toBeVisible();
	await expect(page.getByRole('link', { name: /Exempeluppdraget/ })).toContainText('Kund A · 80 %');
	await expect(page.getByRole('link', { name: /^Kund A/ })).toContainText('1 uppdrag');
});

test('a period from a day in the past with an end, and a renamed code, logged (#79, ADR 0021)', async ({
	page,
	request
}) => {
	const user = uid('andra-uppdrag');
	await signIn(page, user);
	await seedAssignment(request, user, ['Utveckling']);
	await page.goto('/#/installningar/uppdrag/a1');
	await expect(page.getByRole('heading', { level: 1, name: 'Exempeluppdraget' })).toBeVisible();

	const sheet = page.getByRole('dialog');
	await page.getByRole('button', { name: 'Ny period' }).click();
	await sheet.getByLabel('Från').fill('2026-10-05');
	await sheet.getByLabel('Till').fill('2027-06-30');
	await sheet.getByLabel('Omfattning').fill('80');
	await sheet.getByRole('button', { name: 'Lägg till' }).click();
	await expect(sheet).toBeHidden();
	await page.getByRole('button', { name: /^Utveckling/ }).click();
	await sheet.getByLabel('Namn').fill('Systemutveckling');
	await sheet.getByRole('button', { name: 'Klar' }).click();
	await expect(sheet).toBeHidden();
	await save(page).click();
	// Disabled also while the write is on its way: wait until the server has it.
	await expect
		.poll(async () => (await stored(request, user, 'assignments'))[0]?.fields.endDate)
		.toEqual({ stringValue: '2027-06-30' });

	await page.reload();
	await expect(page.getByRole('button', { name: /^1 jan – 4 okt 2026/ })).toContainText('100 %');
	await expect(page.getByRole('button', { name: /^5 okt 2026 – 30 jun 2027/ })).toContainText(
		'80 %'
	);
	await expect(page.getByRole('button', { name: /^Systemutveckling/ })).toBeVisible();
	const [a] = await stored(request, user, 'assignments');
	const terms = (
		a!.fields.terms as { arrayValue: { values: { mapValue: { fields: unknown } }[] } }
	).arrayValue.values.map((t) => t.mapValue.fields);
	expect(terms).toEqual([
		expect.objectContaining({ from: { stringValue: '2026-01-01' } }),
		expect.objectContaining({
			from: { stringValue: '2026-10-05' },
			scopePercent: { integerValue: '80' }
		})
	]);
	const log = await stored(request, user, 'changeLog');
	expect(log.map((e) => e.fields.path)).toContainEqual({ stringValue: 'assignments/a1' });
});

test('archiving an assignment gives it its last day with time as the end, logged (issue 217)', async ({
	page,
	request
}) => {
	const user = uid('arkivera');
	await signIn(page, user);
	await seedAssignment(request, user, ['Utveckling']);
	for (const date of ['2026-12-17', '2026-12-18']) {
		await seed(request, user, `entries/${date}`, {
			assignmentId: 'a1',
			subject: { kind: 'code', codeId: 'c1' },
			time: {
				kind: 'interval',
				start: new Date(atLocalTime(date, '08:00')),
				end: new Date(atLocalTime(date, '16:00'))
			},
			note: '',
			...meta()
		});
	}
	// The leave's days are not stored as entries, but the assignment still ran on them (ADR 0025).
	await seed(request, user, 'sickLeaves/s1', {
		employerId: null,
		assignmentId: 'a1',
		absenceTypeId: 'sjukdom',
		from: '2026-12-21',
		to: '2026-12-22',
		steps: [{ from: '2026-12-21', percent: 100, weekdays: [null, null, null, null, null] }],
		exceptDates: [],
		lastChangeId: null,
		...meta()
	});
	await page.goto('/#/installningar/uppdrag/a1');
	await expect(page.getByRole('heading', { level: 1, name: 'Exempeluppdraget' })).toBeVisible();
	await page.getByRole('button', { name: 'Arkivera uppdraget' }).click();
	const sheet = page.getByRole('dialog');
	await expect(sheet.getByLabel('Sista dag')).toHaveValue('2026-12-22');
	await sheet.getByRole('button', { name: 'Arkivera', exact: true }).click();
	await expect(sheet).toBeHidden();

	await expect(page.getByRole('button', { name: 'Återställ uppdraget' })).toBeVisible();
	await expect(page.getByRole('button', { name: /22 dec 2026/ })).toBeVisible();
	await expect(page.getByText('Slutdatum saknas')).toBeHidden();
	const fields = async () => (await stored(request, user, 'assignments'))[0]!.fields;
	expect(await fields()).toMatchObject({
		archived: { booleanValue: true },
		endDate: { stringValue: '2026-12-22' }
	});
	expect((await stored(request, user, 'changeLog')).map((e) => e.fields.path)).toEqual([
		{ stringValue: 'assignments/a1' }
	]);

	// Restored it keeps its end, and the view says so.
	await page.getByRole('button', { name: 'Återställ uppdraget' }).click();
	await expect(page.getByText('Uppdraget slutade 22 december 2026')).toBeVisible();
	expect((await fields()).endDate).toEqual({ stringValue: '2026-12-22' });
});

test('the default absence types are there at the first sign-in', async ({ page }) => {
	await signIn(page, uid('franvaro'));
	await page.goto('/#/installningar/franvaro');
	for (const name of [
		'Semester',
		'Sjukdom',
		'Tjänstledighet',
		'Bänktid',
		'Komptid',
		'Utbildning'
	]) {
		await expect(page.getByRole('button', { name: new RegExp(`^${name}`) })).toBeVisible();
	}
	await expect(page.getByRole('button', { name: /^Komptid/ })).toContainText('Tas ur flexen');
});

test('nothing can be saved offline, and the view says why', async ({ page, context }) => {
	await signIn(page, uid('offline'));
	await page.goto('/#/installningar/arbetsgivare/ny');
	await page.getByLabel('Arbetsgivare').fill('Exempelkonsult AB');
	await expect(save(page)).toBeEnabled();

	await context.setOffline(true);
	await expect(page.getByText('Ingen anslutning')).toBeVisible();
	await expect(save(page)).toBeDisabled();

	await context.setOffline(false);
	await expect(save(page)).toBeEnabled();
});

test('a reminder that is turned off stays off after a reload (issue 22)', async ({ page }) => {
	await signIn(page, uid('paminnelser'));
	await page.getByRole('button', { name: /^Konto och inställningar/ }).click();
	await page.getByRole('menuitem', { name: 'Inställningar' }).click();
	await page.getByRole('link', { name: /^Påminnelser/ }).click();
	await expect(page.getByRole('heading', { level: 1, name: 'Påminnelser' })).toBeVisible();
	const late = page.getByRole('switch', { name: 'Timern går sent' });
	await expect(late).toBeChecked();
	// Controlled by the saved value, so the state changes when the save is back.
	await late.click();
	await expect(late).not.toBeChecked();
	// One of a sick leave's (issue 193), which the rules take beside the older fields.
	const certificate = page.getByRole('switch', { name: /^Läkarintyg behövs/ });
	await certificate.click();
	await expect(certificate).not.toBeChecked();
	await page.reload();
	await expect(certificate).not.toBeChecked();
	await expect(page.getByRole('switch', { name: 'Timern går sent' })).not.toBeChecked();
	await expect(page.getByRole('switch', { name: 'Ingen timer igång' })).toBeChecked();
});

test('the back arrows lead out of the settings to Idag, never round in a loop', async ({
	page
}) => {
	await signIn(page, uid('tillbaka'));
	await page.getByRole('button', { name: /^Konto och inställningar/ }).click();
	await page.getByRole('menuitem', { name: 'Inställningar' }).click();
	for (let round = 0; round < 2; round++) {
		await page.getByRole('link', { name: /^Påminnelser/ }).click();
		await expect(page.getByRole('heading', { level: 1, name: 'Påminnelser' })).toBeVisible();
		await page.getByRole('button', { name: 'Tillbaka' }).click();
		await expect(page.getByRole('heading', { level: 1, name: 'Inställningar' })).toBeVisible();
	}
	await page.getByRole('button', { name: 'Tillbaka' }).click();
	await expect(page).not.toHaveURL(/installningar/);
	await expect(page.getByRole('button', { name: /^Konto och inställningar/ })).toBeVisible();
	// A sub-view opened by its address, with no Inställningar before it.
	await page.goto('/#/installningar/franvaro');
	await page.getByRole('button', { name: 'Tillbaka' }).click();
	await expect(page.getByRole('heading', { level: 1, name: 'Inställningar' })).toBeVisible();
	await page.getByRole('button', { name: 'Tillbaka' }).click();
	await expect(page).not.toHaveURL(/installningar/);
	await expect(page.getByRole('button', { name: /^Konto och inställningar/ })).toBeVisible();
});

test('an internal code at the employer, chosen for the timer (ADR 0024, issue 152)', async ({
	page,
	request
}) => {
	const user = uid('interna-koder');
	await seedAssignment(request, user, ['Utveckling']);
	await seed(request, user, 'employers/g1', {
		name: 'Exempelkonsult AB',
		suggestionMode: 'fillNorm',
		archived: false,
		order: 0,
		terms: [{ from: '2026-01-01', scopePercent: 100, workdayMinutes: 480 }],
		endDate: null,
		openingFlex: 0,
		lastChangeId: null,
		schemaVersion: 1,
		createdAt: new Date(),
		updatedAt: new Date()
	});
	await signIn(page, user);
	await page.goto('/#/installningar/arbetsgivare/g1');
	await expect(page.getByRole('heading', { level: 2, name: 'Interna tidkoder' })).toBeVisible();
	await addInSheet(page, 'Lägg till intern tidkod', 'Namn', 'Internmöte');
	await expect(page.getByRole('button', { name: /^Internmöte/ })).toContainText('Inte debiterbar');
	// The first code made the employer's internal assignment: no customer and 0 %.
	const assignments = await stored(request, user, 'assignments');
	const internal = assignments.find((a) => a.id === 'internt-g1')!;
	expect(internal.fields.internal).toEqual({ booleanValue: true });
	expect(internal.fields.customerId).toEqual({ nullValue: null });
	await addInSheet(page, 'Lägg till intern tidkod', 'Namn', 'Utbildning');
	expect(await stored(request, user, 'assignments')).toHaveLength(2);

	// Not listed as an assignment in the settings.
	await page.getByRole('button', { name: 'Tillbaka' }).click();
	await expect(page.getByRole('link', { name: /Exempeluppdraget/ })).toBeVisible();
	await expect(page.getByRole('link', { name: /Internt/ })).toHaveCount(0);

	// On Idag the internal codes are chosen like any other.
	await page.goto('/#/');
	await page.getByRole('button', { name: /^Byt tidkod/ }).click();
	const sheet = page.getByRole('dialog', { name: 'Välj tidkod' });
	await expect(sheet.getByRole('heading', { name: 'Internt' })).toBeVisible();
	await sheet.getByRole('button', { name: /^Internmöte/ }).click();
	await page.getByRole('button', { name: 'Starta timern' }).click();
	await expect(page.getByText('Pågår')).toBeVisible();
	await expect(page.getByRole('button', { name: /^Byt tidkod/ })).toHaveText(/Internmöte/);
	await expect
		.poll(
			async () =>
				(await stored(request, user, 'state')).find((d) => d.id === 'timer')?.fields.assignmentId
		)
		.toEqual({ stringValue: 'internt-g1' });
});

test("a receiver's rows at the employer, the row of a code and a report to the customer (ADR 0024, issue 154)", async ({
	page,
	request
}) => {
	const user = uid('rapportrader');
	const common = { schemaVersion: 1, createdAt: new Date(), updatedAt: new Date() };
	await seed(request, user, 'employers/g1', {
		name: 'Exempelkonsult AB',
		suggestionMode: 'fillNorm',
		archived: false,
		order: 0,
		terms: [{ from: '2026-01-01', scopePercent: 100, workdayMinutes: 480 }],
		endDate: null,
		openingFlex: 0,
		lastChangeId: null,
		...common
	});
	await seed(request, user, 'customers/k1', {
		name: 'Kund A',
		archived: false,
		order: 0,
		...common
	});
	await seed(request, user, 'assignments/a1', {
		name: 'Exempeluppdraget',
		startDate: '2026-01-01',
		endDate: null,
		terms: [{ from: '2026-01-01', scopePercent: 100, workdayMinutes: 480 }],
		openingFlex: 0,
		standardDay: [],
		archived: false,
		order: 0,
		lastChangeId: null,
		employerId: 'g1',
		customerId: 'k1',
		...common
	});
	await seed(request, user, 'assignments/a1/codes/c1', {
		name: 'Utveckling',
		billable: true,
		archived: false,
		order: 0,
		...common
	});
	// The account has a receiver on the top level: its report settings are per receiver.
	await seed(request, user, 'receivers/m1', {
		name: 'Exempelkonsult AB',
		scope: { kind: 'employer', id: 'g1' },
		suggestionMode: 'fillNorm',
		rows: [{ id: 'R1', name: 'Arbete' }],
		mapping: {},
		breakAtMonthEnd: true,
		archived: false,
		order: 0,
		...common
	});
	const receiver = async (id: string) =>
		(await stored(request, user, 'receivers')).find((r) => r.id === id)?.fields;
	await signIn(page, user);

	// The employer: the code has no row, and gets one.
	await page.goto('/#/installningar/arbetsgivare/g1');
	await expect(
		page.getByRole('heading', { level: 2, name: 'Rader i Exempelkonsult AB:s tidrapport' })
	).toBeVisible();
	await expect(page.getByText(/har ingen rad/)).toContainText('Exempeluppdraget · Utveckling');
	await page.getByRole('button', { name: 'Lägg till rad' }).click();
	const rowSheet = page.getByRole('dialog', { name: 'Ny rad' });
	await rowSheet.getByLabel('Kod och namn').fill('100 Utveckling');
	await rowSheet.getByRole('switch', { name: /Exempeluppdraget · Utveckling/ }).click();
	await rowSheet.getByRole('button', { name: 'Lägg till', exact: true }).click();
	await expect(rowSheet).toBeHidden();
	await expect(page.getByText('← Exempeluppdraget · Utveckling')).toBeVisible();
	await expect(page.getByText(/har ingen rad/)).not.toContainText('Exempeluppdraget · Utveckling');
	await expect
		.poll(async () => JSON.stringify((await receiver('m1'))?.rows))
		.toContain('100 Utveckling');

	// The assignment: the code says where it lands, and is moved to another row.
	await page.goto('/#/installningar/uppdrag/a1');
	const codeRow = page.getByRole('button', { name: /^Utveckling/ });
	await expect(codeRow).toContainText('Exempelkonsult AB: 100 Utveckling');
	await expect(page.getByRole('heading', { level: 2, name: 'Vem får rapporten' })).toBeVisible();
	await codeRow.click();
	const codeSheet = page.getByRole('dialog', { name: 'Ändra tidkod' });
	await codeSheet.getByRole('button', { name: /Rad hos Exempelkonsult AB/ }).click();
	await page
		.getByRole('dialog', { name: 'Rad hos Exempelkonsult AB' })
		.getByRole('button', { name: 'Arbete', exact: true })
		.click();
	await codeSheet.getByRole('button', { name: 'Klar', exact: true }).click();
	await expect(codeRow).toContainText('Exempelkonsult AB: Arbete');
	await save(page).click();
	await expect(save(page)).toBeDisabled();
	await expect
		.poll(async () => (await receiver('m1'))?.mapping)
		.toEqual({ mapValue: { fields: { c1: { stringValue: 'R1' } } } });

	// The customer gets a report of its own when it is turned on.
	await page.goto('/#/installningar/kund/k1');
	await page.getByRole('switch', { name: /Kunden får en egen rapport/ }).click();
	await expect(
		page.getByRole('heading', { level: 2, name: 'Rader i Kund A:s tidrapport' })
	).toBeVisible();
	const scopes = async () =>
		(await stored(request, user, 'receivers')).map((r) => JSON.stringify(r.fields.scope));
	await expect.poll(scopes).toContainEqual(expect.stringMatching(/customer.*k1|k1.*customer/));
	await page.goto('/#/installningar/uppdrag/a1');
	await expect(page.getByRole('link', { name: /^Kund A/ })).toContainText(
		'Egen rapport med kundens rader'
	);

	// A new employer gets its receiver with it.
	await page.goto('/#/installningar');
	await page.getByRole('link', { name: 'Lägg till arbetsgivare' }).click();
	await page.getByLabel('Arbetsgivare').fill('Annan konsult AB');
	await save(page).click();
	await expect(
		page.getByRole('heading', { level: 2, name: 'Rader i Annan konsult AB:s tidrapport' })
	).toBeVisible();
	const receivers = await stored(request, user, 'receivers');
	expect(receivers).toHaveLength(3);
	expect(
		receivers.filter((r) => JSON.stringify(r.fields.name).includes('Annan konsult AB'))
	).toHaveLength(1);
});
