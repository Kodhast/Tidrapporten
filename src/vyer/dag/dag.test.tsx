// @vitest-environment jsdom
// The day view and the interval sheet (issue 29) with made-up data, in jsdom with Testing
// Library. The same flows run against the emulators in test/e2e/dag.e2e.ts.
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { dayRows, daySum, firstOverlap } from '../../domain/dag.ts';
import { freeDaysByDate } from '../../domain/helgdagar.ts';
import {
	absenceTypes,
	absentAllDay,
	absentBetween,
	absentFor,
	assignment,
	at,
	code,
	receiverReport,
	report,
	scopedReceiver,
	sickLeave,
	work
} from '../../domain/testdata.ts';
import { withSickLeaves } from '../../domain/sjukskrivning.ts';
import { timerCodeGroups } from '../../domain/timer.ts';
import type { Entry } from '../../domain/types.ts';
import { DagVy, type DagVyProps } from './DagVy';
import { IntervallArk, type IntervallArkProps } from './IntervallArk';
import { pickTime } from '../tidshjul.test-helper.ts';
import { employmentOf } from './useIntervallArk';

beforeAll(() => {
	// jsdom has <dialog> but not showModal() or close(), which the sheets use (web-ui-react 0002).
	HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
		this.setAttribute('open', '');
	};
	HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) {
		if (!this.hasAttribute('open')) return;
		this.removeAttribute('open');
		this.dispatchEvent(new Event('close'));
	};
});

afterEach(cleanup);

const DAY = '2026-11-24';

const groups = timerCodeGroups(
	[
		assignment({ id: 'a1', name: 'Uppdrag A', order: 0 }),
		assignment({ id: 'a2', name: 'Uppdrag B', order: 1 })
	],
	{
		a1: [code('c1', { name: 'Utveckling', order: 0 }), code('c2', { name: 'Möten', order: 1 })],
		a2: [code('c9', { assignmentId: 'a2', name: 'Förvaltning' })]
	},
	DAY
);

const names: Record<string, string> = {
	c1: 'Utveckling',
	c2: 'Möten',
	c9: 'Förvaltning',
	semester: 'Semester'
};
const describeEntry = (e: Entry) =>
	`${e.assignmentId === 'a1' ? 'Uppdrag A' : 'Uppdrag B'} · ${
		names[e.subject.kind === 'code' ? e.subject.codeId : e.subject.absenceTypeId]
	}`;

const day = (entries: Entry[], overrides: Partial<DagVyProps> = {}): DagVyProps => ({
	date: DAY,
	rows: dayRows(entries, DAY),
	describe: describeEntry,
	accent: () => 'accent-kod-1',
	assignmentName: (id) => (id === 'a1' ? 'Uppdrag A' : 'Uppdrag B'),
	overlap: firstOverlap(entries, DAY),
	sum: daySum(entries, DAY),
	online: true,
	problem: null,
	onDay: () => {},
	previous: '2026-11-23',
	next: '2026-11-25',
	onOpen: () => {},
	onFill: () => {},
	onPause: () => {},
	onAddPause: () => {},
	onAdd: () => {},
	...overrides
});

const mockupDay = () => [
	work(DAY, '08:05', '09:00', 'c2'),
	work(DAY, '09:00', '10:00'),
	{ ...work(DAY, '09:30', '10:15', 'c9'), assignmentId: 'a2' },
	work(DAY, '10:15', '11:45'),
	work(DAY, '12:30', '16:40')
];

