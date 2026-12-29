// @vitest-environment jsdom
// A sick leave's views, against stubbed listeners (issue 187). Made-up data.
import { act, cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { Firestore } from 'firebase/firestore';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
	absenceTypes,
	absentAllDay,
	absentFor,
	assignment,
	at,
	employer,
	report,
	sickLeave,
	work
} from '../../domain/testdata.ts';
import type { Assignment, Entry, LegacyReport, SickLeave } from '../../domain/types.ts';
import { SjukRutt } from './SjukRutt';

const feeds = vi.hoisted(() => ({
	entries: (() => {}) as (entries: unknown[]) => void,
	reports: (() => {}) as (reports: unknown[]) => void,
	failEntries: (() => {}) as () => void,
	collections: new Map<string, (values: unknown[]) => void>()
}));

vi.mock('../../data/timer.ts', () => ({
	watchEntries: (_db: unknown, _uid: unknown, on: typeof feeds.entries, fail: () => void) => {
		feeds.entries = on;
		feeds.failEntries = fail;
		return () => {};
	},
	watchReports: (_db: unknown, _uid: unknown, on: typeof feeds.reports) => {
		feeds.reports = on;
		return () => {};
	}
}));

vi.mock('../../data/periodrapporter.ts', () => ({
	scopedReceiversPath: 'receivers',
	watchPeriodReports: () => () => {}
}));

vi.mock('../../data/installningar.ts', () => ({
	assignmentsPath: 'assignments',
	absenceTypesPath: 'absenceTypes',
	employersPath: 'employers',
	freeDaysPath: 'freeDays',
	sickLeavesPath: 'sickLeaves',
	watchCollection: (
		_db: unknown,
		_uid: unknown,
		path: string,
		_codec: unknown,
		on: (values: unknown[]) => void
	) => {
		feeds.collections.set(path, on);
		return () => {};
	}
}));

const writes = vi.hoisted(() => ({ saveSickLeave: vi.fn(), newSickLeaveId: () => 'ny-1' }));
vi.mock('../../data/skrivning.ts', () => writes);

beforeAll(() => {
	HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
		this.setAttribute('open', '');
	};
	HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) {
		if (!this.hasAttribute('open')) return;
		this.removeAttribute('open');
		this.dispatchEvent(new Event('close'));
	};
});

beforeEach(() => {
	// Tuesday 26 January 2027.
	vi.useFakeTimers({ now: at('2027-01-26', '10:00'), toFake: ['Date'] });
	writes.saveSickLeave.mockReset().mockResolvedValue(undefined);
	feeds.collections.clear();
	location.hash = '#/sjuk';
});

afterEach(() => {
	cleanup();
	vi.useRealTimers();
});

const MONDAY = '2027-01-11';
const a1 = assignment({ id: 'a1', name: 'Uppdrag A', employerId: 'g1' });
const g1 = employer({ id: 'g1', name: 'Exempelkonsult AB' });
const sick = { ...absenceTypes[0]!, id: 'sjukdom', name: 'Sjukdom', order: 9 };

const feed = ({
	leaves = [],
	entries = [],
	assignments = [a1],
	reports = []
}: {
	leaves?: SickLeave[];
	entries?: Entry[];
	assignments?: Assignment[];
	reports?: LegacyReport[];
}) =>
	act(() => {
		feeds.collections.get('assignments')!(assignments);
		feeds.collections.get('employers')!([g1]);
		feeds.collections.get('absenceTypes')!([...absenceTypes, sick]);
		feeds.collections.get('freeDays')!([]);
		feeds.collections.get('receivers')!([]);
		feeds.collections.get('sickLeaves')!(leaves);
		feeds.entries(entries);
		feeds.reports(reports);
	});

const show = (props: { id: string | null; date?: string; online?: boolean }) =>
	render(<SjukRutt db={{} as Firestore} uid="testperson-1" online {...props} />);

const button = (name: string | RegExp) => screen.getByRole<HTMLButtonElement>('button', { name });
const press = (name: string | RegExp) => userEvent.click(button(name));
const type = async (label: string, value: string) => {
	const field = screen.getByLabelText(label);
	await userEvent.clear(field);
	if (value) await userEvent.type(field, value);
};
const written = () => writes.saveSickLeave.mock.calls[0]![2];

