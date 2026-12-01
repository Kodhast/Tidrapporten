// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RELOAD_TIMEOUT_MS, reloadApp } from './laddaom';

type Registration = {
	installing: object | null;
	waiting: object | null;
	update: () => Promise<void>;
};

function stubWorker(registration: Registration | undefined) {
	const target = new EventTarget();
	vi.stubGlobal('navigator', {
		serviceWorker: {
			getRegistration: async () => registration,
			addEventListener: target.addEventListener.bind(target),
			removeEventListener: target.removeEventListener.bind(target)
		}
	});
	return target;
}

describe('reloadApp', () => {
	beforeEach(() => vi.useFakeTimers());
	afterEach(() => {
		vi.useRealTimers();
		vi.unstubAllGlobals();
	});

	it('reloads at once without a service worker', async () => {
		vi.stubGlobal('navigator', {});
		const reload = vi.fn();
		await reloadApp(reload);
		expect(reload).toHaveBeenCalledOnce();
	});

	it('updates the worker and reloads when nothing new is installing', async () => {
		const update = vi.fn(async () => {});
		stubWorker({ installing: null, waiting: null, update });
		const reload = vi.fn();
		await reloadApp(reload);
		expect(update).toHaveBeenCalledOnce();
		expect(reload).toHaveBeenCalledOnce();
	});

	it('waits for controllerchange when a new worker is installing', async () => {
		const target = stubWorker({ installing: {}, waiting: null, update: async () => {} });
		const reload = vi.fn();
		const done = reloadApp(reload);
		await vi.advanceTimersByTimeAsync(1000);
		expect(reload).not.toHaveBeenCalled();
		target.dispatchEvent(new Event('controllerchange'));
		await done;
		expect(reload).toHaveBeenCalledOnce();
	});

	it('reloads after the time limit when the new worker never takes over', async () => {
		stubWorker({ installing: {}, waiting: null, update: async () => {} });
		const reload = vi.fn();
		const done = reloadApp(reload);
		await vi.advanceTimersByTimeAsync(RELOAD_TIMEOUT_MS - 1);
		expect(reload).not.toHaveBeenCalled();
		await vi.advanceTimersByTimeAsync(1);
		await done;
		expect(reload).toHaveBeenCalledOnce();
	});

	it('reloads when the update fails', async () => {
		stubWorker({
			installing: null,
			waiting: null,
			update: async () => {
				throw new Error('offline');
			}
		});
		const reload = vi.fn();
		await reloadApp(reload);
		expect(reload).toHaveBeenCalledOnce();
	});
});
