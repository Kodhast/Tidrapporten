// The reminders (issue 22): which of them are due, and what each one says. Pure, so that the
// scheduled function in firebase-functions/ and Vitest share it (decision 0014). The function runs
// every 15 minutes; a reminder is looked at once, in the first run after its time on its day, and
// is then handled whether or not it was sent, so a timer started at 09:40 does not bring a
// "no timer" reminder at 09:45. Only `overSchedule` is looked at in every run until it is sent.
// The texts name no assignment, code or receiver, and say nothing of sickness (ADR 0025): they
// show on the lock screen.
import { dayName, isOnDay, minutesLabel } from './dag.ts';
import type { FreeDays } from './helgdagar.ts';
import { formatHours } from './installningar.ts';
import { isWithinAssignment, normMinutes } from './norm.ts';
import { flexLabel, overview, type OverviewInput } from './oversikt.ts';
import { scopeAssignments } from './periodforslag.ts';
import { isClosed, openPeriods, periodDates } from './rapportperiod.ts';
import {
	certificateDate,
	coversDate,
	inLeaveScope,
	isDerived,
	lastSickPayDate,
	overSchedule
} from './sjukskrivning.ts';
import { addDays, clockOf, clockToMinutes, dateOf, daysOfWeek, isoWeekOf, weekday } from './tid.ts';
import { runningEntry } from './timer.ts';
import type {
	Assignment,
	ClockTime,
	IsoDate,
	Minutes,
	Settings,
	SickLeave,
	UtcMillis
} from './types.ts';

export type ReminderKind =
	| 'noTimer'
	| 'timerRunning'
	| 'emptyDay'
	| 'report'
	| 'flex'
	| 'overSchedule'
	| 'certificate'
	| 'sickPayEnd'
	| 'sickLeaveEnd';

/** A reminder to look at now; `key` marks it handled, once per day (the weekly report once per week). */
export interface Check {
	kind: ReminderKind;
	key: string;
}

/** What the notification shows, and the address its button and the notification itself open. */
export interface Notice {
	/** `test` is the test notification from the settings. */
	kind: ReminderKind | 'test';
	title: string;
	body: string;
	url: string;
	action: string;
}

/**
 * A reminder whose time passed longer ago than this is not sent late: after a stop of the
 * function, "Ingen timer igång" at 14:00 would only be noise.
 */
export const REMINDER_WINDOW: Minutes = 120;

/** The empty day and the flex are looked at with "no timer", or at this time when it is off. */
const MORNING: ClockTime = '09:30';

/** The flex reminder comes at most once a week while the balance stays over the limit. */
export const flexSentKey = (week: string): string => `flexSent_${week}`;

const minutesOfDay = (at: UtcMillis): Minutes => clockToMinutes(clockOf(at));

const inWindow = (now: UtcMillis, time: ClockTime | null): time is ClockTime => {
	if (time === null) return false;
	const since = minutesOfDay(now) - clockToMinutes(time);
	return since >= 0 && since < REMINDER_WINDOW;
};

/** Whether the report reminder's time is now: only then does it matter if the user has periods. */
export const isReportTime = (now: UtcMillis, settings: Settings): boolean =>
	inWindow(now, settings.reportReminderFridayAt);

const overScheduleKey = (date: IsoDate): string => `overSchedule_${date}`;

/** Whether more work than a sick leave's schedule is still to be reminded of today. */
export const asksOverSchedule = (
	now: UtcMillis,
	settings: Settings,
	handled: ReadonlySet<string>
): boolean => settings.remindOverSchedule && !handled.has(overScheduleKey(dateOf(now)));

/**
 * The reminders that are due now and not yet handled. `periods` says that the user has receivers
 * on the top level (ADR 0024), `sickAtWork` that the timer is there on a day in a sick leave.
 */
