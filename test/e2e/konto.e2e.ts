import { expect, test } from '@playwright/test';
import pkg from '../../package.json' with { type: 'json' };
import { signIn, uid } from './hjalp.ts';

// The account at the top right (issue 66): the avatar's menu, Inställningar from it, Om and Logga ut.

test('the avatar opens Kodhäst’s menu under it, which leads to the settings and back', async ({
	page
}) => {
	await signIn(page, uid('konto'));
	await expect(page.getByRole('link', { name: 'Inställningar' })).toHaveCount(0);
	const avatar = page.getByRole('button', { name: /^Konto och inställningar/ });
	await avatar.click();
	const menu = page.getByRole('menu', { name: 'Konto' });
	await expect(menu).toBeVisible();
	await expect(menu.getByRole('menuitem')).toHaveText([
		'Inställningar',
		'Om Tidrapporten',
		'Logga ut'
	]);
	// Anchored under the avatar and lined up with its end, without kh.js.
	const [a, m] = [await avatar.boundingBox(), await page.locator('.kh-menu').boundingBox()];
	expect(m!.y).toBeGreaterThanOrEqual(a!.y + a!.height - 1);
	expect(Math.abs(m!.x + m!.width - (a!.x + a!.width))).toBeLessThan(2);
	await page.keyboard.press('Escape');
	await expect(menu).toBeHidden();

	await avatar.click();
	await page.getByRole('menuitem', { name: 'Inställningar' }).click();
	await expect(page.getByRole('heading', { level: 1, name: 'Inställningar' })).toBeVisible();
	await expect(page.locator('kh-toolbar')).toHaveCount(0);
	await page.getByRole('button', { name: 'Tillbaka' }).click();
	await expect(page.getByRole('heading', { level: 1, name: 'Idag' })).toBeVisible();
});

test('Om Tidrapporten shows the version, and Logga ut asks first', async ({ page }) => {
	await signIn(page, uid('konto'));
	await expect(page.locator('.kh-header__version')).toHaveText(pkg.version);
	await page.getByRole('button', { name: /^Konto och inställningar/ }).click();
	await page.getByRole('menuitem', { name: 'Om Tidrapporten' }).click();
	await expect(page.getByText(`Version ${pkg.version}`)).toBeVisible();
	await page.getByRole('button', { name: 'Tillbaka' }).click();

	await page.getByRole('button', { name: /^Konto och inställningar/ }).click();
	await page.getByRole('menuitem', { name: 'Logga ut' }).click();
	const dialog = page.getByRole('alertdialog', { name: 'Logga ut?' });
	await dialog.getByRole('button', { name: 'Avbryt' }).click();
	await expect(page.getByRole('heading', { level: 1, name: 'Idag' })).toBeVisible();

	await page.getByRole('button', { name: /^Konto och inställningar/ }).click();
	await page.getByRole('menuitem', { name: 'Logga ut' }).click();
	await page.getByRole('alertdialog').getByRole('button', { name: 'Logga ut' }).click();
	await expect(page.getByRole('button', { name: 'Logga in' })).toBeVisible();
	await expect(page.getByRole('status')).toHaveText('Du är utloggad.');
});

test('the back arrow of Inställningar goes back to Veckan when that is where it was opened from', async ({
	page
}) => {
	await signIn(page, uid('konto-tillbaka'));
	await page.goto('/#/vecka');
	await expect(page.getByRole('heading', { level: 1, name: 'Veckan' })).toBeVisible();
	await page.getByRole('button', { name: /^Konto och inställningar/ }).click();
	await page.getByRole('menuitem', { name: 'Inställningar' }).click();
	await expect(page.getByRole('heading', { level: 1, name: 'Inställningar' })).toBeVisible();
	await page.getByRole('button', { name: 'Tillbaka' }).click();
	await expect(page.getByRole('heading', { level: 1, name: 'Veckan' })).toBeVisible();
});

