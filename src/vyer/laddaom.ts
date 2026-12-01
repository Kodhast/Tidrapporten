/** How long "Ladda om" waits for the new worker before it reloads anyway. */
export const RELOAD_TIMEOUT_MS = 5000;

/**
 * Reload to the new version. A plain reload would be answered by the worker's old cache, so the worker
 * is updated first and the reload waits for the new one to take over (src/sw.ts skips waiting and
 * claims the page, which fires `controllerchange`); after RELOAD_TIMEOUT_MS it reloads anyway.
 */
export async function reloadApp(reload: () => void = () => location.reload()): Promise<void> {
	const container = typeof navigator === 'undefined' ? undefined : navigator.serviceWorker;
	try {
		const registration = await container?.getRegistration();
		if (container && registration) {
			let changed: () => void = () => {};
			const taken = new Promise<void>((resolve) => {
				changed = resolve;
				container.addEventListener('controllerchange', changed, { once: true });
			});
			await registration.update();
			// Nothing new installing or waiting: the cache is already the newest one.
			if (registration.installing || registration.waiting) {
				await Promise.race([
					taken,
					new Promise<void>((resolve) => setTimeout(resolve, RELOAD_TIMEOUT_MS))
				]);
			}
			container.removeEventListener('controllerchange', changed);
		}
	} catch {
		// No worker support or the update failed (offline): reload as before.
	}
	reload();
}
