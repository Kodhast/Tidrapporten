// The Android shell's version (issue 177): out of the address, kept, compared and asked of GitHub.
import { describe, expect, it, vi } from 'vitest';
import { OLDER, compareVersions, latestShell, shellVersion, takeShellVersion } from './skal';

const store = (initial: Record<string, string> = {}) => {
	const items = new Map(Object.entries(initial));
	return {
		items,
		getItem: (key: string) => items.get(key) ?? null,
		setItem: (key: string, value: string) => void items.set(key, value)
	};
};

const take = (search: string, referrer = '', storage = store(), hash = '') => {
	const replaceState = vi.fn();
	takeShellVersion({ pathname: '/', search, hash }, { replaceState }, storage, referrer);
	return { storage, replaceState };
};

describe('takeShellVersion', () => {
	it('keeps the version and takes it out of the address', () => {
		const { storage, replaceState } = take('?skal=0.4.0');
		expect(shellVersion(storage)).toBe('0.4.0');
		expect(replaceState).toHaveBeenCalledWith(null, '', '/');
	});

	it('keeps the shortcut and the fragment', () => {
		const { storage, replaceState } = take('?gor=lunch&skal=0.4.0', '', store(), '#android=a.b');
		expect(shellVersion(storage)).toBe('0.4.0');
		expect(replaceState).toHaveBeenCalledWith(null, '', '/?gor=lunch#android=a.b');
	});

	it('removes a malformed version without keeping it', () => {
		const { storage, replaceState } = take('?skal=0.4');
		expect(shellVersion(storage)).toBeNull();
		expect(replaceState).toHaveBeenCalledOnce();
	});

	it('a newer shell replaces what was kept', () => {
		const { storage } = take('?skal=0.5.0', '', store({ 'tidrapporten.skal': OLDER }));
		expect(shellVersion(storage)).toBe('0.5.0');
	});

	it('marks a page opened by an older shell, drift or test', () => {
		expect(shellVersion(take('', 'android-app://se.kodhast.tidrapporten/').storage)).toBe(OLDER);
		expect(shellVersion(take('', 'android-app://se.kodhast.tidrapporten.test').storage)).toBe(
			OLDER
		);
	});

	it('keeps a known version when the referrer comes without one', () => {
		const storage = store({ 'tidrapporten.skal': '0.4.0' });
		take('', 'android-app://se.kodhast.tidrapporten/', storage);
		expect(shellVersion(storage)).toBe('0.4.0');
	});

	it('does nothing in a browser', () => {
		const { storage, replaceState } = take('?gor=starta', 'https://www.google.com/');
		expect(storage.items.size).toBe(0);
		expect(replaceState).not.toHaveBeenCalled();
		expect(shellVersion(take('', 'android-app://com.example.app/').storage)).toBeNull();
	});

	it('reads nothing from a storage that refuses or holds something else', () => {
		expect(shellVersion(store({ 'tidrapporten.skal': 'x' }))).toBeNull();
		expect(
			shellVersion({
				getItem: () => {
					throw new Error('blocked');
				}
			})
		).toBeNull();
	});
});

describe('compareVersions', () => {
	it('compares part by part, with an older shell before every version', () => {
		expect(compareVersions('0.3.1', '0.4.0')).toBeLessThan(0);
		expect(compareVersions('0.10.0', '0.9.9')).toBeGreaterThan(0);
		expect(compareVersions('1.0.0', '1.0.0')).toBe(0);
		expect(compareVersions(OLDER, '0.1.0')).toBeLessThan(0);
		expect(compareVersions('0.1.0', OLDER)).toBeGreaterThan(0);
	});
});

describe('latestShell', () => {
	const answer = (body: unknown, ok = true) =>
		vi.fn(async () => ({ ok, json: async () => body }) as Response);

	it('gives the newest released shell, past web releases, drafts and pre-releases', async () => {
		const fetcher = answer([
			{ tag_name: 'v2.4.0' },
			{ tag_name: 'android-v0.9.0', draft: true },
			{ tag_name: 'android-v0.8.0', prerelease: true },
			{ tag_name: 'android-v0.3.1' },
			{ tag_name: 'android-v0.4.0' },
			{ tag_name: 'android-v0.10.0-rc' }
		]);
		expect(await latestShell(fetcher)).toBe('0.4.0');
		expect(fetcher).toHaveBeenCalledOnce();
	});

	it('gives null when GitHub refuses, fails or answers something else', async () => {
		expect(await latestShell(answer({ message: 'rate limit' }, false))).toBeNull();
		expect(await latestShell(answer({ message: 'x' }))).toBeNull();
		expect(await latestShell(answer([{ tag_name: 'v2.4.0' }]))).toBeNull();
		const failing = vi.fn(async () => {
			throw new TypeError('offline');
		});
		expect(await latestShell(failing)).toBeNull();
	});
});