test('a newer version reloads the app once by itself, then the snackbar, the menu and Om tell it', async ({
	page
}) => {
	// The new version answers only once signed in: a reload during the sign-in would replace the
	// page under testSignIn.
	let signedIn = () => {};
	const ready = new Promise<void>((resolve) => (signedIn = resolve));
	await page.route('**/version.json', async (route) => {
		await ready;
		await route.fulfill({ json: { version: '99.0.0' } });
	});
	await signIn(page, uid('konto'));
	signedIn();
	const snackbar = page.locator('.kh-snackbar');
	await expect(snackbar).toContainText('Ny version 99.0.0 finns');
	// The reload by itself (issue 128) happened, once: the made-up version cannot arrive.
	await expect
		.poll(() =>
			page
				.evaluate(
					() =>
						(performance.getEntriesByType('navigation' as never)[0] as unknown as { type: string })
							.type
				)
				// The reload itself replaces the page under the question.
				.catch(() => null)
		)
		.toBe('reload');
	expect(await page.evaluate(() => sessionStorage.getItem('tidrapporten.omladdad'))).toBe('99.0.0');
	await expect(snackbar).toContainText('Ny version 99.0.0 finns');
	// The toolbar comes with the signed-in view, which can be later than the snackbar after the reload.
	const toolbar = page.locator('kh-toolbar');
	await expect(toolbar).toBeVisible();
	// The signed-in view can mount the snackbar again just after the check above, and a box read
	// in between is null: the comparison is asked until both are laid out.
	await expect
		.poll(async () => {
			const [s, t] = [await snackbar.boundingBox(), await toolbar.boundingBox()];
			return s && t ? s.y + s.height <= t.y : null;
		})
		.toBe(true);
	await expect(page.locator('.kh-header__version')).toHaveAttribute('data-update', '');
	await page.getByRole('button', { name: /^Konto och inställningar/ }).click();
	await expect(page.getByRole('menuitem', { name: /Om Tidrapporten/ })).toContainText(
		'Ny version 99.0.0 finns'
	);
	await page.getByRole('menuitem', { name: /Om Tidrapporten/ }).click();
	await expect(page.getByRole('button', { name: 'Ladda om till 99.0.0' })).toBeVisible();
});

test('Om shows the Android shell, and a newer one is told and linked (issue 177)', async ({
	page
}) => {
	let asked = 0;
	await page.route('https://api.github.com/repos/Kodhast/Tidrapporten/releases**', (route) => {
		asked++;
		return route.fulfill({
			json: [{ tag_name: 'v9.0.0' }, { tag_name: 'android-v0.4.0' }, { tag_name: 'android-v0.3.1' }]
		});
	});
	await signIn(page, uid('skal'));
	// A computer has seen no shell and never asks GitHub.
	await page.getByRole('button', { name: /^Konto och inställningar/ }).click();
	await page.getByRole('menuitem', { name: 'Om Tidrapporten' }).click();
	await expect(page.getByText(`Version ${pkg.version}`)).toBeVisible();
	await expect(page.getByText('Android-appen')).toHaveCount(0);
	expect(asked).toBe(0);

	await page.goto('/?skal=0.3.1');
	await expect(page).toHaveURL(/\/$/);
	const snackbar = page.getByRole('status');
	await expect(snackbar).toHaveText(/Ny version av Android-appen finns/);
	await page.getByRole('button', { name: /^Konto och inställningar/ }).click();
	await page.getByRole('menuitem', { name: 'Om Tidrapporten' }).click();
	await expect(page.getByRole('link', { name: /Hämta Android-appen 0\.4\.0/ })).toHaveAttribute(
		'href',
		'https://github.com/Kodhast/Tidrapporten/releases/tag/android-v0.4.0'
	);
	await expect(page.getByText('Version 0.3.1')).toBeVisible();

	await page.goto('/?skal=0.4.0');
	await expect(page.getByRole('heading', { level: 1, name: 'Idag' })).toBeVisible();
	await page.getByRole('button', { name: /^Konto och inställningar/ }).click();
	await page.getByRole('menuitem', { name: 'Om Tidrapporten' }).click();
	await expect(page.getByText('Version 0.4.0')).toBeVisible();
	await expect(page.getByText('Ny version av Android-appen finns')).toHaveCount(0);
});