describe('DagVy', () => {
	it('offers the standard day on an empty day and adds it with one press', async () => {
		const user = userEvent.setup();
		const onAccept = vi.fn();
		const suggestion = {
			rows: [
				{
					span: { start: at(DAY, '08:00'), end: at(DAY, '12:00') },
					name: 'Uppdrag A · Utveckling'
				},
				{ span: { start: at(DAY, '12:45'), end: at(DAY, '16:45') }, name: 'Uppdrag A · Möten' }
			],
			sum: 480
		};
		render(<DagVy {...day([], { suggestion, onAcceptSuggestion: onAccept })} />);
		expect(screen.getByText('FÖRSLAG · STANDARDDAG')).toBeTruthy();
		expect(screen.getByText('12:45–16:45')).toBeTruthy();
		expect(screen.getByText('Summa 8 h')).toBeTruthy();
		expect(screen.queryByText('Ingen tid den här dagen.')).toBeNull();
		await user.click(screen.getByRole('button', { name: 'Lägg in' }));
		expect(onAccept).toHaveBeenCalledOnce();
	});

	it('shows no suggestion once the day has time', () => {
		const suggestion = { rows: [], sum: 0 };
		render(<DagVy {...day([work(DAY, '08:00', '09:00')], { suggestion })} />);
		expect(screen.queryByText('FÖRSLAG · STANDARDDAG')).toBeNull();
	});

	it('shows the mockup’s day: rows, the gap, the overlap and the sum', () => {
		render(<DagVy {...day(mockupDay())} />);
		expect(screen.getByRole('button', { name: /Tisdag 24 november/ })).toBeTruthy();
		expect(screen.getByText('Två intervall överlappar')).toBeTruthy();
		expect(screen.getByText(/09:00–10:00 och 09:30–10:15/)).toBeTruthy();
		expect(screen.getAllByText('Överlapp')).toHaveLength(2);
		expect(screen.getByText('Lucka 11:45–12:30')).toBeTruthy();
		expect(screen.getByText('45 min utan tid')).toBeTruthy();
		expect(screen.getByText('4 h 10 min')).toBeTruthy();
		expect(screen.getByText('8 h 20 min')).toBeTruthy();
		expect(
			screen.getByText(
				'Uppdrag A 7 h 35 min · Uppdrag B 45 min. Överlappet räknas två gånger tills det är rättat.'
			)
		).toBeTruthy();
	});

	it('shows the gaps as pauses on a day with the old mark, and opens one', async () => {
		const onOpenPause = vi.fn();
		const entries = [work(DAY, '08:00', '11:45'), work(DAY, '12:30', '16:00')];
		const rows = dayRows(entries, DAY, { breaks: [], marked: true });
		render(<DagVy {...day(entries, { rows, onOpenPause })} />);
		expect(screen.queryByText(/^Lucka/)).toBeNull();
		expect(screen.queryByRole('button', { name: 'Ångra paus' })).toBeNull();
		await userEvent.click(screen.getByRole('button', { name: /Paus 11:45–12:30/ }));
		expect(onOpenPause).toHaveBeenCalledWith(
			expect.objectContaining({ kind: 'pause', start: at(DAY, '11:45'), pause: null })
		);
	});

	it('makes a gap a pause and fills a gap', async () => {
		const onPause = vi.fn();
		const onFill = vi.fn();
		const entries = [work(DAY, '08:00', '11:45'), work(DAY, '12:30', '16:00')];
		render(<DagVy {...day(entries, { onPause, onFill })} />);
		await userEvent.click(screen.getByRole('button', { name: 'Paus' }));
		expect(onPause).toHaveBeenCalledWith(
			expect.objectContaining({ start: at(DAY, '11:45'), end: at(DAY, '12:30') })
		);
		await userEvent.click(screen.getByRole('button', { name: 'Fyll i' }));
		expect(onFill).toHaveBeenCalledWith(
			expect.objectContaining({ start: at(DAY, '11:45'), end: at(DAY, '12:30') })
		);
	});

	it('opens an interval and whole-day absence, steps the day and adds', async () => {
		const onOpen = vi.fn();
		const onDay = vi.fn();
		const onAdd = vi.fn();
		const absent = absentAllDay(DAY, 'semester');
		const entries = [absent, work(DAY, '08:00', '09:00')];
		render(<DagVy {...day(entries, { onOpen, onDay, onAdd })} />);
		await userEvent.click(screen.getByRole('button', { name: /Hela dagen/ }));
		expect(onOpen).toHaveBeenCalledWith(absent);
		await userEvent.click(screen.getByRole('button', { name: /08:00–09:00/ }));
		expect(onOpen).toHaveBeenLastCalledWith(entries[1]);
		await userEvent.click(screen.getByRole('button', { name: 'Föregående dag' }));
		expect(onDay).toHaveBeenCalledWith('2026-11-23');
		await userEvent.click(screen.getByRole('button', { name: 'Nästa dag' }));
		expect(onDay).toHaveBeenLastCalledWith('2026-11-25');
		await userEvent.click(screen.getByRole('button', { name: 'Lägg till intervall' }));
		expect(onAdd).toHaveBeenCalledOnce();
	});

	it('says an empty day, offline, a failed save or read, and nothing while loading', () => {
		const { rerender } = render(<DagVy {...day([], { online: false, problem: 'save' })} />);
		expect(screen.getByText('Ingen tid den här dagen.')).toBeTruthy();
		expect(screen.getByText('Ingen anslutning')).toBeTruthy();
		expect(screen.getByText('Det gick inte att spara')).toBeTruthy();
		rerender(<DagVy {...day([], { problem: 'read' })} />);
		expect(screen.getByText('Det gick inte att läsa dagen')).toBeTruthy();
		rerender(<DagVy {...day([], { loading: true })} />);
		expect(screen.queryByText('Ingen tid den här dagen.')).toBeNull();
	});
});

const sheet = (overrides: Partial<IntervallArkProps> = {}): IntervallArkProps => ({
	isOpen: true,
	onOpenChange: () => {},
	date: DAY,
	entry: null,
	newId: 'ny-1',
	span: null,
	choice: null,
	groups,
	absenceTypes,
	entries: [],
	reports: [],
	online: true,
	onSave: () => {},
	...overrides
});