describe('a new sick leave', () => {
	it('is whole days from the given day until further notice, and shows the leave when saved', async () => {
		show({ id: null, date: MONDAY });
		feed({});
		expect(screen.getAllByText('Hel dag sjuk')).toHaveLength(5);
		expect(screen.getByText('40 h sjuk av 40 h i veckan. Det är 100 %.')).toBeTruthy();
		await press('Spara');
		expect(written()).toEqual({
			before: null,
			after: sickLeave({ id: 'ny-1' }),
			changes: [],
			reason: ''
		});
		expect(location.hash).toBe('#/sjuk/ny-1');
	});

	it('fills the days from a grade, takes a schedule per weekday and says what it comes to', async () => {
		show({ id: null, date: MONDAY });
		feed({});
		await userEvent.click(screen.getByText('50 %'));
		expect(screen.getAllByText('Jobbar 4 h')).toHaveLength(5);
		await press('Öka sjuktid måndag');
		expect(screen.getByText('Jobbar 3 h 45 min')).toBeTruthy();
		expect(
			screen.getByText('20 h 15 min sjuk av 40 h i veckan. Det är 51 %, inte 50 %.')
		).toBeTruthy();
		await type('Till och med', '2027-02-05');
		await press('Spara');
		expect(written().after).toMatchObject({
			to: '2027-02-05',
			steps: [{ from: MONDAY, percent: 50, weekdays: [255, 240, 240, 240, 240] }]
		});
	});

	it('shows and keeps the quarters of a day that is not whole half hours', async () => {
		show({ id: null, date: MONDAY });
		const terms = [{ from: '2026-01-01', scopePercent: 100, workdayMinutes: 450 }];
		feed({ assignments: [{ ...a1, terms }] });
		await userEvent.click(screen.getByText('50 %'));
		expect(screen.getAllByText(/^3[.,]75/)).toHaveLength(5);
		expect(screen.getAllByText('Jobbar 3 h 45 min')).toHaveLength(5);
		await press('Minska sjuktid måndag');
		await press('Öka sjuktid måndag');
		await press('Spara');
		expect(written().after.steps[0].weekdays).toEqual([225, 225, 225, 225, 225]);
	});

	it('refuses an end before the start and a day in another leave', async () => {
		show({ id: null, date: MONDAY });
		feed({ leaves: [sickLeave({ from: '2027-01-18', to: '2027-01-22' })] });
		expect(screen.getByText('En annan sjukskrivning börjar i perioden')).toBeTruthy();
		await type('Till och med', '2027-01-08');
		expect(screen.getByText('Slutar före första sjukdagen')).toBeTruthy();
		expect(button('Spara').disabled).toBe(true);
		await type('Till och med', '2027-01-15');
		expect(button('Spara').disabled).toBe(false);
	});

	it('asks which vacation days become sick, replaces the chosen and keeps the others', async () => {
		show({ id: null, date: MONDAY });
		const vacation = ['2027-01-12', '2027-01-13'].map((d) => absentAllDay(d, 'semester'));
		// Far ahead, in a leave without an end: not asked about.
		const summer = absentAllDay('2027-07-05', 'semester');
		feed({ entries: [...vacation, summer, work(MONDAY, '08:00', '10:00')] });
		await press('Spara');
		const sheet = screen.getByRole('dialog', { name: 'Semester i perioden' });
		expect(sheet.textContent).toContain('2 dagar har redan semester.');
		expect(within(sheet).getAllByText('Semester blir sjuk 8 h')).toHaveLength(2);
		await userEvent.click(within(sheet).getByText('Onsdag 13 januari'));
		await press('Byt ut 1 dag');
		expect(written()).toMatchObject({
			after: { exceptDates: ['2027-01-13'] },
			changes: [[vacation[0], null]]
		});
	});

	it('shortens vacation to what the sick time leaves, and keeps the whole of a day not chosen', async () => {
		show({ id: null, date: MONDAY });
		const vacation = ['2027-01-12', '2027-01-13'].map((d) => absentAllDay(d, 'semester'));
		feed({ entries: vacation });
		await userEvent.click(screen.getByText('25 %'));
		await press('Spara');
		const sheet = screen.getByRole('dialog', { name: 'Semester i perioden' });
		expect(sheet.textContent).toContain('Välj vilka som ska kortas så att sjuktiden får plats.');
		expect(within(sheet).getAllByText('Semester 6 h och sjuk 2 h')).toHaveLength(2);
		expect(button('Korta 2 dagar')).toBeTruthy();
		await userEvent.click(within(sheet).getByText('Onsdag 13 januari'));
		await press('Korta 1 dag');
		expect(written()).toMatchObject({
			after: { exceptDates: ['2027-01-13'] },
			changes: [
				[
					vacation[0],
					{ ...vacation[0], time: { kind: 'duration', date: '2027-01-12', minutes: 360 } }
				]
			]
		});
		expect(written().changes).toHaveLength(1);
	});

	it('says which absence goes when another stays on the day', async () => {
		show({ id: null, date: MONDAY });
		const kinds = ['semester', 'komptid'].map((type) => absentFor('2027-01-12', 240, type));
		feed({ entries: kinds });
		await userEvent.click(screen.getByText('75 %'));
		await press('Spara');
		expect(screen.getByText('Semester tas bort, Komptid 2 h och sjuk 6 h')).toBeTruthy();
		await press('Ändra 1 dag');
		expect(written().changes[0]).toEqual([kinds[0], null]);
	});

	it('needs a reason only while a sent day is chosen', async () => {
		show({ id: null, date: '2027-01-18' });
		const vacation = absentAllDay('2027-01-19', 'semester');
		feed({
			entries: [vacation],
			reports: [report('2027-W03', 'sent', [0, 480, 0, 0, 0, 0, 0])]
		});
		await userEvent.click(screen.getByText('25 %'));
		await press('Spara');
		expect(button('Korta 1 dag').disabled).toBe(true);
		await userEvent.type(screen.getByLabelText('Skäl'), 'Intyg i efterhand');
		await press('Korta 1 dag');
		expect(written()).toMatchObject({ reason: 'Intyg i efterhand' });
	});

	it('asks for a reason when a day is in a sent week', async () => {
		show({ id: null, date: MONDAY });
		feed({ reports: [report('2027-W02', 'sent', [480, 480, 480, 480, 480, 0, 0])] });
		await press('Spara');
		expect(writes.saveSickLeave).not.toHaveBeenCalled();
		const sheet = screen.getByRole('dialog', { name: 'Tiden är skickad' });
		const save = within(sheet).getByRole<HTMLButtonElement>('button', { name: 'Spara' });
		expect(save.disabled).toBe(true);
		await userEvent.type(within(sheet).getByLabelText('Skäl'), 'Intyg i efterhand');
		await userEvent.click(save);
		expect(written()).toMatchObject({ reason: 'Intyg i efterhand' });
	});

	it('chooses among employers when there are several', async () => {
		show({ id: null, date: MONDAY });
		feed({ assignments: [a1, assignment({ id: 'b1', name: 'Eget uppdrag', order: 1 })] });
		await userEvent.click(screen.getByText('Eget uppdrag'));
		await press('Spara');
		expect(written().after).toMatchObject({ employerId: null, assignmentId: 'b1' });
	});

	it('offers an employer whose assignment has ended when the date is moved to when it ran', async () => {
		show({ id: null });
		feed({
			assignments: [
				a1,
				assignment({ id: 'b1', name: 'Eget uppdrag', order: 1, endDate: '2026-12-31' })
			]
		});
		expect(screen.queryByText('Eget uppdrag')).toBeNull();
		await type('Från och med', '2026-12-14');
		await type('Till och med', '2026-12-18');
		await userEvent.click(screen.getByText('Eget uppdrag'));
		await userEvent.click(screen.getByText('50 %'));
		await press('Spara');
		expect(written().after).toMatchObject({
			employerId: null,
			assignmentId: 'b1',
			from: '2026-12-14',
			to: '2026-12-18',
			steps: [{ percent: 50, weekdays: [240, 240, 240, 240, 240] }]
		});
	});

	it('keeps the grade but not the hours when the date is moved to when the days were shorter', async () => {
		show({ id: null, date: MONDAY });
		feed({
			assignments: [
				{
					...a1,
					startDate: '2026-01-01',
					terms: [
						{ from: '2026-01-01', scopePercent: 50, workdayMinutes: 480 },
						{ from: '2027-01-01', scopePercent: 100, workdayMinutes: 480 }
					]
				}
			]
		});
		await userEvent.click(screen.getByText('50 %'));
		await type('Från och med', '2026-12-14');
		await type('Till och med', '2026-12-18');
		await press('Spara');
		expect(written().after.steps).toEqual([
			{ from: '2026-12-14', percent: 50, weekdays: [120, 120, 120, 120, 120] }
		]);
	});

	it('starts over with whole days at the first employer when the chosen one did not run then', async () => {
		show({ id: null, date: '2026-12-14' });
		feed({
			assignments: [
				a1,
				assignment({ id: 'b1', name: 'Eget uppdrag', order: 1, endDate: '2026-12-31' })
			]
		});
		await userEvent.click(screen.getByText('Eget uppdrag'));
		await userEvent.click(screen.getByText('50 %'));
		await type('Från och med', MONDAY);
		expect(screen.getAllByText('Hel dag sjuk')).toHaveLength(5);
		await press('Spara');
		expect(written().after).toEqual(sickLeave({ id: 'ny-1' }));
	});

	it('cannot be saved offline, after a failed read or without a norm, and says a failed save', async () => {
		const { rerender } = show({ id: null, date: MONDAY, online: false });
		feed({});
		expect(screen.getByText('Ingen anslutning')).toBeTruthy();
		expect(button('Spara').disabled).toBe(true);
		rerender(<SjukRutt db={{} as Firestore} uid="testperson-1" id={null} date={MONDAY} online />);
		feed({});
		writes.saveSickLeave.mockRejectedValueOnce(new Error('refused'));
		await press('Spara');
		expect(await screen.findByText('Det gick inte att spara')).toBeTruthy();
		feed({ assignments: [{ ...a1, startDate: '2027-02-01' }] });
		expect(screen.getByText(/Inget uppdrag med omfattning/)).toBeTruthy();
		act(() => feeds.failEntries());
		expect(screen.getByText('Det gick inte att läsa allt')).toBeTruthy();
	});
});

