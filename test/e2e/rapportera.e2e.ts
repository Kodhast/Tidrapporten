import { expect, test, type APIRequestContext } from '@playwright/test';
import { atLocalTime } from '../../src/domain/tid.ts';
import { seed, signIn, stored, uid } from './hjalp.ts';

// The guide that reports a period against the emulators (ADR 0024, issue 149): the week tab says
// which period waits, the guide lists the days to look over, a figure is changed and kept as a
// draft, and the report is marked as sent. Made-up data, seen on Monday 21 December 2026 so that
// week 51 (14–20 December) has just ended.

const NOW = new Date(atLocalTime('2026-12-21', '10:00'));

const common = () => ({ schemaVersion: 1, createdAt: new Date(), updatedAt: new Date() });

const seedAccount = async (request: APIRequestContext, user: string) => {
	await seed(request, user, 'employers/g1', {
		name: 'Exempelkonsult AB',
		suggestionMode: 'fillNorm',
		archived: false,
		order: 0,
		terms: [{ from: '2026-01-01', scopePercent: 100, workdayMinutes: 480 }],
		endDate: null,
		openingFlex: 0,
		lastChangeId: null,
		...common()
	});
	await seed(request, user, 'customers/k1', {
		name: 'Kund A',
		archived: false,
		order: 0,
		...common()
	});
	await seed(request, user, 'assignments/a1', {
		name: 'Uppdrag A',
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
		...common()
	});
	await seed(request, user, 'assignments/a1/codes/c1', {
		name: 'Utveckling',
		billable: true,
		archived: false,
		order: 0,
		...common()
	});
	await seed(request, user, 'receivers/m1', {
		name: 'Exempelkonsult AB',
		scope: { kind: 'employer', id: 'g1' },
		suggestionMode: 'actualQuarter',
		rows: [{ id: 'R1', name: 'Arbete' }],
		mapping: { c1: 'R1' },
		breakAtMonthEnd: true,
		archived: false,
		order: 0,
		...common()
	});
	// The customer gets a report of its own, with its own row.
	await seed(request, user, 'receivers/m2', {
		name: 'Kund A',
		scope: { kind: 'customer', id: 'k1' },
		suggestionMode: 'actualQuarter',
		rows: [{ id: 'K1', name: 'Konsulttid' }],
		mapping: { c1: 'K1' },
		breakAtMonthEnd: false,
		archived: false,
		order: 1,
		...common()
	});
	await seed(request, user, 'reports/m2_2026-12-07', {
		receiverId: 'm2',
		from: '2026-12-07',
		to: '2026-12-13',
		status: 'sent',
		mode: 'actualQuarter',
		lines: [],
		overrides: [],
		byAssignment: {},
		snapshot: null,
		lastChangeId: null,
		...common()
	});
	// The week before is sent, so the periods go on from Monday 14 December.
	await seed(request, user, 'reports/m1_2026-12-07', {
		receiverId: 'm1',
		from: '2026-12-07',
		to: '2026-12-13',
		status: 'sent',
		mode: 'actualQuarter',
		lines: [],
		overrides: [],
		byAssignment: {},
		snapshot: null,
		lastChangeId: null,
		...common()
	});
	// 8 h 30 min a day Monday to Thursday; Friday has no time.
	for (const date of ['14', '15', '16', '17'].map((d) => `2026-12-${d}`)) {
		await seed(request, user, `entries/${date}`, {
			assignmentId: 'a1',
			subject: { kind: 'code', codeId: 'c1' },
			time: {
				kind: 'interval',
				start: new Date(atLocalTime(date, '08:00')),
				end: new Date(atLocalTime(date, '16:30'))
			},
			note: '',
			...common()
		});
	}
};

const report = async (request: APIRequestContext, user: string, id = 'm1_2026-12-14') =>
	(await stored(request, user, 'reports')).find((r) => r.id === id);

const status = (doc: Awaited<ReturnType<typeof report>>) =>
	(doc?.fields.status as { stringValue: string } | undefined)?.stringValue;