export function dueChecks(
	now: UtcMillis,
	settings: Settings,
	handled: ReadonlySet<string>,
	periods = false,
	sickAtWork = false
): Check[] {
	const today = dateOf(now);
	const week = isoWeekOf(today);
	const morning = settings.noTimerBy ?? MORNING;
	const candidates: Array<[ReminderKind, ClockTime | null, string]> = [
		['noTimer', settings.noTimerBy, `noTimer_${today}`],
		['timerRunning', settings.timerRunningAt, `timerRunning_${today}`],
		['emptyDay', settings.remindEmptyDay ? morning : null, `emptyDay_${today}`],
		// With receivers on the top level (ADR 0024) the report is looked at every day: which day it
		// is due depends on their periods (reminderNotice). Without them, on Friday as before.
		periods
			? ['report', settings.reportReminderFridayAt, `report_${today}`]
			: ['report', weekday(today) === 5 ? settings.reportReminderFridayAt : null, `report_${week}`],
		[
			'flex',
			settings.flexWarning > 0 && !handled.has(flexSentKey(week)) ? morning : null,
			`flex_${today}`
		],
		['certificate', settings.remindCertificate ? morning : null, `certificate_${today}`],
		['sickPayEnd', settings.remindSickPayEnd ? morning : null, `sickPayEnd_${today}`],
		['sickLeaveEnd', settings.remindSickLeaveEnd ? morning : null, `sickLeaveEnd_${today}`]
	];
	const due = candidates
		.filter(([, time, key]) => inWindow(now, time) && !handled.has(key))
		.map(([kind, , key]): Check => ({ kind, key }));
	return sickAtWork && asksOverSchedule(now, settings, handled)
		? [...due, { kind: 'overSchedule', key: overScheduleKey(today) }]
		: due;
}

/** What a reminder looks at: the user's data, as the start page has it, and the days with a pause. */
export interface ReminderData extends OverviewInput {
	/** The days with the old mark or a pause of its own (ADR 0022). */
	pauses: ReadonlySet<IsoDate>;
	/** The sick leaves, whose days are among `entries` too (ADR 0025). */
	sickLeaves: readonly SickLeave[];
}

const activeOn = (assignments: readonly Assignment[], date: IsoDate) =>
	assignments.filter((a) => !a.archived && isWithinAssignment(a, date));

const isWorkday = (data: ReminderData, date: IsoDate, freeDays: FreeDays = data.freeDays) =>
	activeOn(data.assignments, date).some((a) => normMinutes(a, date, freeDays) > 0);

/**
 * A day with an entry or a pause has been seen to. A sick leave's part of a day has not: the rest
 * of it is worked (ADR 0025), while a whole sick day needs nothing more.
 */
const hasTime = (data: ReminderData, date: IsoDate) =>
	data.pauses.has(date) ||
	data.entries.some(
		(entry) => isOnDay(entry, date) && !(isDerived(entry) && entry.time.kind === 'duration')
	);

const DEFINITE_DAY = [
	'Måndagen',
	'Tisdagen',
	'Onsdagen',
	'Torsdagen',
	'Fredagen',
	'Lördagen',
	'Söndagen'
];

/** The latest workday before today, up to a week back. */
const lastWorkday = (data: ReminderData, today: IsoDate): IsoDate | undefined =>
	Array.from({ length: 7 }, (_, i) => addDays(today, -1 - i)).find((d) => isWorkday(data, d));

/** The non-archived receivers this week without a sent report, over assignments with a workday. */
const unsentThisWeek = (data: ReminderData, today: IsoDate): number => {
	const week = isoWeekOf(today);
	const dates = daysOfWeek(week);
	let count = 0;
	for (const assignment of data.assignments.filter((a) => !a.archived)) {
		const works = dates.some(
			(d) => isWithinAssignment(assignment, d) && normMinutes(assignment, d, data.freeDays) > 0
		);
		if (!works) continue;
		for (const receiver of (data.receivers[assignment.id] ?? []).filter((r) => !r.archived)) {
			const sent = data.reports.some(
				(r) =>
					r.assignmentId === assignment.id &&
					r.receiverId === receiver.id &&
					r.week === week &&
					r.status === 'sent'
			);
			if (!sent) count += 1;
		}
	}
	return count;
};

