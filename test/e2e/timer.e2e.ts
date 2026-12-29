import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { clockOf, dateOf, isoWeekOf } from '../../src/domain/tid.ts';
import {
	pickTime,
	seed,
	seedAssignment,
	signIn,
	stored,
	turnWheels,
	uid,
	type StoredDoc
} from './hjalp.ts';

// The timer against the emulators (issue 18): start, stop, a change of code, the sync between
// two tabs and offline. Made-up assignments and codes, written straight into the emulator.

const startButton = (page: Page) => page.getByRole('button', { name: 'Starta timern' });
const stopButton = (page: Page) => page.getByRole('button', { name: 'Stoppa timern' });
const chip = (page: Page) => page.getByRole('button', { name: /^Byt tidkod/ });

const millis = (value: unknown): number =>
	Date.parse((value as { timestampValue: string }).timestampValue);

/** An entry's start and end as the server has them. */
const span = (doc: StoredDoc) => {
	const time = (doc.fields.time as { mapValue: { fields: Record<string, unknown> } }).mapValue
		.fields;
	return { start: millis(time.start), end: millis(time.end) };
};

const entriesOnServer = (request: APIRequestContext, user: string) =>
	stored(request, user, 'entries');

const waitOnline = async (page: Page) =>
	expect(page.getByText('Ingen anslutning')).toBeHidden({ timeout: 10_000 });

test('start and stop give an interval named by the start', async ({ page, request }) => {
	const user = uid('timer');
	await seedAssignment(request, user, ['Utveckling']);
	await signIn(page, user);

	await expect(chip(page)).toHaveText(/Utveckling/);
	await expect(page.getByText('0 min', { exact: true })).toBeVisible();
	await expect(page.getByText('Pågår')).toBeHidden();
	await startButton(page).click();
	await expect(page.getByText('Pågår')).toBeVisible();
	await stopButton(page).click();
	await expect(startButton(page)).toBeVisible();

	await expect.poll(async () => (await entriesOnServer(request, user)).length).toBe(1);
	const [entry] = await entriesOnServer(request, user);
	expect(entry!.id).toBe(`timer-${span(entry!).start}`);
	expect(span(entry!).end - span(entry!).start).toBeGreaterThanOrEqual(60_000);
});

test('the app icon’s shortcuts start and stop the timer once (issue 59)', async ({
	page,
	request
}) => {
	const user = uid('genvag');
	await seedAssignment(request, user, ['Utveckling']);
	await signIn(page, user);
	// The page has its data before it is left, so that the next one does not wait for the cache
	// that this one still holds.
	await expect(startButton(page)).toBeVisible();

	// The Android shell adds its version (issue 177); the shortcut still runs. The app then asks
	// GitHub for a newer shell, which the test does not let out.
	await page.route('https://api.github.com/**', (route) => route.abort());
	await page.goto('/?gor=starta&skal=0.4.0');
	await expect(page.getByText('Pågår')).toBeVisible();
	await expect(page).toHaveURL(/\/$/);
	await expect
		.poll(async () => (await stored(request, user, 'state')).some((d) => d.id === 'timer'))
		.toBe(true);
	// A reload does not start again: the address has no action left.
	await page.reload();
	await expect(stopButton(page)).toBeVisible();

	await page.goto('/?gor=stoppa');
	await expect(startButton(page)).toBeVisible();
	await expect(page).toHaveURL(/\/$/);
	await expect.poll(async () => (await entriesOnServer(request, user)).length).toBe(1);
});

test('the timer notice’s Tillbaka nu ends an open pause (issue 169)', async ({ page, request }) => {
	const user = uid('tillbaka');
	await seedAssignment(request, user, ['Utveckling']);
	const since = new Date(Date.now() - 20 * 60_000);
	await seed(request, user, 'state/timer', {
		assignmentId: 'a1',
		subject: { kind: 'code', codeId: 'c1' },
		start: since,
		pausedSince: since,
		pauseKind: 'lunch',
		schemaVersion: 1,
		createdAt: new Date(),
		updatedAt: new Date()
	});
	await signIn(page, user);
	await expect(page.getByRole('button', { name: 'Tillbaka nu' })).toBeVisible();

	await page.goto('/?gor=tillbaka');
	await expect(page.getByRole('button', { name: 'Lunch', exact: true })).toBeVisible();
	await expect(page).toHaveURL(/\/$/);
	await expect
		.poll(async () => {
			const timer = (await stored(request, user, 'state')).find((d) => d.id === 'timer');
			return timer?.fields.pausedSince?.nullValue === null;
		})
		.toBe(true);
});

