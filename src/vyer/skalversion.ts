// The Android shell on Om and in the snackbar (issue 177).
import { useEffect, useState } from 'react';
import { compareVersions, latestShell, shellVersion } from '../firebase/skal';

export interface ShellInfo {
	/** The shell's version, or OLDER for one older than 0.4.0. */
	readonly version: string;
	/** A newer shell on GitHub, null when there is none or GitHub did not answer. */
	readonly update: string | null;
}

/**
 * The shell this browser runs in, with a newer release when there is one. GitHub is asked once,
 * and only when a shell has been seen, so a computer never asks.
 */
export function useShellInfo(storage: Pick<Storage, 'getItem'>, fetcher: typeof fetch) {
	const [version] = useState(() => shellVersion(storage));
	const [update, setUpdate] = useState<string | null>(null);
	useEffect(() => {
		if (version === null) return;
		let current = true;
		void latestShell(fetcher).then((latest) => {
			if (current && latest !== null && compareVersions(version, latest) < 0) setUpdate(latest);
		});
		return () => {
			current = false;
		};
	}, [version, fetcher]);
	return version === null ? null : ({ version, update } satisfies ShellInfo);
}