/**
 * The receivers on the top level (ADR 0024) whose period ends its work today and is not sent:
 * today is a workday in the receiver's scope and the last one of the period it lies in. So a
 * period that ends on the month's last day is reminded of that day, and one that ends on Sunday
 * on its Friday. An unlocked report is being changed and must be sent again: it is reminded of on its
 * own last workday and, like any period not sent, on those of the periods after it.
 */
const dueToday = (data: ReminderData, today: IsoDate): number => {
	let count = 0;
	for (const receiver of (data.scopedReceivers ?? []).filter((r) => !r.archived)) {
		const assignments = scopeAssignments(receiver.scope, data.assignments);
		const works = (date: IsoDate) => isWorkday({ ...data, assignments }, date);
		if (!works(today)) continue;
		const reports = data.periodReports ?? [];
		const own = reports.filter((r) => r.receiverId === receiver.id && isClosed(r));
		const closed = own.find((r) => r.from <= today && today <= r.to);
		const period = closed ?? openPeriods(receiver, reports, today).at(-1);
		if (!period || periodDates(addDays(today, 1), period.to).some(works)) continue;
		if (closed?.status !== 'sent' || own.some((r) => r.status === 'unlocked' && r.from <= today))
			count += 1;
	}
	return count;
};

/** The workday before the leave's last day, or undefined when the leave begins after it. */
const dayBeforeEnd = (data: ReminderData, leave: SickLeave): IsoDate | undefined => {
	const { to } = leave;
	if (to === null) return undefined;
	const scoped = { ...data, assignments: data.assignments.filter((a) => inLeaveScope(leave, a)) };
	return Array.from({ length: 14 }, (_, i) => addDays(to, -1 - i)).find(
		(d) => d >= leave.from && isWorkday(scoped, d)
	);
};

/**
 * The leave's last day with sick pay. When earlier periods have used every day, its second day:
 * a leave is often put in after the first morning's run.
 */
const sickPayDay = (data: ReminderData, leave: SickLeave): { date: IsoDate; passed: boolean } => {
	const last = lastSickPayDate(leave, data.sickLeaves, data.entries, data.assignments);
	return last < leave.from
		? { date: addDays(leave.from, 1), passed: true }
		: { date: last, passed: false };
};

const goesPast = (leave: SickLeave, date: IsoDate) => leave.to === null || leave.to > date;

