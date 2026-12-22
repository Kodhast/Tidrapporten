// @vitest-environment jsdom
// The Android shell on Om and in the snackbar (issue 177).
import { cleanup, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { OLDER } from '../firebase/skal';
import { KontoProvider, NyVersion, type Konto } from './konto';
import { OmVy } from './om/OmVy';
import { useShellInfo, type ShellInfo } from './skalversion';

const releases = (...tags: string[]) =>
	vi.fn(
		async () => ({ ok: true, json: async () => tags.map((tag_name) => ({ tag_name })) }) as Response
	);

const stored = (version: string | null) => ({
	getItem: (key: string) => (key === 'tidrapporten.skal' ? version : null)
});

afterEach(() => {
	cleanup();
	vi.unstubAllGlobals();
});

describe('useShellInfo', () => {
	it('gives a newer shell from GitHub', async () => {
		const { result } = renderHook(() => useShellInfo(stored('0.3.1'), releases('android-v0.4.0')));
		expect(result.current).toEqual({ version: '0.3.1', update: null });
		await waitFor(() => expect(result.current).toEqual({ version: '0.3.1', update: '0.4.0' }));
	});

	it('gives no update for the newest shell', async () => {
		const fetcher = releases('android-v0.4.0');
		const { result } = renderHook(() => useShellInfo(stored('0.4.0'), fetcher));
		await waitFor(() => expect(fetcher).toHaveBeenCalledOnce());
		expect(result.current).toEqual({ version: '0.4.0', update: null });
	});

	it('gives an older shell the newest', async () => {
		const { result } = renderHook(() => useShellInfo(stored(OLDER), releases('android-v0.4.0')));
		await waitFor(() => expect(result.current?.update).toBe('0.4.0'));
	});

	it('never asks GitHub without a shell', async () => {
		const fetcher = releases('android-v0.4.0');
		const { result } = renderHook(() => useShellInfo(stored(null), fetcher));
		await Promise.resolve();
		expect(result.current).toBeNull();
		expect(fetcher).not.toHaveBeenCalled();
	});
});

const konto = (change: Partial<Konto>): Konto => ({
	account: null,
	online: true,
	onSignOut: () => {},
	...change
});

describe('Om', () => {
	const om = (shell: ShellInfo | null) =>
		render(
			<KontoProvider value={konto({ shell })}>
				<OmVy />
			</KontoProvider>
		);

	it('shows the shell’s version', () => {
		om({ version: '0.4.0', update: null });
		expect(screen.getByText('Android-appen')).toBeTruthy();
		expect(screen.getByText('Version 0.4.0')).toBeTruthy();
	});

	it('links a newer shell to its release', () => {
		om({ version: OLDER, update: '0.4.0' });
		const link = screen.getByRole('link', { name: /Hämta Android-appen 0\.4\.0/ });
		expect(link.getAttribute('href')).toBe(
			'https://github.com/Kodhast/Tidrapporten/releases/tag/android-v0.4.0'
		);
		expect(screen.getByText('Äldre version')).toBeTruthy();
	});

	it('shows no shell row on a computer', () => {
		om(null);
		expect(screen.queryByText('Android-appen')).toBeNull();
	});
});

describe('NyVersion', () => {
	const show = (change: Partial<Konto>) =>
		render(
			<KontoProvider value={konto(change)}>
				<NyVersion />
			</KontoProvider>
		);

	it('says a newer shell is out and opens its release', () => {
		const open = vi.fn();
		vi.stubGlobal('open', open);
		show({ shell: { version: '0.3.1', update: '0.4.0' } });
		expect(screen.getByText('Ny version av Android-appen finns')).toBeTruthy();
		fireEvent.click(screen.getByRole('button', { name: 'Hämta' }));
		expect(open).toHaveBeenCalledWith(
			'https://github.com/Kodhast/Tidrapporten/releases/tag/android-v0.4.0',
			'_blank',
			'noopener'
		);
	});

	it('says the web app’s version first', () => {
		show({ update: '9.9.9', shell: { version: '0.3.1', update: '0.4.0' } });
		expect(screen.getByText('Ny version 9.9.9 finns')).toBeTruthy();
		expect(screen.queryByText('Ny version av Android-appen finns')).toBeNull();
	});

	it('says nothing when the shell is the newest', () => {
		const { container } = show({ shell: { version: '0.4.0', update: null } });
		expect(container.textContent).toBe('');
	});
});