test('the Android shell’s token becomes a device and leaves the address (issue 169)', async ({
	page,
	request
}) => {
	const user = uid('android');
	await seedAssignment(request, user, ['Utveckling']);
	await signIn(page, user);
	await expect(startButton(page)).toBeVisible();

	// The shell always starts a new page; from the start page a new fragment alone would not load one.
	await page.goto('about:blank');
	await page.goto('/#android=a1.tok-1:APA91b');
	await expect(startButton(page)).toBeVisible();
	await expect(page).toHaveURL(/\/$/);
	await expect
		.poll(async () =>
			(await stored(request, user, 'devices')).map((d) => [
				d.id,
				d.fields.kind?.stringValue,
				d.fields.fcmToken?.stringValue
			])
		)
		.toEqual([['android-a1', 'android', 'tok-1:APA91b']]);

	// The shell can also open the page already loaded, with only a new fragment.
	await page.evaluate('location.hash = "#android=b2.tok-2"');
	await expect(page).toHaveURL(/\/$/);
	await expect
		.poll(async () => (await stored(request, user, 'devices')).map((d) => d.id))
		.toEqual(['android-a1', 'android-b2']);
	await expect(startButton(page)).toBeVisible();
});

test('a change of code ends the interval and goes on from its end', async ({ page, request }) => {
	const user = uid('byte');
	await seedAssignment(request, user, ['Utveckling', 'Möten']);
	// Started ten minutes ago: within the first minute a change only renames the timer.
	await seed(request, user, 'state/timer', {
		assignmentId: 'a1',
		subject: { kind: 'code', codeId: 'c1' },
		start: new Date(Date.now() - 10 * 60_000),
		schemaVersion: 1,
		createdAt: new Date(),
		updatedAt: new Date()
	});
	await signIn(page, user);

	await expect(stopButton(page)).toBeVisible();
	await chip(page).click();
	const sheet = page.getByRole('dialog', { name: 'Välj tidkod' });
	await sheet.getByRole('button', { name: /^Möten/ }).click();
	await expect(sheet).toBeHidden();
	await expect(chip(page)).toHaveText(/Möten/);
	await stopButton(page).click();
	await expect(startButton(page)).toBeVisible();

	await expect.poll(async () => (await entriesOnServer(request, user)).length).toBe(2);
	const [first, second] = (await entriesOnServer(request, user))
		.map((e) => ({ ...span(e), code: JSON.stringify(e.fields.subject) }))
		.sort((a, b) => a.start - b.start);
	expect(first!.end).toBe(second!.start);
	expect(first!.code).toContain('c1');
	expect(second!.code).toContain('c2');
	// The next start uses the latest code.
	await expect(chip(page)).toHaveText(/Möten/);
});

const MINUTE = 60_000;

/** A running timer seeded `minutes` ago, at a whole minute. */
const seedTimer = (request: APIRequestContext, user: string, minutes: number) => {
	const start = Math.floor((Date.now() - minutes * MINUTE) / MINUTE) * MINUTE;
	return seed(request, user, 'state/timer', {
		assignmentId: 'a1',
		subject: { kind: 'code', codeId: 'c1' },
		start: new Date(start),
		schemaVersion: 1,
		createdAt: new Date(),
		updatedAt: new Date()
	}).then(() => start);
};

test('a change of code from an earlier time splits the timer there (issue 117)', async ({
	page,
	request
}) => {
	const user = uid('byte-tidigare');
	await seedAssignment(request, user, ['Utveckling', 'Möten']);
	const start = await seedTimer(request, user, 30);
	const from = start + 10 * MINUTE;
	await signIn(page, user);

	await expect(stopButton(page)).toBeVisible();
	await chip(page).click();
	const sheet = page.getByRole('dialog', { name: 'Välj tidkod' });
	await pickTime(page, sheet, 'Från', clockOf(from));
	await sheet.getByRole('button', { name: /^Möten/ }).click();
	await expect(chip(page)).toHaveText(/Möten/);

	await expect.poll(async () => (await entriesOnServer(request, user)).length).toBe(1);
	const [entry] = await entriesOnServer(request, user);
	expect(span(entry!)).toEqual({ start, end: from });
	await expect
		.poll(async () => {
			const timer = (await stored(request, user, 'state')).find((d) => d.id === 'timer');
			return timer && millis(timer.fields.start);
		})
		.toBe(from);
});