describe('a sick leave', () => {
	const leave = sickLeave({
		steps: [
			{ from: MONDAY, percent: 100, weekdays: [null, null, null, null, null] },
			{ from: '2027-01-25', percent: 50, weekdays: [null, null, 240, 0, 0] }
		]
	});

	it('shows its state, its steps and what to remember', () => {
		show({ id: 's1' });
		feed({ leaves: [leave] });
		expect(screen.getByText('50 % sjuk')).toBeTruthy();
		expect(screen.getByText('Dag 16, sedan måndag 11 januari')).toBeTruthy();
		expect(screen.getByText('Från 25 januari')).toBeTruthy();
		expect(screen.getByText('Mån, tis hel · ons 4 h')).toBeTruthy();
		expect(screen.getByText('11–24 januari')).toBeTruthy();
		expect(screen.getByText('Måndag 18 januari')).toBeTruthy();
		expect(screen.getByText(/^Söndag 24 januari, dag 14\. Sök sedan sjukpenning/)).toBeTruthy();
		expect(screen.getAllByText('Passerat')).toHaveLength(2);
		expect(screen.getByText('Inte satt')).toBeTruthy();
	});

	it('ends with yesterday when the owner is well', async () => {
		show({ id: 's1' });
		feed({ leaves: [leave] });
		await press('Jag är frisk');
		await press('Avsluta');
		expect(written()).toMatchObject({ before: leave, after: { ...leave, to: '2027-01-25' } });
		feed({ leaves: [{ ...leave, to: '2027-01-25' }] });
		expect(screen.getByText('AVSLUTAD')).toBeTruthy();
		expect(screen.getByText('11–25 januari, 15 dagar')).toBeTruthy();
		expect(screen.queryByRole('button', { name: 'Jag är frisk' })).toBeNull();
	});

	it('gets another grade from a day, and says that steps after an earlier end go', async () => {
		show({ id: 's1' });
		feed({ leaves: [leave] });
		await press('Byt grad');
		const sheet = screen.getByRole('dialog', { name: 'Byt grad' });
		await userEvent.click(within(sheet).getByText('25 %'));
		await userEvent.click(within(sheet).getByRole('button', { name: 'Spara' }));
		expect(written().after.steps).toEqual([
			...leave.steps,
			{ from: '2027-01-26', percent: 25, weekdays: [120, 120, 120, 120, 120] }
		]);
		await press('Ange');
		await type('Sista sjukdagen', '2027-01-20');
		expect(screen.getByText('Ett steg börjar efter den dagen och tas bort.')).toBeTruthy();
	});

	it('may not start in another leave when its first step moves', async () => {
		show({ id: 's1' });
		feed({ leaves: [leave, sickLeave({ id: 's0', from: '2027-01-04', to: '2027-01-08' })] });
		await press(/11–24 januari/);
		const sheet = screen.getByRole('dialog', { name: 'Ändra steget' });
		const save = within(sheet).getByRole<HTMLButtonElement>('button', { name: 'Spara' });
		await type('Från och med', '2027-01-08');
		expect(screen.getByText('En annan sjukskrivning täcker dagen')).toBeTruthy();
		expect(save.disabled).toBe(true);
		await type('Från och med', '2027-01-09');
		expect(save.disabled).toBe(false);
	});

	it('leaves a day with vacation put in after the leave as it is', async () => {
		show({ id: 's1' });
		feed({ leaves: [leave], entries: [absentAllDay('2027-01-13', 'semester')] });
		await press('Jag är frisk');
		await press('Avsluta');
		expect(written()).toMatchObject({
			after: { to: '2027-01-25', exceptDates: [] },
			changes: []
		});
	});

	it('asks about vacation on a day that the change makes a sick day', async () => {
		show({ id: 's1' });
		// Thursday has no sick time in the step from 25 January.
		const vacation = absentAllDay('2027-01-28', 'semester');
		feed({ leaves: [leave], entries: [vacation] });
		await press('Byt grad');
		const sheet = screen.getByRole('dialog', { name: 'Byt grad' });
		await userEvent.click(within(sheet).getByText('100 %'));
		await userEvent.click(within(sheet).getByRole('button', { name: 'Spara' }));
		await press('Byt ut 1 dag');
		expect(written()).toMatchObject({ changes: [[vacation, null]] });
	});

	it('says how vacation that filled the day follows another grade, and the end', async () => {
		const quarter = sickLeave({
			steps: [{ from: MONDAY, percent: 25, weekdays: [120, 120, 120, 120, 120] }]
		});
		const vacation = absentFor('2027-01-28', 360, 'semester');
		show({ id: 's1' });
		feed({ leaves: [quarter], entries: [vacation] });
		await press('Byt grad');
		const step = screen.getByRole('dialog', { name: 'Byt grad' });
		await userEvent.click(within(step).getByText('50 %'));
		await userEvent.click(within(step).getByRole('button', { name: 'Spara' }));
		const sheet = screen.getByRole('dialog', { name: 'Semester räknas om' });
		expect(within(sheet).getByText('Torsdag 28 januari')).toBeTruthy();
		expect(within(sheet).getByText('Semester 6 h blir 4 h')).toBeTruthy();
		await userEvent.click(within(sheet).getByRole('button', { name: 'Spara' }));
		expect(written().changes[0][1].time).toEqual({
			kind: 'duration',
			date: '2027-01-28',
			minutes: 240
		});
		writes.saveSickLeave.mockClear();
		await press('Jag är frisk');
		await press('Avsluta');
		expect(screen.getByText('Semester 6 h blir 8 h')).toBeTruthy();
		await press('Spara');
		expect(written().changes[0][1].time).toEqual({ kind: 'allDay', date: '2027-01-28' });
	});

	it('is neither ended nor deleted when the connection goes with a sheet open', async () => {
		const { rerender } = show({ id: 's1' });
		feed({ leaves: [leave] });
		await press('Jag är frisk');
		rerender(<SjukRutt db={{} as Firestore} uid="testperson-1" id="s1" online={false} />);
		expect(button('Avsluta').disabled).toBe(true);
		await userEvent.keyboard('{Escape}');
		rerender(<SjukRutt db={{} as Firestore} uid="testperson-1" id="s1" online />);
		await press('Ta bort sjukskrivningen');
		rerender(<SjukRutt db={{} as Firestore} uid="testperson-1" id="s1" online={false} />);
		await press('Ta bort');
		expect(writes.saveSickLeave).not.toHaveBeenCalled();
	});

	it('loses a step, but not its first', async () => {
		show({ id: 's1' });
		feed({ leaves: [leave] });
		await press(/11–24 januari/);
		expect(screen.queryByRole('button', { name: 'Ta bort steget' })).toBeNull();
		await userEvent.keyboard('{Escape}');
		await press(/Från 25 januari/);
		await press('Ta bort steget');
		expect(written().after.steps).toEqual([leave.steps[0]]);
	});

	it('is deleted after a question, and says when it does not exist', async () => {
		show({ id: 's1' });
		feed({ leaves: [leave] });
		await press('Ta bort sjukskrivningen');
		await press('Ta bort');
		expect(written()).toMatchObject({ before: leave, after: null });
		feed({ leaves: [] });
		expect(screen.getByText('Sjukskrivningen finns inte.')).toBeTruthy();
	});

	it('says nothing of what follows the sick pay when the leave ends with it', () => {
		show({ id: 's1' });
		feed({ leaves: [sickLeave({ to: '2027-01-24' })] });
		expect(screen.getByText('Söndag 24 januari, dag 14.')).toBeTruthy();
	});

	it('says that sick pay counts an earlier period’s days', () => {
		show({ id: 's1' });
		feed({ leaves: [leave, sickLeave({ id: 's0', from: '2027-01-04', to: '2027-01-08' })] });
		expect(screen.getByText(/^Tisdag 19 januari, räknat med tidigare sjukdagar\./)).toBeTruthy();
	});
});
