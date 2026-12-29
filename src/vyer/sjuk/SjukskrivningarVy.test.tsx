// @vitest-environment jsdom
// The list of sick leaves (issue 195). Made-up data.
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { sickLeave } from '../../domain/testdata.ts';
import { SjukskrivningarVy, type SjukskrivningarVyProps } from './SjukskrivningarVy';

const props: SjukskrivningarVyProps = {
	leaves: [],
	failed: false,
	today: '2027-01-26',
	scopeName: () => null,
	online: true
};
const show = (overrides: Partial<SjukskrivningarVyProps> = {}) =>
	render(<SjukskrivningarVy {...props} {...overrides} />);
const add = () =>
	screen.getByRole<HTMLButtonElement>('button', { name: 'Lägg till sjukskrivning' });

afterEach(cleanup);

describe('SjukskrivningarVy', () => {
	it('lists the leaves in their groups, each leading to its own view', () => {
		show({
			leaves: [
				sickLeave({ id: 's1' }),
				sickLeave({ id: 's2', from: '2026-11-16', to: '2026-11-20' })
			],
			scopeName: (leave) => (leave.id === 's2' ? 'Exempelkonsult AB' : null)
		});
		expect(screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent)).toEqual([
			'PÅGÅR',
			'AVSLUTADE'
		]);
		expect(screen.getByRole('link', { name: /Från 11 januari/ }).getAttribute('href')).toBe(
			'#/sjuk/s1'
		);
		expect(screen.getByText('Dag 16')).toBeTruthy();
		expect(screen.getByText('5 dagar · Exempelkonsult AB')).toBeTruthy();
		expect(screen.queryByText('Inga sjukskrivningar än')).toBeNull();
	});

	it('shows two ongoing leaves at different employers with their names', () => {
		show({
			leaves: [sickLeave({ id: 's1' }), sickLeave({ id: 's2', employerId: 'g2' })],
			scopeName: (leave) => (leave.employerId === 'g1' ? 'Exempelkonsult AB' : 'Andra AB')
		});
		expect(screen.getByText('Dag 16 · Exempelkonsult AB')).toBeTruthy();
		expect(screen.getByText('Dag 16 · Andra AB')).toBeTruthy();
	});

	it('says that there are none, and opens a new one', async () => {
		show();
		expect(screen.getByText('Inga sjukskrivningar än')).toBeTruthy();
		await userEvent.click(add());
		expect(location.hash).toBe('#/sjuk/ny');
	});

	it('can be read but not added to offline', () => {
		show({ leaves: [sickLeave()], online: false });
		expect(screen.getByText('Ingen anslutning')).toBeTruthy();
		expect(screen.getByText('Från 11 januari')).toBeTruthy();
		expect(add().disabled).toBe(true);
	});

	it('does not say that there are none when they could not be read', () => {
		show({ failed: true });
		expect(screen.getByText('Det gick inte att läsa sjukskrivningarna')).toBeTruthy();
		expect(screen.queryByText('Inga sjukskrivningar än')).toBeNull();
		expect(add().disabled).toBe(true);
	});
});
