import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import assetLinks from '../public/.well-known/assetlinks.json' with { type: 'json' };
import { appShortcuts } from '../vite.config.ts';

// The Android shell around the PWA (decision 0023, issue 129). Each flavour is one app bound to one
// address; assetlinks.json is the address's half of that bond. Read as text: the shell has no
// JavaScript, and Gradle is not run by `npm run verify`.
const read = (file: string): string => readFileSync(`android/app/${file}`, 'utf8');

const flavours = [
	{ name: 'drift', host: 'tid.kodhast.com', pkg: 'se.kodhast.tidrapporten' },
	{ name: 'prov', host: 'test.tid.kodhast.com', pkg: 'se.kodhast.tidrapporten.test' }
];

const gradle = read('build.gradle.kts');
/** The block of a flavour in build.gradle.kts, up to its closing brace. */
const flavourBlock = (name: string): string =>
	gradle.match(new RegExp(`create\\("${name}"\\) \\{([^}]*)\\}`))?.[1] ?? '';

const FINGERPRINT = /^([0-9A-F]{2}:){31}[0-9A-F]{2}$/;

describe('the Android shell', () => {
	it.each(flavours)('$name opens its own address under its own package', ({ name, host, pkg }) => {
		const block = flavourBlock(name);
		expect(block).toContain(`manifestPlaceholders["host"] = "${host}"`);
		const suffix = pkg.slice('se.kodhast.tidrapporten'.length);
		if (suffix) expect(block).toContain(`applicationIdSuffix = "${suffix}"`);
		else expect(block).not.toContain('applicationIdSuffix');
		expect(gradle).toContain('applicationId = "se.kodhast.tidrapporten"');
		const statements = read(`src/${name}/res/values/strings.xml`);
		expect(statements).toContain(`\\"site\\": \\"https://${host}\\"`);
	});

	it.each(flavours)('$name has the web manifest’s shortcuts', ({ name, host, pkg }) => {
		const xml = read(`src/${name}/res/xml/shortcuts.xml`);
		const labels = read('src/main/res/values/strings.xml');
		const shortcuts = [...xml.matchAll(/<shortcut\b([\s\S]*?)<\/shortcut>/g)].map(([, body]) => {
			const label = body!.match(/shortcutShortLabel="@string\/(\w+)"/)![1];
			return {
				name: labels.match(new RegExp(`<string name="${label}">([^<]*)</string>`))![1],
				url: body!.match(/android:data="([^"]*)"/)![1]!.replace(`https://${host}`, ''),
				target: body!.match(/android:targetPackage="([^"]*)"/)![1],
				// A static shortcut clears the app's task; the library's trampoline keeps a running
				// app open instead (android-browser-helper 2.8.0).
				activity: body!.match(/android:targetClass="([^"]*)"/)![1]
			};
		});
		expect(shortcuts.map(({ name, url }) => ({ name, url }))).toEqual(appShortcuts);
		for (const shortcut of shortcuts) {
			expect(shortcut.target).toBe(pkg);
			expect(shortcut.activity).toBe(
				'com.google.androidbrowserhelper.trusted.ShortcutTrampolineActivity'
			);
		}
	});
});

describe('assetlinks.json', () => {
	it('binds exactly the two packages, each with the same well-formed fingerprints', () => {
		expect(assetLinks.map((link) => link.target.package_name).sort()).toEqual(
			flavours.map((flavour) => flavour.pkg).sort()
		);
		for (const link of assetLinks) {
			expect(link.relation).toEqual(['delegate_permission/common.handle_all_urls']);
			expect(link.target.namespace).toBe('android_app');
			expect(link.target.sha256_cert_fingerprints.length).toBeGreaterThan(0);
			for (const print of link.target.sha256_cert_fingerprints) expect(print).toMatch(FINGERPRINT);
			expect(link.target.sha256_cert_fingerprints).toEqual(
				assetLinks[0]!.target.sha256_cert_fingerprints
			);
		}
	});
});

describe('notification icon', () => {
	// Chrome reads the icon with BitmapFactory, which returns nothing for a vector, and then shows
	// its own icon (found on the phone, 2026-12-21). So it is a PNG at every density, light and dark.
	it('is a bitmap at every density, in light and dark, and never a vector', () => {
		expect(existsSync('android/app/src/main/res/drawable/notification_icon.xml')).toBe(false);
		for (const night of ['', '-night'])
			for (const density of ['mdpi', 'hdpi', 'xhdpi', 'xxhdpi', 'xxxhdpi']) {
				const png = readFileSync(
					`android/app/src/main/res/drawable${night}-${density}/notification_icon.png`
				);
				expect(png.subarray(1, 4).toString()).toBe('PNG');
			}
	});
});

describe('Cloud Messaging (issue 169)', () => {
	// The client configuration of each Firebase project: the drift app talks to the project behind
	// tid.kodhast.com, the test app to the one behind test.tid.kodhast.com.
	it.each([
		{ name: 'drift', pkg: 'se.kodhast.tidrapporten', project: 'device-streaming-5b35f7b8' },
		{ name: 'prov', pkg: 'se.kodhast.tidrapporten.test', project: 'dagboken-497114' }
	])('$name has its own project’s google-services.json', ({ name, pkg, project }) => {
		const config = JSON.parse(read(`src/${name}/google-services.json`)) as {
			project_info: { project_id: string };
			client: { client_info: { android_client_info: { package_name: string } } }[];
		};
		expect(config.project_info.project_id).toBe(project);
		expect(config.client.map((c) => c.client_info.android_client_info.package_name)).toEqual([pkg]);
	});

	it('launches through the activity that hands the token to the web app', () => {
		const manifest = read('src/main/AndroidManifest.xml');
		expect(manifest).toContain('android:name=".PairingLauncherActivity"');
		// The timer notice's messages are drawn by the shell's own service (issue 169).
		expect(manifest).toContain('android:name=".TimerMessagingService"');
		expect(manifest).toContain('com.google.firebase.MESSAGING_EVENT');
		expect(manifest).not.toContain(
			'android:name="com.google.androidbrowserhelper.trusted.LauncherActivity"'
		);
	});
});
