// @vitest-environment jsdom
// Kodhäst's header and account (issue 66) with a made-up account.
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { KontoProvider, NyVersion, Sidhuvud, type Konto } from './konto';
import { OmVy } from './om/OmVy';

const konto = (change: Partial<Konto> = {}): Konto => ({
	account: {
		name: 'Testa Testsson',
		email: null,
		photoUrl: 'https://lh3.googleusercontent.com/a/prov'
	},
	online: true,
	onSignOut: () => {},
	...change
});

describe('Sidhuvud', () => {
	it('has Kodhäst’s clock, the name, the version and the account with its Google picture', () => {
		const { container } = render(
			<KontoProvider value={konto()}>
				<Sidhuvud title="Idag" />
			</KontoProvider>
		);
		expect(container.querySelector('img.kh-header__icon')?.getAttribute('src')).toBe(
			'/favicon.svg'
		);
		expect(container.querySelector('.kh-header__name')?.textContent).toContain('Tidrapporten');
		expect(container.querySelector('.kh-header__version')?.textContent).toContain(__APP_VERSION__);
		const avatar = screen.getByRole('button', { name: 'Konto och inställningar, ansluten' });
		expect(avatar.closest('.kh-header__trailing')).not.toBeNull();
		expect(avatar.querySelector('img')?.getAttribute('src')).toBe(
			'https://lh3.googleusercontent.com/a/prov'
		);
		expect(avatar.querySelector('.kh-avatar__circle')?.textContent).toContain('TT');
	});

	it('links the menu to Inställningar and Om Tidrapporten', () => {
		const { container } = render(
			<KontoProvider value={konto({ online: false })}>
				<Sidhuvud title="Veckan" />
			</KontoProvider>
		);
		const links = [...container.querySelectorAll('.kh-menu a.kh-menu__item')];
		expect(links.map((a) => [a.textContent, a.getAttribute('href')])).toEqual([
			['Inställningar', '#/installningar'],
			['Om Tidrapporten', '#/om']
		]);
		expect(container.querySelector('.kh-menu')?.textContent).toContain('Logga ut');
		screen.getByRole('button', { name: 'Konto och inställningar, utan anslutning' });
	});
});

describe('Without a connection', () => {
	it('shows the avatar’s grey ring', () => {
		const { container } = render(
			<KontoProvider value={konto({ online: false })}>
				<Sidhuvud title="Idag" />
			</KontoProvider>
		);
		expect(container.querySelector('.kh-avatar--offline')).not.toBeNull();
	});
});

describe('A newer version', () => {
	afterEach(() => {
		localStorage.clear();
		vi.unstubAllGlobals();
	});

	it('is told in the header’s dot and under Om in the menu, and not without one', () => {
		const { container, unmount } = render(
			<KontoProvider value={konto({ update: '1.99.0' })}>
				<Sidhuvud title="Idag" />
			</KontoProvider>
		);
		expect(container.querySelector('.kh-header__version')?.hasAttribute('data-update')).toBe(true);
		expect(container.querySelector('.kh-menu')?.textContent).toContain('Ny version 1.99.0 finns');
		unmount();
		const none = render(
			<KontoProvider value={konto({ update: null })}>
				<Sidhuvud title="Idag" />
			</KontoProvider>
		);
		expect(none.container.querySelector('.kh-menu')?.textContent).not.toContain('Ny version');
	});

	describe('NyVersion', () => {
		const reload = vi.fn();
		const setVisibility = (state: 'visible' | 'hidden') =>
			Object.defineProperty(document, 'visibilityState', { configurable: true, value: state });
		const show = (update: string | null) =>
			render(
				<KontoProvider value={konto({ update })}>
					<NyVersion />
				</KontoProvider>
			);
		beforeEach(() => {
			cleanup();
			document.body.replaceChildren();
			reload.mockReset();
			sessionStorage.clear();
			vi.stubGlobal('location', { ...window.location, reload });
			vi.stubGlobal('navigator', {});
			setVisibility('visible');
		});
		afterEach(() => {
			cleanup();
			document.body.replaceChildren();
			vi.unstubAllGlobals();
			setVisibility('visible');
		});

		it('reloads by itself when the app shows and nothing is open, once per version', async () => {
			const first = show('1.99.0');
			await waitFor(() => expect(reload).toHaveBeenCalledOnce());
			first.unmount();
			// The reload did not bring the version: the snackbar stays, and no second reload.
			const again = show('1.99.0');
			expect(again.container.querySelector('.kh-snackbar__text')?.textContent).toBe(
				'Ny version 1.99.0 finns'
			);
			again.rerender(
				<KontoProvider value={konto({ update: '1.99.0' })}>
					<NyVersion />
				</KontoProvider>
			);
			expect(again.container.textContent).toContain('Ny version 1.99.0 finns');
			await Promise.resolve();
			expect(reload).toHaveBeenCalledOnce();
			again.unmount();
			show('2.0.0');
			await waitFor(() => expect(reload).toHaveBeenCalledTimes(2));
		});

		it('waits while a sheet is open and keeps the snackbar, whose button reloads', async () => {
			const dialog = document.body.appendChild(document.createElement('div'));
			dialog.setAttribute('role', 'dialog');
			show('1.99.0');
			await Promise.resolve();
			expect(reload).not.toHaveBeenCalled();
			fireEvent.click(screen.getByRole('button', { name: 'Ladda om' }));
			await waitFor(() => expect(reload).toHaveBeenCalledOnce());
		});

		it('reloads when the hidden app comes back to the front', async () => {
			setVisibility('hidden');
			show('1.99.0');
			await Promise.resolve();
			expect(reload).not.toHaveBeenCalled();
			setVisibility('visible');
			document.dispatchEvent(new Event('visibilitychange'));
			await waitFor(() => expect(reload).toHaveBeenCalledOnce());
		});

		it('shows nothing without a newer version', () => {
			expect(show(null).container.textContent).toBe('');
			expect(reload).not.toHaveBeenCalled();
		});
	});

	it('gives Om Tidrapporten a reload button only when there is one', () => {
		const { container, unmount } = render(
			<KontoProvider value={konto({ update: '1.99.0' })}>
				<OmVy />
			</KontoProvider>
		);
		expect(container.textContent).toContain('Ladda om till 1.99.0');
		unmount();
		const none = render(
			<KontoProvider value={konto()}>
				<OmVy />
			</KontoProvider>
		);
		expect(none.container.textContent).not.toContain('Ladda om');
	});
});