test('veckan som är slut rapporteras till arbetsgivaren och kunden, låses upp och skickas om', async ({
	page,
	request
}) => {
	const user = uid('rapportera');
	await seedAccount(request, user);
	await page.clock.setFixedTime(NOW);
	await signIn(page, user);

	await page.goto('/#/vecka');
	await expect(
		page.getByRole('heading', { name: 'Vecka 51 är slut och inte rapporterad' })
	).toBeVisible();
	await expect(page.getByText('2 perioder att rapportera')).toBeVisible();
	await page.getByRole('link', { name: 'Rapportera vecka 51' }).click();

	// Step 1: the days, with Friday to look over.
	await expect(page.getByRole('heading', { level: 1, name: 'Rapportera vecka 51' })).toBeVisible();
	const friday = page.getByRole('link', { name: /Fre 18 dec/ });
	await expect(friday).toContainText('Ingen tid, normen är 8 h');
	await expect(friday).toContainText('Se över');
	await expect(page.getByRole('link', { name: /Mån 14 dec/ })).toContainText(
		'8,5 h av 8 h · 08:00–16:30'
	);
	await expect(page.getByText('Går att fortsätta ändå. En dag behöver ses över.')).toBeVisible();
	await page.getByRole('button', { name: 'Fortsätt till Exempelkonsult AB' }).click();

	// Step 2: the report as a table; a figure is changed and kept as a draft.
	await expect(
		page.getByRole('heading', { level: 2, name: 'Exempelkonsult AB:s tidrapport' })
	).toBeVisible();
	const monday = page.getByRole('button', { name: /^Arbete mån 14 dec/ });
	await expect(monday).toHaveText('8,5');
	await monday.click();
	const sheet = page.getByRole('dialog', { name: 'Arbete' });
	// A quarter at a time: 8,5 → 8.
	await sheet.getByRole('button', { name: 'Minska Timmar' }).click();
	await sheet.getByRole('button', { name: 'Minska Timmar' }).click();
	await expect(sheet.getByText('Förslaget är 8,5 h. Steg om en kvart.')).toBeVisible();
	await sheet.getByRole('button', { name: 'Klar', exact: true }).click();
	await expect(sheet).toBeHidden();
	await expect(monday).toHaveText('8');
	await expect.poll(async () => status(await report(request, user))).toBe('draft');

	// The draft is there after a reload, on the second step again.
	await page.reload();
	await page.getByRole('button', { name: 'Fortsätt till Exempelkonsult AB' }).click();
	await expect(page.getByRole('button', { name: /^Arbete mån 14 dec/ })).toHaveText('8');

	await page.getByRole('button', { name: 'Markera som skickad' }).click();
	await expect(
		page.getByRole('heading', { level: 1, name: 'Vecka 51 är rapporterad' })
	).toBeVisible();
	await expect(page.getByText('Låst', { exact: true })).toBeVisible();
	await expect.poll(async () => status(await report(request, user))).toBe('sent');

	// The guide goes on to the customer's report for the same week.
	await page.getByRole('link', { name: 'Fortsätt till Kund A' }).click();
	await expect(page.getByRole('heading', { level: 1, name: 'Rapportera vecka 51' })).toBeVisible();
	await page.getByRole('button', { name: 'Fortsätt till Kund A' }).click();
	await expect(page.getByRole('button', { name: /^Konsulttid mån 14 dec/ })).toHaveText('8,5');
	await page.getByRole('button', { name: 'Markera som skickad' }).click();
	await expect(
		page.getByRole('heading', { level: 1, name: 'Vecka 51 är rapporterad' })
	).toBeVisible();
	await expect.poll(async () => status(await report(request, user, 'm2_2026-12-14'))).toBe('sent');

	// Back on the week tab, at week 51: nothing waits, and both periods show as locked.
	await page.getByRole('button', { name: 'Klar', exact: true }).click();
	await expect(page.getByRole('heading', { level: 1, name: 'Veckan' })).toBeVisible();
	await expect(page.getByText('Inget att rapportera')).toBeVisible();
	const employerRow = page.getByRole('link', { name: /Exempelkonsult AB/ });
	await expect(employerRow).toContainText('Vecka 51 · 14–20 dec · 33,5 h');
	await expect(page.getByRole('link', { name: /Kund A/ })).toContainText('34 h');

	// The employer's period is unlocked with a reason, changed and sent again; both are logged.
	await employerRow.click();
	await page.getByRole('button', { name: 'Lås upp' }).click();
	const unlock = page.getByRole('alertdialog', { name: 'Lås upp rapporten?' });
	await unlock.getByLabel('Skäl').fill('Fel timmar på måndagen');
	await unlock.getByRole('button', { name: 'Lås upp' }).click();
	await expect(page.getByText('Upplåst').first()).toBeVisible();
	await expect.poll(async () => status(await report(request, user))).toBe('unlocked');
	const again = page.getByRole('button', { name: /^Arbete mån 14 dec/ });
	await expect(again).toHaveText('8');
	await again.click();
	await sheet.getByRole('button', { name: 'Öka Timmar' }).click();
	await sheet.getByRole('button', { name: 'Klar', exact: true }).click();
	await expect(again).toHaveText('8,25');
	await page.getByRole('button', { name: 'Markera som skickad' }).click();
	await expect(
		page.getByRole('heading', { level: 1, name: 'Vecka 51 är rapporterad' })
	).toBeVisible();
	await expect.poll(async () => status(await report(request, user))).toBe('sent');
	const log = (await stored(request, user, 'changeLog')).filter((l) =>
		JSON.stringify(l.fields.path).includes('m1_2026-12-14')
	);
	expect(log.map((l) => (l.fields.action as { stringValue: string }).stringValue).sort()).toEqual([
		'send',
		'unlock'
	]);

	// The week's basis says both, with the reason (issue 218).
	await page.goto('/#/underlag/2026-W51');
	await expect(page.getByText(/Rapport upplåst$/)).toBeVisible();
	await expect(page.getByText(/Rapport skickad$/)).toBeVisible();
	await expect(page.getByText(/Skäl: Fel timmar på måndagen/)).toHaveCount(2);
});