test('after a stop the end is changed from the notice (issue 117)', async ({ page, request }) => {
	const user = uid('sluttid');
	await seedAssignment(request, user, ['Utveckling']);
	const start = await seedTimer(request, user, 40);
	const end = start + 20 * MINUTE;
	await signIn(page, user);

	await stopButton(page).click();
	await page.getByRole('button', { name: 'Ändra sluttid' }).click();
	const sheet = page.getByRole('dialog', { name: 'Ändra intervall' });
	await pickTime(page, sheet, 'Slut', clockOf(end));
	await sheet.getByRole('button', { name: 'Spara' }).click();
	await expect(sheet).toBeHidden();
	await expect(page.getByText(`${clockOf(start)}–${clockOf(end)}`)).toBeVisible();

	await expect
		.poll(async () => (await entriesOnServer(request, user)).map((e) => span(e).end))
		.toEqual([end]);
});

// Two browser contexts, as two devices: two tabs share Firestore's cache, where a timer started
// in one tab can show in the other before the server has it and then vanish for a moment.
test('a start on one device shows on the other', async ({ page, browser, request }) => {
	const user = uid('synk');
	await seedAssignment(request, user, ['Utveckling']);
	await signIn(page, user);
	const device = await browser.newContext({ baseURL: test.info().project.use.baseURL });
	const other = await device.newPage();
	await signIn(other, user);
	await expect(startButton(other)).toBeVisible();

	await startButton(page).click();
	await expect(stopButton(other)).toBeVisible({ timeout: 5_000 });
	await stopButton(other).click();
	await expect(startButton(page)).toBeVisible({ timeout: 5_000 });
	await device.close();
});

// Issue 78: a later start than the seeded one, so that it is never after now, also over midnight.
test('the start of a running timer moves on both devices', async ({ page, browser, request }) => {
	const user = uid('starttid');
	await seedAssignment(request, user, ['Utveckling']);
	const seeded = Date.now() - 10 * 60_000;
	await seed(request, user, 'state/timer', {
		assignmentId: 'a1',
		subject: { kind: 'code', codeId: 'c1' },
		start: new Date(seeded),
		schemaVersion: 1,
		createdAt: new Date(),
		updatedAt: new Date()
	});
	await signIn(page, user);
	await waitOnline(page);
	const device = await browser.newContext({ baseURL: test.info().project.use.baseURL });
	const other = await device.newPage();
	await signIn(other, user);
	await expect(other.getByText(`${clockOf(seeded)}–`)).toBeVisible();

	const moved = clockOf(seeded + 5 * 60_000);
	await page.getByRole('button', { name: new RegExp(`^${clockOf(seeded)}–`) }).click();
	const dialog = page.getByRole('alertdialog', { name: 'Ändra starttid' });
	await turnWheels(dialog, moved, { hourName: 'Starttid, timme', minuteName: 'Starttid, minut' });
	await dialog.getByRole('button', { name: `Spara ${moved}` }).click();
	await expect(dialog).toBeHidden();

	await expect(page.getByText(`${moved}–`)).toBeVisible();
	await expect(other.getByText(`${moved}–`)).toBeVisible({ timeout: 5_000 });
	const [timer] = await stored(request, user, 'state');
	expect(clockOf(millis(timer!.fields.start))).toBe(moved);
	expect(await entriesOnServer(request, user)).toHaveLength(0);
	await device.close();
});

test('start and stop offline reach Firestore once online', async ({ page, context, request }) => {
	const user = uid('offline');
	await seedAssignment(request, user, ['Utveckling']);
	await signIn(page, user);
	await waitOnline(page);
	await expect(startButton(page)).toBeVisible();

	await context.setOffline(true);
	await expect(page.getByText('Ingen anslutning')).toBeVisible();
	await startButton(page).click();
	await expect(stopButton(page)).toBeVisible();
	await stopButton(page).click();
	await expect(startButton(page)).toBeVisible();
	expect(await entriesOnServer(request, user)).toHaveLength(0);

	await context.setOffline(false);
	await expect
		.poll(async () => (await entriesOnServer(request, user)).length, { timeout: 15_000 })
		.toBe(1);
	expect(await stored(request, user, 'state')).toHaveLength(0);
});

