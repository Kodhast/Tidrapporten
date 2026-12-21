import { describe, expect, it, vi } from 'vitest';
import { androidDevice, parsePairing, savePendingPairing, takePairing } from './android.ts';

const saveDevice = vi.hoisted(() => vi.fn<(...args: unknown[]) => Promise<void>>());
vi.mock('../data/paminnelser.ts', () => ({ saveDevice }));

const TOKEN = 'fA1b-C_2:APA91bH-x_y';

const memoryStorage = (initial: Record<string, string> = {}) => {
	const items = new Map(Object.entries(initial));
	return {
		items,
		getItem: (key: string) => items.get(key) ?? null,
		setItem: (key: string, value: string) => void items.set(key, value),
		removeItem: (key: string) => void items.delete(key)
	};
};

const at = (hash: string, search = '') => ({ hash, pathname: '/', search });

describe('parsePairing', () => {
	it('reads the install id and the token', () => {
		expect(parsePairing(`#android=3f2a-9c.${TOKEN}`)).toEqual({
			installId: '3f2a-9c',
			token: TOKEN
		});
	});

	it.each([
		['another fragment', '#vecka/2026-W52'],
		['no dot', `#android=${TOKEN}`],
		['an empty id', `#android=.${TOKEN}`],
		['an empty token', '#android=3f2a.'],
		['a dot in the token', '#android=3f2a.abc.def'],
		['markup in the id', `#android=<b>.${TOKEN}`],
		['a token over 4096 characters', `#android=3f2a.${'a'.repeat(4097)}`]
	])('refuses %s', (_, hash) => {
		expect(parsePairing(hash)).toBeNull();
	});
});

describe('takePairing', () => {
	it('keeps the pairing and leaves a clean address with the shortcut still in it', () => {
		const history = { replaceState: vi.fn() };
		const storage = memoryStorage();
		takePairing(at(`#android=a1.${TOKEN}`, '?gor=starta'), history, storage);
		expect(history.replaceState).toHaveBeenCalledWith(null, '', '/?gor=starta');
		expect(JSON.parse(storage.items.get('tidrapporten.android')!)).toEqual({
			installId: 'a1',
			token: TOKEN
		});
	});

	it('removes a malformed pairing from the address without keeping it', () => {
		const history = { replaceState: vi.fn() };
		const storage = memoryStorage();
		takePairing(at('#android=nonsens'), history, storage);
		expect(history.replaceState).toHaveBeenCalledWith(null, '', '/');
		expect(storage.items.size).toBe(0);
	});

	it('leaves other fragments alone', () => {
		const history = { replaceState: vi.fn() };
		takePairing(at('#vecka/2026-W52'), history, memoryStorage());
		expect(history.replaceState).not.toHaveBeenCalled();
	});

	it('goes on when the browser refuses to store', () => {
		const history = { replaceState: vi.fn() };
		const storage = {
			...memoryStorage(),
			setItem: () => {
				throw new Error('QuotaExceededError');
			}
		};
		expect(() => takePairing(at(`#android=a1.${TOKEN}`), history, storage)).not.toThrow();
		expect(history.replaceState).toHaveBeenCalled();
	});
});

describe('savePendingPairing', () => {
	const kept = () =>
		memoryStorage({ 'tidrapporten.android': JSON.stringify({ installId: 'a1', token: TOKEN }) });

	it('saves the kept pairing as an Android device and forgets it', async () => {
		saveDevice.mockReset().mockResolvedValue();
		const storage = kept();
		await savePendingPairing({} as never, 'u1', storage);
		expect(saveDevice).toHaveBeenCalledWith({}, 'u1', {
			id: 'android-a1',
			fcmToken: TOKEN,
			label: 'Android-appen',
			kind: 'android'
		});
		expect(storage.items.size).toBe(0);
	});

	it('keeps the pairing when the save fails (offline)', async () => {
		saveDevice.mockReset().mockRejectedValue(new Error('unavailable'));
		const storage = kept();
		await expect(savePendingPairing({} as never, 'u1', storage)).rejects.toThrow();
		expect(storage.items.size).toBe(1);
	});

	it('does nothing without a pairing, and drops one that cannot be read', async () => {
		saveDevice.mockReset();
		await savePendingPairing({} as never, 'u1', memoryStorage());
		const storage = memoryStorage({ 'tidrapporten.android': '{trasig' });
		await savePendingPairing({} as never, 'u1', storage);
		expect(saveDevice).not.toHaveBeenCalled();
		expect(storage.items.size).toBe(0);
	});
});

it('gives one device per installation', () => {
	expect(androidDevice({ installId: 'b2', token: TOKEN }).id).toBe('android-b2');
});