test('en ledig dag syns och en frånvarotyp utan rad får en i guiden', async ({ page, request }) => {
	const user = uid('rad');
	await seedAccount(request, user);
	await seed(request, user, 'absenceTypes/utbildning', {
		name: 'Utbildning',
		counting: 'fillsNorm',
		archived: false,
		order: 0,
		...common()
	});
	await seed(request, user, 'entries/2026-12-18', {
		assignmentId: 'a1',
		subject: { kind: 'absence', absenceTypeId: 'utbildning' },
		time: { kind: 'allDay', date: '2026-12-18' },
		note: '',
		...common()
	});
	await page.clock.setFixedTime(NOW);
	await signIn(page, user);
	await page.goto('/#/rapportera/m1/2026-12-14');

	await expect(page.getByRole('link', { name: /Lör 19 dec/ })).toContainText('Ledig · Helg');
	await expect(page.getByText('Tid utan rad hos Exempelkonsult AB')).toBeVisible();
	await page.getByRole('button', { name: 'Lägg till rad för Utbildning' }).click();
	const sheet = page.getByRole('dialog', { name: 'Rad för Utbildning' });
	await sheet.getByLabel('Kod och namn').fill('900 Utbildning');
	await sheet.getByRole('button', { name: 'Lägg till raden' }).click();
	await expect(sheet).toBeHidden();
	await expect(page.getByText('All tid har en rad hos Exempelkonsult AB.')).toBeVisible();
	await page.getByRole('button', { name: 'Fortsätt till Exempelkonsult AB' }).click();
	await expect(page.getByRole('button', { name: /^900 Utbildning fre 18 dec/ })).toHaveText('8');
});
