import { expect, test } from '@playwright/test';

// The Android shell opens without an address bar only if this file is served as JSON and not
// as the app's index.html (decision 0023, issue 129). Pages serves public/ the same way as the
// preview server; the real address is checked with curl after the merge.

test('assetlinks.json is served as JSON', async ({ request }) => {
	const response = await request.get('/.well-known/assetlinks.json');
	expect(response.status()).toBe(200);
	expect(response.headers()['content-type']).toContain('application/json');
	const statements = (await response.json()) as { target: { package_name: string } }[];
	expect(statements.map((statement) => statement.target.package_name)).toEqual([
		'se.kodhast.tidrapporten',
		'se.kodhast.tidrapporten.test'
	]);
});