test('offline the timer cannot be stopped into a sent week', async ({ page, context, request }) => {
	const user = uid('last');
	await seedAssignment(request, user, ['Utveckling']);
	// This week and the week a few minutes on, so that a run just before Monday midnight holds.
	const weeks = new Set([Date.now(), Date.now() + 5 * 60_000].map((t) => isoWeekOf(dateOf(t))));
	for (const week of weeks) {
		await seed(request, user, `reports/a1_r1_${week}`, {
			assignmentId: 'a1',
			receiverId: 'r1',
			week,
			status: 'sent',
			mode: 'fillNorm',
			lines: [],
			snapshot: null,
			lastChangeId: null
		});
	}
	await signIn(page, user);
	await waitOnline(page);
	await startButton(page).click();
	await expect(stopButton(page)).toBeVisible();

	await context.setOffline(true);
	await expect(page.getByText('Ingen anslutning')).toBeVisible();
	await stopButton(page).click();
	await expect(page.getByText('Tiden är skickad')).toBeVisible();
	await expect(stopButton(page)).toBeVisible();

	// Online the stop goes through, with a log entry since the week is sent.
	await context.setOffline(false);
	await waitOnline(page);
	await stopButton(page).click();
	await expect(startButton(page)).toBeVisible();
	await expect.poll(async () => (await entriesOnServer(request, user)).length).toBe(1);
	await expect.poll(async () => (await stored(request, user, 'changeLog')).length).toBe(1);
});

test('an errand starts with one press, shows on both devices, gets an end and comes back (issues 95 and 115)', async ({
	page,
	browser,
	request
}) => {
	// Ärende starts at once at any time of day; Lunch does so only 10:30–14:00, which a test that
	// runs at any hour cannot rely on (the sheet outside lunchtime is tested in Vitest).
	const user = uid('paus');
	await seedAssignment(request, user, ['Utveckling']);
	const seeded = Date.now() - 30 * 60_000;
	await seed(request, user, 'state/timer', {
		assignmentId: 'a1',
		subject: { kind: 'code', codeId: 'c1' },
		start: new Date(seeded),
		schemaVersion: 1,
		createdAt: new Date(),
		updatedAt: new Date()
	});
	await signIn(page, user);
	await waitOnline(page);
	const device = await browser.newContext({ baseURL: test.info().project.use.baseURL });
	const other = await device.newPage();
	await signIn(other, user);
	await expect(other.getByText(`${clockOf(seeded)}–`)).toBeVisible();

	await page.getByRole('button', { name: 'Ärende', exact: true }).click();
	await expect(page.getByRole('dialog')).toBeHidden();
	await expect(page.getByText(/^Ärende sedan \d\d:\d\d$/)).toBeVisible();
	await expect(other.getByText(/^Ärende sedan \d\d:\d\d$/)).toBeVisible({ timeout: 5_000 });
	await expect.poll(async () => (await entriesOnServer(request, user)).length).toBe(1);
	const [entry] = await entriesOnServer(request, user);
	expect(entry!.id).toBe(`timer-${seeded}`);
	expect(span(entry!).start).toBe(seeded);
	// An open pause has no post until it ends, and no day is marked (ADR 0022).
	expect(await stored(request, user, 'breaks')).toEqual([]);
	expect(await stored(request, user, 'pauses')).toEqual([]);
	const [open] = await stored(request, user, 'state');
	expect(millis(open!.fields.pausedSince)).toBe(span(entry!).end);
	expect(open!.fields.pauseKind).toEqual({ stringValue: 'errand' });

	// An end of 30 minutes: the timer then runs by itself.
	await page.getByRole('button', { name: 'Ändra pausen' }).click();
	const sheet = page.getByRole('dialog', { name: 'Ändra pausen' });
	await sheet.getByRole('radio', { name: '30 min' }).click();
	await sheet.getByRole('button', { name: 'Spara' }).click();
	await expect(sheet).toBeHidden();
	await expect(page.getByText(/^Paus till \d\d:\d\d$/)).toBeVisible();
	await expect(other.getByText(/^Paus till \d\d:\d\d$/)).toBeVisible({ timeout: 5_000 });
	await expect
		.poll(async () => {
			const [timer] = await stored(request, user, 'state');
			return millis(timer!.fields.start) - span(entry!).end;
		})
		.toBe(30 * 60_000);
	// With an end it is a pause of its own, named by its start, with its kind.
	await expect
		.poll(async () => (await stored(request, user, 'breaks')).map((b) => b.id))
		.toEqual([`timer-${span(entry!).end}`]);
	const [pause] = await stored(request, user, 'breaks');
	expect(pause!.fields.kind).toEqual({ stringValue: 'errand' });

	await page.getByRole('button', { name: 'Tillbaka nu' }).click();
	await expect(page.getByText('Pågår')).toBeVisible();
	await expect(other.getByText('Pågår')).toBeVisible({ timeout: 5_000 });
	// Back now ends the pause where the timer starts again.
	await expect
		.poll(async () => {
			const [timer] = await stored(request, user, 'state');
			const [ended] = await stored(request, user, 'breaks');
			return millis(ended!.fields.end) === millis(timer!.fields.start);
		})
		.toBe(true);
	await stopButton(page).click();
	await expect(startButton(page)).toBeVisible();
	await expect.poll(async () => (await entriesOnServer(request, user)).length).toBe(2);
	await device.close();
});