describe('IntervallArk', () => {
	it('fills a gap with the code before it', async () => {
		const onSave = vi.fn();
		render(
			<IntervallArk
				{...sheet({
					span: { start: at(DAY, '11:45'), end: at(DAY, '12:30') },
					choice: { assignmentId: 'a1', codeId: 'c2' },
					onSave
				})}
			/>
		);
		const dialog = screen.getByRole('dialog', { name: 'Nytt intervall' });
		expect((within(dialog).getByLabelText('Start') as HTMLInputElement).value).toBe('11:45');
		expect(within(dialog).getByRole('button', { name: 'Möten' }).getAttribute('aria-pressed')).toBe(
			'true'
		);
		expect(within(dialog).queryByRole('button', { name: 'Radera' })).toBeNull();
		await userEvent.click(within(dialog).getByRole('button', { name: 'Spara' }));
		expect(onSave).toHaveBeenCalledWith(
			null,
			{
				id: 'ny-1',
				assignmentId: 'a1',
				subject: { kind: 'code', codeId: 'c2' },
				time: { kind: 'interval', start: at(DAY, '11:45'), end: at(DAY, '12:30') },
				note: ''
			},
			'',
			[]
		);
	});

	it('changes the time, assignment and code of an interval, and keeps its note', async () => {
		const onSave = vi.fn();
		const entry = { ...work(DAY, '09:30', '10:15'), note: 'Anteckning' };
		render(<IntervallArk {...sheet({ entry, onSave })} />);
		await pickTime(userEvent.setup(), 'Start', '09:45');
		await userEvent.click(screen.getByRole('radio', { name: 'Uppdrag B' }));
		expect(screen.getByRole('button', { name: 'Förvaltning' }).getAttribute('aria-pressed')).toBe(
			'true'
		);
		await userEvent.click(screen.getByRole('button', { name: 'Spara' }));
		expect(onSave.mock.calls[0]![1]).toEqual({
			...entry,
			assignmentId: 'a2',
			subject: { kind: 'code', codeId: 'c9' },
			time: { kind: 'interval', start: at(DAY, '09:45'), end: at(DAY, '10:15') }
		});
	});

	it('writes, changes and clears the note (issue 117)', async () => {
		const user = userEvent.setup();
		const onSave = vi.fn();
		const entry = { ...work(DAY, '09:30', '10:15'), note: 'Gammal' };
		render(<IntervallArk {...sheet({ entry, onSave })} />);
		const note = screen.getByRole('textbox', { name: 'Anteckning' });
		expect(note).toHaveProperty('value', 'Gammal');
		await user.clear(note);
		await user.type(note, '  Avstämning ');
		await user.click(screen.getByRole('button', { name: 'Spara' }));
		expect(onSave.mock.calls[0]![1]).toEqual({ ...entry, note: 'Avstämning' });

		cleanup();
		render(<IntervallArk {...sheet({ entry, onSave })} />);
		await user.clear(screen.getByRole('textbox', { name: 'Anteckning' }));
		await user.click(screen.getByRole('button', { name: 'Spara' }));
		expect(onSave.mock.calls[1]![1]).toEqual({ ...entry, note: '' });
	});

	it('warns of an overlap but saves', () => {
		const other = work(DAY, '09:00', '10:00');
		render(
			<IntervallArk
				{...sheet({ span: { start: at(DAY, '09:30'), end: at(DAY, '10:15') }, entries: [other] })}
			/>
		);
		expect(screen.getByText('Överlappar 09:00–10:00')).toBeTruthy();
		const save = screen.getByRole('button', { name: 'Spara' }) as HTMLButtonElement;
		expect(save.disabled).toBe(false);
	});

	it('splits the interval it lies inside when the overlap’s button is pressed (issue 117)', async () => {
		const onSave = vi.fn();
		const other = work(DAY, '12:30', '18:02');
		const span = { start: at(DAY, '15:00'), end: at(DAY, '16:00') };
		render(<IntervallArk {...sheet({ span, entries: [other], splitId: 'ny-2', onSave })} />);
		expect(screen.getByText('Överlappar 12:30–18:02')).toBeTruthy();
		await userEvent.click(screen.getByRole('button', { name: 'Dela det' }));
		expect(screen.getByText('Det blir 12:30–15:00 och 16:00–18:02 när du sparar.')).toBeTruthy();
		await userEvent.click(screen.getByRole('button', { name: 'Spara' }));
		const [, after, , others] = onSave.mock.calls[0]!;
		expect(after.time).toEqual({ kind: 'interval', ...span });
		expect(others).toEqual([
			[other, { ...other, time: { kind: 'interval', start: at(DAY, '12:30'), end: span.start } }],
			[
				null,
				{ ...other, id: 'ny-2', time: { kind: 'interval', start: span.end, end: at(DAY, '18:02') } }
			]
		]);
	});

	it('shortens the other over an edge, can be undone, and needs a reason when it is in a sent week', async () => {
		const onSave = vi.fn();
		const other = work(DAY, '08:00', '10:00');
		const reports = [report('2026-W48', 'sent', [0, 0, 0, 0, 0, 0, 0])];
		const span = { start: at(DAY, '09:30'), end: at(DAY, '11:00') };
		render(
			<IntervallArk {...sheet({ span, entries: [other], splitId: 'ny-2', reports, onSave })} />
		);
		await userEvent.click(screen.getByRole('button', { name: 'Korta det' }));
		await userEvent.click(screen.getByRole('button', { name: 'Ångra' }));
		await userEvent.click(screen.getByRole('button', { name: 'Korta det' }));
		expect(screen.getByText('Det blir 08:00–09:30 när du sparar.')).toBeTruthy();
		const save = screen.getByRole('button', { name: 'Spara' }) as HTMLButtonElement;
		expect(save.disabled).toBe(true);
		await userEvent.type(screen.getByLabelText('Skäl'), 'Rättat');
		await userEvent.click(save);
		expect(onSave.mock.calls[0]![3]).toEqual([
			[
				other,
				{
					...other,
					time: {
						kind: 'interval',
						start: other.time.kind === 'interval' ? other.time.start : 0,
						end: span.start
					}
				}
			]
		]);
	});

	it('needs a reason when only the other interval is in a sent week (issue 117)', async () => {
		const onSave = vi.fn();
		// Sunday evening in week 48, which is sent, into Monday in week 49, which is open.
		const other = work('2026-11-29', '22:00', '01:00', 'c1', '2026-11-30');
		const reports = [report('2026-W48', 'sent', [0, 0, 0, 0, 0, 0, 0])];
		const span = { start: at('2026-11-30', '00:15'), end: at('2026-11-30', '00:30') };
		render(
			<IntervallArk
				{...sheet({ date: '2026-11-30', span, entries: [other], splitId: 'ny-2', reports, onSave })}
			/>
		);
		expect(screen.queryByText('Tiden är skickad')).toBeNull();
		await userEvent.click(screen.getByRole('button', { name: 'Dela det' }));
		expect(screen.getByText('Tiden är skickad')).toBeTruthy();
		const save = screen.getByRole('button', { name: 'Spara' }) as HTMLButtonElement;
		expect(save.disabled).toBe(true);
		await userEvent.type(screen.getByLabelText('Skäl'), 'Natten');
		await userEvent.click(save);
		expect(onSave.mock.calls[0]![2]).toBe('Natten');
		expect(onSave.mock.calls[0]![3]).toHaveLength(2);
	});

	it('a press is for the interval it was made for, not one the times are moved onto', async () => {
		const onSave = vi.fn();
		const first = work(DAY, '08:00', '10:00');
		const second = work(DAY, '13:00', '15:00');
		render(
			<IntervallArk
				{...sheet({
					span: { start: at(DAY, '09:30'), end: at(DAY, '11:00') },
					entries: [first, second],
					splitId: 'ny-2',
					onSave
				})}
			/>
		);
		await userEvent.click(screen.getByRole('button', { name: 'Korta det' }));
		await pickTime(userEvent.setup(), 'Start', '14:30');
		await pickTime(userEvent.setup(), 'Slut', '16:00');
		expect(screen.getByRole('button', { name: 'Korta det' })).toBeTruthy();
		await userEvent.click(screen.getByRole('button', { name: 'Spara' }));
		expect(onSave.mock.calls[0]![3]).toEqual([]);
	});

	it('offers no button for the running timer, for an interval covered whole or for two', () => {
		const other = work(DAY, '09:00', '10:00');
		const inside = { start: at(DAY, '09:15'), end: at(DAY, '09:45') };
		render(
			<IntervallArk
				{...sheet({ span: inside, entries: [other], splitId: 'ny-2', runningId: other.id })}
			/>
		);
		expect(screen.queryByRole('button', { name: 'Dela det' })).toBeNull();
		expect(screen.getByText('Överlappar 09:00–10:00')).toBeTruthy();
		cleanup();
		render(
			<IntervallArk
				{...sheet({
					span: { start: at(DAY, '08:00'), end: at(DAY, '11:00') },
					entries: [other],
					splitId: 'ny-2'
				})}
			/>
		);
		expect(screen.queryByRole('button', { name: /det$/ })).toBeNull();
	});

	it('takes the times from the wheels, with no keyboard in the fields', async () => {
		const user = userEvent.setup();
		const onSave = vi.fn();
		render(
			<IntervallArk
				{...sheet({ span: { start: at(DAY, '09:30'), end: at(DAY, '10:15') }, onSave })}
			/>
		);
		expect(screen.getByRole('textbox', { name: 'Slut' }).hasAttribute('readonly')).toBe(true);
		await pickTime(user, 'Slut', '11:07');
		await user.click(screen.getByRole('button', { name: 'Spara' }));
		expect(onSave.mock.calls[0]![1].time).toEqual({
			kind: 'interval',
			start: at(DAY, '09:30'),
			end: at(DAY, '11:07')
		});
	});

	it('registers absence for the whole day', async () => {
		const onSave = vi.fn();
		render(<IntervallArk {...sheet({ onSave })} />);
		await userEvent.click(screen.getByRole('button', { name: 'Semester' }));
		expect(screen.getByRole('button', { name: 'Utveckling' }).getAttribute('aria-pressed')).toBe(
			'false'
		);
		await userEvent.click(screen.getByRole('switch', { name: /Hela dagen/ }));
		expect(screen.queryByLabelText('Start')).toBeNull();
		await userEvent.click(screen.getByRole('button', { name: 'Spara' }));
		expect(onSave.mock.calls[0]![1]).toMatchObject({
			subject: { kind: 'absence', absenceTypeId: 'semester' },
			time: { kind: 'allDay', date: DAY }
		});
	});

	describe('the rest of the day (issue 187)', () => {
		const withSick = [
			...absenceTypes,
			{
				id: 'sjukdom',
				name: 'Sjukdom',
				counting: 'fillsNorm' as const,
				archived: false,
				order: 3
			}
		];
		const ahead = { freeDays: freeDaysByDate([]), entries: [], reports: [] };
		const restSwitch = () => screen.queryByRole('switch', { name: /Resten av dagen/ });
		const length = () => screen.getByLabelText<HTMLInputElement>('Sjuktid, timmar och minuter');

		it('is offered for sickness, suggests what is left of the norm and saves minutes', async () => {
			const onSave = vi.fn();
			const entries = [work(DAY, '08:00', '11:00')];
			render(<IntervallArk {...sheet({ absenceTypes: withSick, entries, ahead, onSave })} />);
			await userEvent.click(screen.getByRole('button', { name: 'Semester' }));
			expect(restSwitch()).toBeNull();
			await userEvent.click(screen.getByRole('button', { name: 'Sjukdom' }));
			await userEvent.click(restSwitch()!);
			expect(screen.queryByLabelText('Start')).toBeNull();
			expect(length().value).toBe('05:00');
			expect(screen.getByText('5 h återstår av dagens norm')).toBeTruthy();
			await userEvent.click(screen.getByRole('button', { name: 'Spara' }));
			expect(onSave.mock.calls[0]![1]).toMatchObject({
				subject: { kind: 'absence', absenceTypeId: 'sjukdom' },
				time: { kind: 'duration', date: DAY, minutes: 300 }
			});
		});

		it('is either the whole day or the rest of it', async () => {
			render(<IntervallArk {...sheet({ absenceTypes: withSick, ahead })} />);
			await userEvent.click(screen.getByRole('button', { name: 'Sjukdom' }));
			await userEvent.click(restSwitch()!);
			await userEvent.click(screen.getByRole('switch', { name: /Hela dagen/ }));
			expect((restSwitch() as HTMLInputElement).checked).toBe(false);
			expect(screen.getByText('Antal arbetsdagar')).toBeTruthy();
		});

		it('opens a saved one with its length and changes only it', async () => {
			const onSave = vi.fn();
			const entry = absentFor(DAY, 293, 'sjukdom');
			render(<IntervallArk {...sheet({ absenceTypes: withSick, entry, onSave })} />);
			expect(length().value).toBe('04:53');
			await userEvent.click(screen.getByRole('button', { name: 'Spara' }));
			expect(onSave).toHaveBeenCalledWith(entry, entry, '', []);
		});

		it('keeps an interval over midnight on the day it began', async () => {
			const onSave = vi.fn();
			const entry = absentBetween('2026-11-23', '20:00', '21:00', 'sjukdom');
			const late = { ...entry, time: { ...entry.time, end: at(DAY, '02:00') } } as Entry;
			render(<IntervallArk {...sheet({ absenceTypes: withSick, entry: late, onSave })} />);
			await userEvent.click(restSwitch()!);
			await pickTime(userEvent.setup(), 'Sjuktid, timmar och minuter', '04:00');
			await userEvent.click(screen.getByRole('button', { name: 'Spara' }));
			expect(onSave.mock.calls[0]![1]).toMatchObject({
				time: { kind: 'duration', date: '2026-11-23', minutes: 240 }
			});
		});

		it('is shared over the employer’s assignments, each with its part', async () => {
			const half = (id: string, name: string) =>
				assignment({
					id,
					name,
					employerId: 'e1',
					terms: [{ from: '2026-01-01', scopePercent: 50, workdayMinutes: 480 }]
				});
			const employment = [half('a1', 'Uppdrag A'), half('a2', 'Uppdrag B')];
			const onSaveDays = vi.fn();
			render(
				<IntervallArk
					{...sheet({
						absenceTypes: withSick,
						groups: timerCodeGroups(employment, { a1: [code('c1')], a2: [] }, DAY),
						entries: [work(DAY, '08:00', '11:00')],
						ahead,
						employment,
						onSaveDays
					})}
				/>
			);
			await userEvent.click(screen.getByRole('button', { name: 'Sjukdom' }));
			await userEvent.click(restSwitch()!);
			expect(
				screen.getByText('Läggs på Uppdrag A och Uppdrag B, efter omfattningen.')
			).toBeTruthy();
			await userEvent.click(screen.getByRole('button', { name: 'Spara' }));
			expect(onSaveDays.mock.calls[0]![0].map((e: Entry) => [e.assignmentId, e.time])).toEqual([
				['a1', { kind: 'duration', date: DAY, minutes: 150 }],
				['a2', { kind: 'duration', date: DAY, minutes: 150 }]
			]);
		});

		it('cannot be saved without a length when the norm is reached', async () => {
			const entries = [work(DAY, '08:00', '17:00')];
			render(<IntervallArk {...sheet({ absenceTypes: withSick, entries, ahead })} />);
			await userEvent.click(screen.getByRole('button', { name: 'Sjukdom' }));
			await userEvent.click(restSwitch()!);
			expect(length().value).toBe('');
			expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Spara' }).disabled).toBe(true);
		});
	});

	describe('the rest of a day a sick leave has part of (issue 196)', () => {
		const MON = '2027-01-11';
		const own = (id: string, name: string, scopePercent = 100) =>
			assignment({
				id,
				name,
				employerId: 'g1',
				terms: [{ from: '2026-01-01', scopePercent, workdayMinutes: 480 }]
			});
		const types = [
			...absenceTypes,
			{
				id: 'sjukdom',
				name: 'Sjukdom',
				counting: 'fillsNorm' as const,
				archived: false,
				order: 3
			}
		];
		/** Mon and Wed 2 h, Tue 4 h, Thu none, Fri whole. */
		const leave = sickLeave({
			steps: [{ from: MON, percent: 40, weekdays: [120, 240, 120, 0, null] }]
		});
		const beside = (
			stored: Entry[] = [],
			assignments = [own('a1', 'Uppdrag A')],
			overrides: Partial<IntervallArkProps> = {}
		) => {
			// As Lägg till intervall opens it: the times are only suggested.
			const span = { start: at(MON, '08:00'), end: at(MON, '12:00') };
			const freeDays = freeDaysByDate([]);
			return sheet({
				date: MON,
				span,
				absenceTypes: types,
				groups: timerCodeGroups(assignments, { a1: [code('c1')], a2: [] }, MON),
				entries: stored,
				ahead: {
					freeDays,
					entries: withSickLeaves(stored, [leave], { assignments, freeDays }, '2027-01-31'),
					reports: []
				},
				employment: assignments,
				...overrides
			});
		};
		const choose = (name: string) => userEvent.click(screen.getByRole('button', { name }));
		const toggle = (name: RegExp) => screen.getByRole<HTMLInputElement>('switch', { name });
		const vacationLength = () =>
			screen.getByLabelText<HTMLInputElement>('Semester, timmar och minuter').value;
		const saved = (onSaveDays: ReturnType<typeof vi.fn>) =>
			onSaveDays.mock.calls[0]![0].map((e: Entry) => [e.assignmentId, e.time]);

		it('is chosen beforehand for vacation, less the sick time', async () => {
			const onSaveDays = vi.fn();
			render(<IntervallArk {...beside([], undefined, { onSaveDays })} />);
			await choose('Semester');
			expect(toggle(/Resten av dagen/).checked).toBe(true);
			expect(vacationLength()).toBe('06:00');
			expect(screen.getByText('2 h av dagen är redan sjuktid')).toBeTruthy();
			expect(screen.getByText('Ersätter dagens sjuktid')).toBeTruthy();
			await choose('Spara');
			expect(saved(onSaveDays)).toEqual([['a1', { kind: 'duration', date: MON, minutes: 360 }]]);
		});

		it('is less the work on the day too, and what the owner sets', async () => {
			const onSave = vi.fn();
			const stored = [work(MON, '08:00', '11:00')];
			render(<IntervallArk {...beside(stored, undefined, { employment: undefined, onSave })} />);
			await choose('Semester');
			expect(vacationLength()).toBe('03:00');
			await pickTime(userEvent.setup(), 'Semester, timmar och minuter', '02:00');
			await choose('Spara');
			expect(onSave.mock.calls[0]![1].time).toEqual({ kind: 'duration', date: MON, minutes: 120 });
		});

		it('is not chosen on a full day, a day without sick time or for sickness', async () => {
			const full = [work(MON, '08:00', '14:00')];
			const { unmount } = render(<IntervallArk {...beside(full)} />);
			await choose('Semester');
			expect(toggle(/Resten av dagen/).checked).toBe(false);
			await userEvent.click(toggle(/Resten av dagen/));
			expect(vacationLength()).toBe('');
			expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Spara' }).disabled).toBe(true);
			unmount();
			for (const [date, type] of [
				['2027-01-14', 'Semester'],
				['2027-01-15', 'Semester'],
				[MON, 'Sjukdom']
			] as const) {
				const view = render(<IntervallArk {...beside([], undefined, { date })} />);
				await choose(type);
				expect(screen.getByLabelText('Start')).toBeTruthy();
				expect(screen.getByText('Räknas som dagens norm')).toBeTruthy();
				view.unmount();
			}
		});

		it('keeps a gap’s clock times, and those set before the absence was chosen', async () => {
			const span = { start: at(MON, '10:00'), end: at(MON, '11:00') };
			const { unmount } = render(
				<IntervallArk {...beside([], undefined, { span, fillsGap: true })} />
			);
			await choose('Semester');
			expect(screen.getByLabelText<HTMLInputElement>('Start').value).toBe('10:00');
			unmount();
			render(<IntervallArk {...beside()} />);
			await pickTime(userEvent.setup(), 'Start', '13:00');
			await choose('Semester');
			expect(screen.getByLabelText<HTMLInputElement>('Start').value).toBe('13:00');
		});

		it('is not made the whole day on one of the assignments it is shared over', () => {
			const [one, two] = [absentFor(MON, 180, 'semester'), absentFor(MON, 180, 'semester')];
			const entry = { entry: one, ahead: null, besideSick: true };
			const { unmount } = render(
				<IntervallArk {...beside([one, { ...two, assignmentId: 'a2' }], undefined, entry)} />
			);
			expect(screen.queryByRole('switch', { name: /Hela dagen/ })).toBeNull();
			unmount();
			render(<IntervallArk {...beside([one], undefined, entry)} />);
			expect(toggle(/Hela dagen/)).toBeTruthy();
			expect(screen.getByText('Ersätter dagens sjuktid')).toBeTruthy();
		});

		it('keeps clock times that were set while the days ahead were read', async () => {
			const { rerender } = render(<IntervallArk {...beside([], undefined, { ahead: null })} />);
			await choose('Semester');
			await pickTime(userEvent.setup(), 'Start', '13:00');
			rerender(<IntervallArk {...beside()} />);
			expect(screen.getByLabelText<HTMLInputElement>('Start').value).toBe('13:00');
		});

		it('is each day’s own over several workdays, passing over a whole sick day', async () => {
			const onSaveDays = vi.fn();
			render(<IntervallArk {...beside([], undefined, { onSaveDays })} />);
			await choose('Semester');
			expect(screen.getByText('Bara den här dagen')).toBeTruthy();
			for (let i = 0; i < 4; i++) await choose('Öka arbetsdagar');
			expect(screen.queryByLabelText('Semester, timmar och minuter')).toBeNull();
			expect(screen.getByText(/Har redan tid: 15 januari/)).toBeTruthy();
			expect(
				screen.getByText(/Varje dag får semester för den tid som inte är sjuktid, 30 h sammanlagt/)
			).toBeTruthy();
			await choose('Lägg in 5 dagar');
			expect(saved(onSaveDays)).toEqual([
				['a1', { kind: 'duration', date: MON, minutes: 360 }],
				['a1', { kind: 'duration', date: '2027-01-12', minutes: 240 }],
				['a1', { kind: 'duration', date: '2027-01-13', minutes: 360 }],
				['a1', { kind: 'allDay', date: '2027-01-14' }],
				['a1', { kind: 'duration', date: '2027-01-18', minutes: 360 }]
			]);
		});

		it('replaces the sick time on every day when the whole day is chosen', async () => {
			const onSaveDays = vi.fn();
			render(<IntervallArk {...beside([], undefined, { onSaveDays })} />);
			await choose('Semester');
			await userEvent.click(toggle(/Hela dagen/));
			for (let i = 0; i < 4; i++) await choose('Öka arbetsdagar');
			await choose('Lägg in 5 dagar');
			expect(saved(onSaveDays)).toEqual(
				[11, 12, 13, 14, 15].map((d) => ['a1', { kind: 'allDay', date: `2027-01-${d}` }])
			);
		});

		it('is shared so that no assignment goes over its norm', async () => {
			const onSaveDays = vi.fn();
			// Sick 1 h on each, and 2 h of work on the first: 1 h and 3 h are left.
			const stored = [work(MON, '08:00', '10:00')];
			const both = [own('a1', 'Uppdrag A', 50), own('a2', 'Uppdrag B', 50)];
			render(<IntervallArk {...beside(stored, both, { onSaveDays })} />);
			await choose('Semester');
			expect(vacationLength()).toBe('04:00');
			await choose('Spara');
			expect(saved(onSaveDays)).toEqual([
				['a1', { kind: 'duration', date: MON, minutes: 60 }],
				['a2', { kind: 'duration', date: MON, minutes: 180 }]
			]);
		});
	});

	describe('several days of absence (issue 118)', () => {
		const ahead = (overrides: Partial<NonNullable<IntervallArkProps['ahead']>> = {}) => ({
			freeDays: freeDaysByDate([]),
			entries: [],
			reports: [],
			...overrides
		});
		const wholeDay = async () => {
			await userEvent.click(screen.getByRole('button', { name: 'Semester' }));
			await userEvent.click(screen.getByRole('switch', { name: /Hela dagen/ }));
		};

		it('offers the days only for a new whole-day absence', async () => {
			const { unmount } = render(<IntervallArk {...sheet({ ahead: ahead() })} />);
			expect(screen.queryByText('Antal arbetsdagar')).toBeNull();
			await wholeDay();
			expect(screen.getByText('Antal arbetsdagar')).toBeTruthy();
			// One day saves as before.
			expect(screen.getByRole('button', { name: 'Spara' })).toBeTruthy();
			unmount();
			render(<IntervallArk {...sheet({ entry: absentAllDay(DAY, 'semester'), ahead: ahead() })} />);
			expect(screen.queryByText('Antal arbetsdagar')).toBeNull();
		});

		it('names the days, passes over one with time and adds them all', async () => {
			const onSaveDays = vi.fn();
			const busy = work('2026-11-25', '08:00', '12:00');
			render(<IntervallArk {...sheet({ ahead: ahead({ entries: [busy] }), onSaveDays })} />);
			await wholeDay();
			const more = screen.getByRole('button', { name: 'Öka arbetsdagar' });
			await userEvent.click(more);
			await userEvent.click(more);
			expect(screen.getByText('Till och med fredag 27 november')).toBeTruthy();
			expect(
				screen.getByText(
					/^3 arbetsdagar läggs in: 24, 26 och 27 november\..*Har redan tid: 25 november\.$/
				)
			).toBeTruthy();
			await userEvent.click(screen.getByRole('button', { name: 'Lägg in 3 dagar' }));
			expect(onSaveDays).toHaveBeenCalledWith(
				['2026-11-24', '2026-11-26', '2026-11-27'].map((date) =>
					expect.objectContaining({
						assignmentId: 'a1',
						subject: { kind: 'absence', absenceTypeId: 'semester' },
						time: { kind: 'allDay', date }
					})
				),
				''
			);
		});

		it('needs a reason when a day is in a sent period (ADR 0024)', async () => {
			const onSaveDays = vi.fn();
			// The assignment's receiver has been sent 25–26 November; 24 November is open.
			const reports = {
				weeks: [],
				periods: {
					assignments: [assignment({ id: 'a1' })],
					receivers: [scopedReceiver({ scope: { kind: 'assignment', id: 'a1' } })],
					reports: [receiverReport('2026-11-25', '2026-11-26', 'sent')]
				}
			};
			render(<IntervallArk {...sheet({ ahead: ahead({ reports }), onSaveDays })} />);
			await wholeDay();
			expect(screen.queryByLabelText('Skäl')).toBeNull();
			await userEvent.click(screen.getByRole('button', { name: 'Öka arbetsdagar' }));
			expect(screen.getByText(/Skäl krävs: en dag ligger i en skickad period\.$/)).toBeTruthy();
			const add = screen.getByRole('button', { name: 'Lägg in 2 dagar' }) as HTMLButtonElement;
			expect(add.disabled).toBe(true);
			await userEvent.type(screen.getByLabelText('Skäl'), 'Glömde semestern');
			await userEvent.click(add);
			expect(onSaveDays.mock.calls[0]![1]).toBe('Glömde semestern');
		});

		describe('on the employment (ADR 0024)', () => {
			const employment = [
				assignment({ id: 'a1', name: 'Uppdrag A', employerId: 'e1' }),
				assignment({ id: 'a2', name: 'Uppdrag B', employerId: 'e1', startDate: '2026-11-25' }),
				assignment({ id: 'a3', name: 'Uppdrag C', employerId: 'e1' })
			];
			const employed = timerCodeGroups(
				employment,
				{ a1: [code('c1', { name: 'Utveckling' })], a3: [code('c7', { assignmentId: 'a3' })] },
				DAY
			);

			it('adds one day on each assignment with a norm, and says which', async () => {
				const onSave = vi.fn();
				const onSaveDays = vi.fn();
				render(
					<IntervallArk
						{...sheet({ groups: employed, ahead: ahead(), employment, onSave, onSaveDays })}
					/>
				);
				expect(screen.getByRole('radiogroup', { name: 'UPPDRAG' })).toBeTruthy();
				await wholeDay();
				// Uppdrag B starts the day after.
				expect(
					screen.getByText('Läggs på Uppdrag A och Uppdrag C, efter omfattningen.')
				).toBeTruthy();
				expect(screen.queryByRole('radiogroup', { name: 'UPPDRAG' })).toBeNull();
				await userEvent.click(screen.getByRole('button', { name: 'Spara' }));
				expect(onSave).not.toHaveBeenCalled();
				expect(onSaveDays.mock.calls[0]![0].map((e: Entry) => [e.assignmentId, e.time])).toEqual([
					['a1', { kind: 'allDay', date: DAY }],
					['a3', { kind: 'allDay', date: DAY }]
				]);
			});

			it('shares each of several days by the norm that day', async () => {
				const onSaveDays = vi.fn();
				render(
					<IntervallArk {...sheet({ groups: employed, ahead: ahead(), employment, onSaveDays })} />
				);
				await wholeDay();
				await userEvent.click(screen.getByRole('button', { name: 'Öka arbetsdagar' }));
				await userEvent.click(screen.getByRole('button', { name: 'Lägg in 2 dagar' }));
				expect(
					onSaveDays.mock.calls[0]![0].map(
						(e: Entry) => `${e.assignmentId} ${e.time.kind === 'allDay' ? e.time.date : ''}`
					)
				).toEqual([
					'a1 2026-11-24',
					'a3 2026-11-24',
					'a1 2026-11-25',
					'a2 2026-11-25',
					'a3 2026-11-25'
				]);
			});

			it('puts the day on the assignment with a norm, not on the chosen one without', async () => {
				const internal = assignment({
					id: 'i1',
					name: 'Internt',
					employerId: 'e1',
					internal: true,
					terms: [{ from: '2026-01-01', scopePercent: 0, workdayMinutes: 480 }]
				});
				const both = [internal, employment[0]!];
				const onSaveDays = vi.fn();
				render(
					<IntervallArk
						{...sheet({
							groups: timerCodeGroups(
								[internal],
								{ i1: [code('c5', { assignmentId: 'i1' })] },
								DAY
							),
							ahead: ahead(),
							employment: both,
							onSaveDays
						})}
					/>
				);
				await wholeDay();
				await userEvent.click(screen.getByRole('button', { name: 'Spara' }));
				expect(onSaveDays.mock.calls[0]![0].map((e: Entry) => e.assignmentId)).toEqual(['a1']);
			});

			it('passes over another assignment that already has an entry the day', async () => {
				const onSaveDays = vi.fn();
				const busy = { ...work(DAY, '08:00', '12:00'), assignmentId: 'a3' };
				render(
					<IntervallArk
						{...sheet({
							groups: employed,
							ahead: ahead({ entries: [busy] }),
							employment,
							onSaveDays
						})}
					/>
				);
				await wholeDay();
				expect(screen.queryByText(/^Läggs på/)).toBeNull();
				await userEvent.click(screen.getByRole('button', { name: 'Spara' }));
				expect(onSaveDays.mock.calls[0]![0].map((e: Entry) => e.assignmentId)).toEqual(['a1']);
			});

			it('waits for the days ahead before it saves', async () => {
				render(<IntervallArk {...sheet({ groups: employed, ahead: null, employment })} />);
				await wholeDay();
				expect((screen.getByRole('button', { name: 'Spara' }) as HTMLButtonElement).disabled).toBe(
					true
				);
			});

			it('is only for an account with receivers on the top level', () => {
				const periods = (receivers: Parameters<typeof scopedReceiver>[0][]) => ({
					weeks: [],
					periods: {
						assignments: employment,
						receivers: receivers.map(scopedReceiver),
						reports: []
					}
				});
				expect(employmentOf([], employment)).toBeUndefined();
				expect(employmentOf(periods([{ archived: true }]), employment)).toBeUndefined();
				expect(employmentOf(periods([{}]), employment)).toBe(employment);
			});

			it('saves as before with one assignment, and without the employment', async () => {
				const onSave = vi.fn();
				const { unmount } = render(
					<IntervallArk {...sheet({ ahead: ahead(), employment: [employment[0]!], onSave })} />
				);
				await wholeDay();
				expect(screen.queryByText(/^Läggs på/)).toBeNull();
				await userEvent.click(screen.getByRole('button', { name: 'Spara' }));
				expect(onSave.mock.calls[0]![1]).toMatchObject({ assignmentId: 'a1' });
				unmount();
				render(<IntervallArk {...sheet({ ahead: ahead(), onSave })} />);
				await wholeDay();
				expect(screen.queryByText(/^Läggs på/)).toBeNull();
				expect(screen.getByRole('radiogroup', { name: 'UPPDRAG' })).toBeTruthy();
			});
		});

		it('needs a reason when a day is in a sent week', async () => {
			const onSaveDays = vi.fn();
			const reports = [report('2026-W49', 'sent', [0, 0, 0, 0, 0, 0, 0])];
			render(<IntervallArk {...sheet({ ahead: ahead({ reports }), onSaveDays })} />);
			await wholeDay();
			const more = screen.getByRole('button', { name: 'Öka arbetsdagar' });
			for (let i = 0; i < 3; i++) await userEvent.click(more);
			// 24–27 November are in week 48; the fifth day, 30 November, would be in week 49.
			expect(screen.queryByText('Tiden är skickad')).toBeNull();
			await userEvent.click(more);
			expect(screen.getByText('Tiden är skickad')).toBeTruthy();
			expect(screen.getByText(/Skäl krävs för vecka 49, som är skickad\.$/)).toBeTruthy();
			const add = screen.getByRole('button', { name: 'Lägg in 5 dagar' }) as HTMLButtonElement;
			expect(add.disabled).toBe(true);
			await userEvent.type(screen.getByLabelText('Skäl'), 'Glömde semestern');
			await userEvent.click(add);
			expect(onSaveDays.mock.calls[0]![0]).toHaveLength(5);
			expect(onSaveDays.mock.calls[0]![1]).toBe('Glömde semestern');
		});
	});

	it('keeps the chosen code when it is pressed again', async () => {
		render(<IntervallArk {...sheet()} />);
		const chosen = screen.getByRole('button', { name: 'Utveckling' });
		await userEvent.click(chosen);
		expect(chosen.getAttribute('aria-pressed')).toBe('true');
	});

	it('needs a reason in a sent week and passes it on, also for a delete', async () => {
		const onSave = vi.fn();
		const entry = work(DAY, '08:00', '09:00');
		const reports = [report('2026-W48', 'sent', [0, 0, 0, 0, 0, 0, 0])];
		render(<IntervallArk {...sheet({ entry, reports, onSave })} />);
		expect(screen.getByText('Tiden är skickad')).toBeTruthy();
		const remove = screen.getByRole('button', { name: 'Radera' }) as HTMLButtonElement;
		expect(remove.disabled).toBe(true);
		await userEvent.type(screen.getByLabelText('Skäl'), 'Glömde mötet');
		await userEvent.click(remove);
		expect(onSave).toHaveBeenCalledWith(entry, null, 'Glömde mötet', []);
	});

	it('blocks a change in a sent week offline', () => {
		const entry = work(DAY, '08:00', '09:00');
		const reports = [report('2026-W48', 'sent', [0, 0, 0, 0, 0, 0, 0])];
		render(<IntervallArk {...sheet({ entry, reports, online: false })} />);
		expect(
			screen.getByText('En ändring i skickad tid sparas bara med nät, så att den loggas.')
		).toBeTruthy();
		expect((screen.getByRole('button', { name: 'Spara' }) as HTMLButtonElement).disabled).toBe(
			true
		);
	});

	it('keeps the start day of an interval from the evening before', async () => {
		const onSave = vi.fn();
		const late = work('2026-11-23', '22:00', '01:30', 'c1', DAY);
		render(<IntervallArk {...sheet({ entry: late, onSave })} />);
		expect(screen.getByText('Måndag 23 november')).toBeTruthy();
		await userEvent.click(screen.getByRole('button', { name: 'Spara' }));
		expect(onSave.mock.calls[0]![1]).toEqual(late);
	});

	it('starts empty for a new interval without a gap, without an error yet', () => {
		render(<IntervallArk {...sheet({ groups: groups.slice(0, 1) })} />);
		expect((screen.getByLabelText('Start') as HTMLInputElement).value).toBe('');
		expect(screen.queryByText('Skriv en tid som 16:05')).toBeNull();
		expect(screen.queryByRole('radiogroup')).toBeNull();
		expect((screen.getByRole('button', { name: 'Spara' }) as HTMLButtonElement).disabled).toBe(
			true
		);
	});
});
