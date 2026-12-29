// @vitest-environment jsdom
// The back arrow of Inställningar and Om, the view transition types and the sign-out notice.
import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

const changeView = vi.hoisted(() => vi.fn((_type: string, update: () => void) => update()));
vi.mock('@kodhast/web-ui-react', async (importOriginal) => ({
	...(await importOriginal<typeof import('@kodhast/web-ui-react')>()),
	changeView
}));

import { KontoProvider, Snackbar, type Konto } from './konto';
import { OmVy } from './om/OmVy';
import {
	goBackOrHome,
	goBackTo,
	goBackToOpener,
	parseRoute,
	transitionType,
	useRoute
} from './rutter.ts';

const konto: Konto = { account: null, online: true, onSignOut: () => {} };

/** Makes the Navigation API (Chrome) say whether the previous entry belongs to the app. */
const navigationWith = (previousUrl: string | null) => {
	const entries = previousUrl
		? [
				{ url: previousUrl, index: 0 },
				{ url: location.href, index: 1 }
			]
		: [{ url: location.href, index: 0 }];
	Object.defineProperty(window, 'navigation', {
		configurable: true,
		value: { currentEntry: entries[entries.length - 1], entries: () => entries }
	});
};

afterEach(() => {
	Reflect.deleteProperty(window, 'navigation');
	vi.restoreAllMocks();
	changeView.mockClear();
	location.hash = '';
});

describe('the back arrow', () => {
	it('goes back in the history when the previous page is the app', () => {
		navigationWith(`${location.origin}/#/vecka`);
		const back = vi.spyOn(history, 'back').mockImplementation(() => {});
		render(
			<KontoProvider value={konto}>
				<OmVy />
			</KontoProvider>
		);
		fireEvent.click(screen.getByRole('button', { name: /tillbaka/i }));
		expect(back).toHaveBeenCalledOnce();
	});

	it('replaces the address with Idag, without a new history entry, otherwise', () => {
		navigationWith('https://example.com/');
		const back = vi.spyOn(history, 'back').mockImplementation(() => {});
		const push = vi.spyOn(history, 'pushState');
		location.hash = '#/installningar';
		goBackOrHome();
		expect(back).not.toHaveBeenCalled();
		expect(push).not.toHaveBeenCalled();
		expect(location.hash).toBe('#/');
	});

	it('replaces with Idag when the previous page is not a tab, so Inställningar never returns to Uppdrag', () => {
		navigationWith(`${location.origin}/#/installningar/uppdrag/a1`);
		const back = vi.spyOn(history, 'back').mockImplementation(() => {});
		location.hash = '#/installningar';
		goBackOrHome();
		expect(back).not.toHaveBeenCalled();
		expect(location.hash).toBe('#/');
	});

	it('replaces when the page has no earlier entry', () => {
		navigationWith(null);
		location.hash = '#/om';
		goBackOrHome();
		expect(location.hash).toBe('#/');
	});
});

describe('the back arrow of a view with several openers', () => {
	it('goes back to the list of sick leaves it was opened from', () => {
		navigationWith(`${location.origin}/#/installningar/sjukskrivningar`);
		const back = vi.spyOn(history, 'back').mockImplementation(() => {});
		location.hash = '#/sjuk/s1';
		goBackToOpener(['idag', 'sjukskrivningar']);
		expect(back).toHaveBeenCalledOnce();
	});

	it('goes to Idag from a view that is no opener', () => {
		navigationWith(`${location.origin}/#/om`);
		const back = vi.spyOn(history, 'back').mockImplementation(() => {});
		location.hash = '#/sjuk/s1';
		goBackToOpener(['idag', 'sjukskrivningar']);
		expect(back).not.toHaveBeenCalled();
		expect(location.hash).toBe('#/');
	});
});

describe('the back arrow of a view under another', () => {
	it('goes back in the history when the previous entry is the parent', () => {
		navigationWith(`${location.origin}/#/installningar`);
		const back = vi.spyOn(history, 'back').mockImplementation(() => {});
		location.hash = '#/installningar/uppdrag/a1';
		goBackTo({ view: 'installningar' });
		expect(back).toHaveBeenCalledOnce();
		expect(location.hash).toBe('#/installningar/uppdrag/a1');
	});

	it('replaces the address with the parent otherwise, without a new history entry', () => {
		navigationWith(`${location.origin}/#/`);
		const back = vi.spyOn(history, 'back').mockImplementation(() => {});
		const push = vi.spyOn(history, 'pushState');
		location.hash = '#/installningar/uppdrag/a1';
		goBackTo({ view: 'installningar' });
		expect(back).not.toHaveBeenCalled();
		expect(push).not.toHaveBeenCalled();
		expect(location.hash).toBe('#/installningar');
	});

	it('replaces when the previous entry is another site', () => {
		navigationWith('https://example.com/#/installningar');
		const back = vi.spyOn(history, 'back').mockImplementation(() => {});
		location.hash = '#/installningar/franvaro';
		goBackTo({ view: 'installningar' });
		expect(back).not.toHaveBeenCalled();
		expect(location.hash).toBe('#/installningar');
	});
});

describe('the view transition type', () => {
	const type = (from: string, to: string) => transitionType(parseRoute(from), parseRoute(to));

	it('is forward from Idag and Veckan to Inställningar and Om, and back the other way', () => {
		expect(type('#/', '#/installningar')).toBe('kh-forward');
		expect(type('#/vecka', '#/om')).toBe('kh-forward');
		expect(type('#/installningar', '#/')).toBe('kh-back');
		expect(type('#/om', '#/vecka')).toBe('kh-back');
	});

	it('is none for other changes', () => {
		expect(type('#/', '#/vecka')).toBeNull();
		expect(type('#/installningar', '#/installningar/franvaro')).toBeNull();
		expect(type('#/dag/2026-11-24', '#/')).toBeNull();
	});

	it('is used by the route hook for a hash change', () => {
		location.hash = '#/';
		function Visa() {
			return <p>{useRoute().view}</p>;
		}
		render(<Visa />);
		act(() => {
			location.hash = '#/installningar';
			window.dispatchEvent(new HashChangeEvent('hashchange'));
		});
		expect(changeView).toHaveBeenCalledWith('kh-forward', expect.any(Function));
		expect(screen.getByText('installningar')).toBeTruthy();
		act(() => {
			location.hash = '#/';
			window.dispatchEvent(new HashChangeEvent('hashchange'));
		});
		expect(changeView).toHaveBeenLastCalledWith('kh-back', expect.any(Function));
		expect(screen.getByText('idag')).toBeTruthy();
	});
});

describe('the sign-out notice', () => {
	it('is a status snackbar without an action', () => {
		const { container } = render(<Snackbar text="Du är utloggad." />);
		expect(screen.getByRole('status').textContent).toBe('Du är utloggad.');
		expect(container.querySelector('.kh-snackbar__action')).toBeNull();
	});
});
