import { describe, expect, it } from 'vitest';
import {
	balanceMoment,
	checksPreviousWeek,
	reportedMinutes,
	rowClipboardText,
	summaryAssignments,
	transcriptDays
} from './sammanfattning.ts';
import { assignment, at, receiver } from './testdata.ts';
import type { LegacyReportLine } from './types.ts';
import type { AssignmentWeek, ReceiverWeek, WeekView } from './vecka.ts';

const line = (minutesPerDay: number[]): LegacyReportLine => ({
	receiverCodeId: 'R-arbete',
	minutesPerDay: minutesPerDay as LegacyReportLine['minutesPerDay']
});

describe('the transcript’s days', () => {
	it('shows Monday to Friday, and the weekend only when it has time', () => {
		expect(transcriptDays([line([480, 480, 480, 480, 480, 0, 0])])).toEqual([0, 1, 2, 3, 4]);
		expect(transcriptDays([line([480, 0, 0, 0, 0, 0, 0]), line([0, 0, 0, 0, 0, 0, 90])])).toEqual([
			0, 1, 2, 3, 4, 5, 6
		]);
		expect(transcriptDays([])).toEqual([0, 1, 2, 3, 4]);
	});
});

describe('a row to the clipboard', () => {
	it('gives the hours with a tab between the days and a decimal comma', () => {
		// 6 h, 8 h, 8 h, 6,5 h (390 min) and 8 h: the mockup's Utveckling.
		const utveckling = line([360, 480, 480, 390, 480, 0, 0]);
		expect(rowClipboardText(utveckling, [0, 1, 2, 3, 4])).toBe('6\t8\t8\t6,5\t8');
	});

	it('keeps a column for a day without time, and quarters', () => {
		// 7,5 h on Monday, nothing on Tuesday, 0,25 h and 0,75 h, and 2 h on Sunday.
		const quarters = line([450, 0, 15, 45, 480, 0, 120]);
		expect(rowClipboardText(quarters, [0, 1, 2, 3, 4, 5, 6])).toBe('7,5\t0\t0,25\t0,75\t8\t0\t2');
	});
});

const receiverWeek = (id: string, position: number, minutes: number): ReceiverWeek => ({
	receiver: receiver({ id, position }),
	report: null,
	minutes,
	lines: [],
	unmapped: []
});

const assignmentWeek = (
	id: string,
	hasTime: boolean,
	receivers: ReceiverWeek[]
): AssignmentWeek => ({
	assignment: assignment({ id }),
	days: new Map(),
	actual: 0,
	norm: 0,
	flex: 0,
	hasTime,
	receivers
});

const view = (perAssignment: AssignmentWeek[]): WeekView => ({
	actual: 0,
	norm: 0,
	flex: 0,
	toSend: 0,
	perAssignment
});

describe('the summary’s assignments and reported time', () => {
	it('counts what goes to each assignment’s first receiver', () => {
		const a1 = assignmentWeek('a1', true, [
			receiverWeek('r1', 1, 2400),
			receiverWeek('r2', 2, 2370)
		]);
		const a2 = assignmentWeek('a2', true, [receiverWeek('r3', 1, 480)]);
		// No time and no report: not shown, not counted.
		const a3 = assignmentWeek('a3', false, [receiverWeek('r4', 1, 0)]);
		expect(reportedMinutes(view([a1, a2, a3]))).toBe(2880);
		expect(summaryAssignments(view([a1, a2, a3])).map((a) => a.assignment.id)).toEqual([
			'a1',
			'a2'
		]);
	});

	it('shows an assignment without time that has a stored report', () => {
		const stored = receiverWeek('r1', 1, 0);
		const a1 = assignmentWeek('a1', false, [
			{
				...stored,
				report: {
					id: 'a1_r1_2026-W51',
					assignmentId: 'a1',
					receiverId: 'r1',
					week: '2026-W51',
					status: 'sent',
					mode: 'fillNorm',
					lines: [],
					snapshot: null,
					lastChangeId: null
				}
			}
		]);
		expect(summaryAssignments(view([a1]))).toHaveLength(1);
	});
});

describe('the moment of the balance after a week', () => {
	it('is the end of an ended week, and now in the running week', () => {
		// Week 51 of 2026 is 14–20 December; it ends at midnight before Monday 21 December.
		const monday = at('2026-12-21', '08:00');
		expect(balanceMoment('2026-W51', monday)).toBe(at('2026-12-21', '00:00') - 1);
		const friday = at('2026-12-18', '15:00');
		expect(balanceMoment('2026-W51', friday)).toBe(friday);
	});
});

describe('the week the Veckan tab looks at first', () => {
	it('looks at the week before on Monday and Tuesday only', () => {
		expect(checksPreviousWeek('2026-12-21')).toBe(true); // Monday
		expect(checksPreviousWeek('2026-12-22')).toBe(true); // Tuesday
		expect(checksPreviousWeek('2026-12-23')).toBe(false); // Wednesday
		expect(checksPreviousWeek('2026-12-20')).toBe(false); // Sunday
		expect(checksPreviousWeek('2027-01-04')).toBe(true); // Monday of week 1 of 2027
	});
});
