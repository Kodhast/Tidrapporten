// The Android shell's version (issue 177). The web app and the shell are released apart, and the
// timer notice needs a shell of its own version or later, so Om shows both and the app says when a
// newer shell is out. From 0.4.0 the shell opens the app with `?skal=<version>`; an older shell
// sends nothing, but a Trusted Web Activity opens the page with the shell's package as referrer,
// so the web app still knows it runs in one. The latest shell is asked of GitHub's releases.

const PARAM = 'skal';
const KEY = 'tidrapporten.skal';
/** A shell older than 0.4.0, which does not say its version. */
export const OLDER = 'äldre';
const VERSION = /^\d{1,4}\.\d{1,4}\.\d{1,4}$/;
// The drift shell is se.kodhast.tidrapporten, the test one se.kodhast.tidrapporten.test.
const REFERRER = /^android-app:\/\/se\.kodhast\.tidrapporten(\.test)?\/?$/;
const RELEASES = 'https://api.github.com/repos/Kodhast/Tidrapporten/releases?per_page=30';
const TAG = /^android-v(\d{1,4}\.\d{1,4}\.\d{1,4})$/;

type Storage = Pick<globalThis.Storage, 'getItem' | 'setItem'>;

const save = (storage: Storage, version: string) => {
	try {
		storage.setItem(KEY, version);
	} catch {
		// Storage refused: the shell says it again at its next start.
	}
};

/** The shell's version as last seen in this browser, OLDER, or null when no shell was seen. */
export function shellVersion(storage: Pick<Storage, 'getItem'>): string | null {
	try {
		const value = storage.getItem(KEY);
		return value === OLDER || (value !== null && VERSION.test(value)) ? value : null;
	} catch {
		return null;
	}
}

/**
 * Takes the shell's version out of the address, keeping the other parameters (the shortcut's
 * `gor`), and keeps it in the browser. Without it, a page opened by an older shell is marked so,
 * unless a version is already known.
 */
export function takeShellVersion(
	location: Pick<Location, 'hash' | 'pathname' | 'search'>,
	history: Pick<History, 'replaceState'>,
	storage: Storage,
	referrer: string
): void {
	const params = new URLSearchParams(location.search);
	if (params.has(PARAM)) {
		const version = params.get(PARAM) ?? '';
		params.delete(PARAM);
		const search = params.size > 0 ? `?${params.toString()}` : '';
		history.replaceState(null, '', location.pathname + search + location.hash);
		if (VERSION.test(version)) save(storage, version);
		return;
	}
	if (REFERRER.test(referrer) && shellVersion(storage) === null) save(storage, OLDER);
}

/** Negative when a is older than b; OLDER is older than every version. */
export function compareVersions(a: string, b: string): number {
	if (a === b) return 0;
	if (a === OLDER) return -1;
	if (b === OLDER) return 1;
	const x = a.split('.').map(Number);
	const y = b.split('.').map(Number);
	for (let i = 0; i < 3; i++) {
		const diff = (x[i] ?? 0) - (y[i] ?? 0);
		if (diff !== 0) return diff;
	}
	return 0;
}

interface Release {
	tag_name?: unknown;
	draft?: unknown;
	prerelease?: unknown;
}

/** The newest released shell on GitHub, or null when GitHub does not answer or has none. */
export async function latestShell(fetcher: typeof fetch): Promise<string | null> {
	try {
		const response = await fetcher(RELEASES, {
			headers: { Accept: 'application/vnd.github+json' }
		});
		if (!response.ok) return null;
		const releases = (await response.json()) as unknown;
		if (!Array.isArray(releases)) return null;
		let latest: string | null = null;
		for (const release of releases as Release[]) {
			if (release.draft === true || release.prerelease === true) continue;
			const version =
				typeof release.tag_name === 'string' ? TAG.exec(release.tag_name)?.[1] : undefined;
			if (version && (latest === null || compareVersions(version, latest) > 0)) latest = version;
		}
		return latest;
	} catch {
		return null;
	}
}

/** The page of a shell release, with its APKs. */
export const shellReleaseUrl = (version: string) =>
	`https://github.com/Kodhast/Tidrapporten/releases/tag/android-v${version}`;