/** The notification for a due reminder, or null when there is nothing to remind of. */
export function reminderNotice(
	check: Check,
	data: ReminderData,
	settings: Settings
): Notice | null {
	const today = dateOf(data.now);
	switch (check.kind) {
		case 'noTimer':
			if (data.timer || !isWorkday(data, today) || hasTime(data, today)) return null;
			return {
				kind: check.kind,
				title: 'Ingen timer igång',
				body: `Klockan är ${settings.noTimerBy ?? MORNING} och dagen har ingen tid än.`,
				url: '/?gor=starta',
				action: 'Starta timern'
			};
		case 'timerRunning': {
			// A timer in a pause (issue 95) starts again by itself; it is not forgotten.
			if (!data.timer || data.timer.start > data.now) return null;
			const start = data.timer.start;
			const when =
				dateOf(start) === today
					? clockOf(start)
					: `${dayName(dateOf(start)).toLowerCase()} ${clockOf(start)}`;
			// An open pause (issue 115) waits for the owner, so it is reminded of too.
			const open = data.timer.pausedSince != null;
			return {
				kind: check.kind,
				title: open ? 'Pausen pågår fortfarande' : 'Timern går fortfarande',
				body: open ? `Sedan ${when}. Arbetad tid är sparad.` : `Startad ${when}.`,
				url: '/?gor=stoppa',
				action: 'Stoppa'
			};
		}
		case 'emptyDay': {
			const day = lastWorkday(data, today);
			if (!day || hasTime(data, day)) return null;
			return {
				kind: check.kind,
				title: `${DEFINITE_DAY[weekday(day) - 1]} saknar tid`,
				body: 'Fyll i eller markera frånvaro.',
				url: `/#/dag/${day}`,
				action: 'Öppna dagen'
			};
		}
		case 'report': {
			const periods = (data.scopedReceivers ?? []).some((r) => !r.archived);
			const count = periods ? dueToday(data, today) : unsentThisWeek(data, today);
			if (count === 0) return null;
			return {
				kind: check.kind,
				title: periods ? 'Rapporten är inte skickad' : 'Veckorapporten är inte skickad',
				body: `${count} mottagare väntar.`,
				url: `/#/vecka/${isoWeekOf(today)}/sammanfattning`,
				action: 'Öppna veckan'
			};
		}
		case 'flex': {
			const total = overview(data).total;
			if (Math.abs(total) <= settings.flexWarning) return null;
			return {
				kind: check.kind,
				title: `Flexsaldot är ${flexLabel(total)}`,
				body: `Gränsen är ±${formatHours(settings.flexWarning)} h.`,
				url: '/',
				action: 'Öppna'
			};
		}
		case 'overSchedule': {
			const running = runningEntry(data.timer, data.now);
			const entries = running ? [...data.entries, running] : data.entries;
			const over = overSchedule(entries, data.sickLeaves, data, today);
			if (!over || over.extra < 1) return null;
			return {
				kind: check.kind,
				title: 'Mer tid än planerat i dag',
				body: `${minutesLabel(Math.floor(over.extra))} över dagens schema.`,
				url: '/',
				action: 'Öppna'
			};
		}
		case 'certificate': {
			const tomorrow = addDays(today, 1);
			const leave = data.sickLeaves.find(
				(l) => certificateDate(l) === tomorrow && coversDate(l, tomorrow)
			);
			return leave
				? leaveNotice(check.kind, leave, 'I morgon är dag 8', 'Se i appen vad som behövs.')
				: null;
		}
		case 'sickPayEnd': {
			const leave = data.sickLeaves.find((l) => {
				const { date, passed } = sickPayDay(data, l);
				return date === today && (passed ? coversDate(l, date) : goesPast(l, date));
			});
			if (!leave) return null;
			const title = sickPayDay(data, leave).passed ? 'Dag 14 har passerat' : 'I dag är dag 14';
			return leaveNotice(check.kind, leave, title, 'Se i appen vad som gäller nu.');
		}
		case 'sickLeaveEnd': {
			const leave = data.sickLeaves.find((l) => dayBeforeEnd(data, l) === today);
			return leave
				? leaveNotice(
						check.kind,
						leave,
						`Slutdatum ${dayName(leave.to!).toLowerCase()}`,
						'Ändra det i appen om det inte stämmer.'
					)
				: null;
		}
	}
}

/** A notification that opens the sick leave without saying what it is. */
const leaveNotice = (
	kind: ReminderKind,
	leave: SickLeave,
	title: string,
	body: string
): Notice => ({ kind, title, body, url: `/#/sjuk/${leave.id}`, action: 'Öppna' });

/** Handled keys older than this are dropped, so the document stays small. */
export const HANDLED_DAYS = 14;

/** The handled keys to keep: those marked within the last two weeks. */
export const keepHandled = (
	handled: Readonly<Record<string, UtcMillis>>,
	now: UtcMillis
): Record<string, UtcMillis> =>
	Object.fromEntries(
		Object.entries(handled).filter(([, at]) => now - at < HANDLED_DAYS * 24 * 60 * 60_000)
	);