test('deleting the open pause lets the timer run on from its start (issue 115)', async ({
	page,
	request
}) => {
	const user = uid('radera-paus');
	await seedAssignment(request, user, ['Utveckling']);
	const seeded = Date.now() - 40 * 60_000;
	await seed(request, user, 'state/timer', {
		assignmentId: 'a1',
		subject: { kind: 'code', codeId: 'c1' },
		start: new Date(seeded),
		schemaVersion: 1,
		createdAt: new Date(),
		updatedAt: new Date()
	});
	await signIn(page, user);
	await waitOnline(page);
	await page.getByRole('button', { name: 'Ärende', exact: true }).click();
	await expect(page.getByText(/^Ärende sedan/)).toBeVisible();
	await expect.poll(async () => (await entriesOnServer(request, user)).length).toBe(1);

	// The pause's row opens the same sheet.
	await page
		.getByRole('button', { name: /Ärende/ })
		.filter({ hasText: 'Pågår' })
		.click();
	const sheet = page.getByRole('dialog', { name: 'Ändra pausen' });
	await sheet.getByRole('button', { name: 'Radera pausen' }).click();
	await expect(sheet).toBeHidden();
	// It asks first, as a swipe does.
	await page
		.getByRole('alertdialog', { name: 'Radera pausen?' })
		.getByRole('button', { name: 'Radera' })
		.click();
	await expect(page.getByText('Pågår')).toBeVisible();
	await expect(page.getByText(`${clockOf(seeded)}–`)).toBeVisible();
	await expect.poll(async () => (await entriesOnServer(request, user)).length).toBe(0);
	const [timer] = await stored(request, user, 'state');
	expect(millis(timer!.fields.start)).toBe(seeded);
	expect(timer!.fields.pausedSince).toEqual({ nullValue: null });
});

test('Gå hem sjuk fills the day to the norm, and Ångra lets the timer run on (issue 187)', async ({
	page,
	request
}) => {
	const user = uid('sjuk');
	await seedAssignment(request, user, ['Utveckling']);
	// A workday in the past, so that the day has a norm whenever the test runs.
	await page.clock.setFixedTime(new Date('2026-11-25T10:00:00Z'));
	await seed(request, user, 'state/timer', {
		assignmentId: 'a1',
		subject: { kind: 'code', codeId: 'c1' },
		start: new Date('2026-11-25T07:00:00Z'),
		schemaVersion: 1,
		createdAt: new Date(),
		updatedAt: new Date()
	});
	await signIn(page, user);
	const goHome = page.getByRole('button', { name: 'Gå hem sjuk' });
	await goHome.click();
	await expect(page.getByText('Timern stoppad, 5 h sjuk')).toBeVisible();
	await expect(page.getByText('8 h av 8 h idag')).toBeVisible();
	await expect.poll(async () => (await entriesOnServer(request, user)).length).toBe(2);

	await page.getByRole('button', { name: 'Ångra' }).click();
	await expect(page.getByText('Pågår')).toBeVisible();
	await expect.poll(async () => (await entriesOnServer(request, user)).length).toBe(0);

	// Again, and the hours are changed from the row.
	await goHome.click();
	await page.getByRole('button', { name: /Resten av dagen/ }).click();
	const sheet = page.getByRole('dialog', { name: 'Ändra intervall' });
	await expect(sheet.getByLabel('Sjuktid, timmar och minuter')).toHaveValue('05:00');
	await pickTime(page, sheet, 'Sjuktid, timmar och minuter', '04:00');
	await sheet.getByRole('button', { name: 'Spara' }).click();
	await expect(page.getByText('7 h av 8 h idag')).toBeVisible();
});
