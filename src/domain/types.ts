// Domain types from ADR 0012 (docs/beslut/0012-datamodell.md). Keep them in step with the ADR;
// schemaVersion, createdAt and updatedAt belong to the data layer in src/data/, not here.

export type Id = string;
export type UtcMillis = number; // instant, UTC
export type IsoDate = string; // 'YYYY-MM-DD', calendar day in Europe/Stockholm
export type IsoWeek = string; // 'YYYY-Www', ISO week in Europe/Stockholm
export type Minutes = number; // whole minutes
export type ClockTime = string; // 'HH:MM', Europe/Stockholm

export interface Assignment {
	id: Id;
	name: string;
	startDate: IsoDate; // flex is counted from this day
	endDate: IsoDate | null;
	terms: AssignmentTerms[]; // sorted by `from`, the first one starts at startDate
	openingFlex: Minutes; // signed, balance at startDate
	standardDay: StandardDaySlot[];
	archived: boolean;
	order: number;
	employerId: Id | null; // ADR 0019; null for assignments from before it
	customerId: Id | null; // null: an internal assignment, or one from before ADR 0019
	/** The employer's built-in assignment for internal work (ADR 0024): no customer, 0 %. */
	internal: boolean;
}

/** The owner's employer (ADR 0019); one employer can have several assignments. */
export interface Employer {
	id: Id;
	name: string;
	suggestionMode: SuggestionMode; // for the employer's report in a new assignment
	archived: boolean;
	order: number;
	/** The employment's periods (ADR 0021), edge to edge; empty for employers from before it. */
	terms: AssignmentTerms[];
	endDate: IsoDate | null;
	openingFlex: Minutes; // signed, the employment's balance at the start of terms[0].from's week
}

/** A customer (ADR 0019); free of the employers, so one customer can come via several. */
export interface Customer {
	id: Id;
	name: string;
	archived: boolean;
	order: number;
}

export interface AssignmentTerms {
	from: IsoDate;
	scopePercent: number; // 0–100; 0 is a break (ADR 0021)
	workdayMinutes: Minutes; // full-time workday, 480 by default
}

/** A slot of the standard day: a pass on a code, or a pause in a pass (issue 104, codeId ''). */
export interface StandardDaySlot {
	start: ClockTime;
	end: ClockTime;
	codeId: Id;
	kind?: 'pause';
}

export interface TimeCode {
	id: Id;
	assignmentId: Id;
	name: string;
	billable: boolean;
	archived: boolean;
	order: number;
}

export type SuggestionMode = 'fillNorm' | 'actualQuarter';

/** A receiver below an assignment (ADR 0012, 0019), from before ADR 0024. */
export interface LegacyReceiver {
	id: Id;
	assignmentId: Id;
	name: string;
	position: number; // 1 = first in the chain, counts for flex
	suggestionMode: SuggestionMode;
	codes: ReceiverCode[]; // in the receiver's order
	mapping: Record<Id, Id>; // internal code or absence type id -> receiver code id
	archived: boolean;
	/** The employer or customer the receiver was made from (ADR 0019); null for anyone else. */
	party: ReceiverParty | null;
}

export interface ReceiverParty {
	kind: 'employer' | 'customer';
	id: Id;
}

export interface ReceiverCode {
	id: Id;
	name: string;
}

export type AbsenceCounting = 'fillsNorm' | 'flexWithdrawal' | 'worked';

export interface AbsenceType {
	id: Id;
	name: string;
	counting: AbsenceCounting;
	archived: boolean;
	order: number;
}

export interface FreeDay {
	date: IsoDate;
	free: boolean; // true = extra day off, false = a default day off (an eve) is worked
	name: string;
}

export type EntrySubject = { kind: 'code'; codeId: Id } | { kind: 'absence'; absenceTypeId: Id };

export type EntryTime =
	| { kind: 'interval'; start: UtcMillis; end: UtcMillis } // end > start, at most 24 h
	| { kind: 'allDay'; date: IsoDate } // only for absence
	| { kind: 'duration'; date: IsoDate; minutes: Minutes }; // only for absence, 1–1440 (ADR 0025)

export interface Entry {
	id: Id;
	assignmentId: Id;
	subject: EntrySubject;
	time: EntryTime;
	note: string; // at most 500 characters
}

/** A step of a sick leave (ADR 0025): the grade from a day on, and the sick time per weekday. */
export interface SickLeaveStep {
	from: IsoDate; // the first step starts on the leave's `from`
	percent: number; // 1–100, as chosen; the weekdays decide the time
	weekdays: (Minutes | null)[]; // Monday to Friday, null = the whole day
}

/** A sick leave (ADR 0025). Its days are no entries of their own: `withSickLeaves` works them out. */
export interface SickLeave {
	id: Id;
	employerId: Id | null;
	assignmentId: Id | null; // set only when employerId is null
	absenceTypeId: Id;
	from: IsoDate;
	to: IsoDate | null; // null = until further notice
	steps: SickLeaveStep[]; // sorted by `from`, edge to edge
	exceptDates: IsoDate[]; // days that keep their other absence
	lastChangeId: Id | null;
}

/** A pause on the timer (issue 95): what the owner pressed. */
export type PauseKind = 'lunch' | 'errand';

export interface Timer {
	assignmentId: Id;
	subject: EntrySubject;
	start: UtcMillis;
	/**
	 * An open pause (issue 115): set to `start`, where the pause began, while the timer is in a
	 * pause without an end. Missing or null when the timer runs or its pause has an end.
	 */
	pausedSince?: UtcMillis | null;
	/** What the open pause is; null for a pause without a kind. */
	pauseKind?: PauseKind | null;
}

export interface PauseMark {
	date: IsoDate;
}

/** What a pause of its own is (ADR 0022): lunch and errand from the timer, else other. */
export type BreakKind = PauseKind | 'other';

/** A pause with its own start and end (ADR 0022); time in it is never worked time. */
export interface Break {
	id: Id; // random, or `timer-<start>` for a pause from the timer
	start: UtcMillis;
	end: UtcMillis;
	kind: BreakKind;
}

export type ReportStatus = 'draft' | 'sent' | 'unlocked';

/** Whose time a receiver gets (ADR 0024). */
export interface ReceiverScope {
	kind: 'employer' | 'customer' | 'assignment';
	id: Id;
}

/**
 * Someone the owner reports to (ADR 0024): the employer, a customer or another receiver of one
 * assignment's time. Replaces the receivers below each assignment (LegacyReceiver).
 */
export interface Receiver {
	id: Id;
	name: string;
	scope: ReceiverScope; // never changes: sent reports are counted by it
	suggestionMode: SuggestionMode;
	rows: ReceiverCode[]; // the rows of the receiver's time report, in the receiver's order
	mapping: Record<Id, Id>; // time code or absence type id -> row id
	breakAtMonthEnd: boolean; // a period ends on the month's last day when that comes before Sunday
	/**
	 * The first day of the receiver's first period, set when it is made. Null for an older receiver:
	 * until its first report is sent, its periods begin with the current week.
	 */
	firstFrom: IsoDate | null;
	archived: boolean;
	order: number;
}

export interface ReportLine {
	rowId: Id;
	minutesPerDay: Minutes[]; // one value per day of the period, from `from`
}

/** A cell the owner changed by hand; the other cells follow the suggestion until the report is sent. */
export interface ReportOverride {
	rowId: Id;
	date: IsoDate;
	minutes: Minutes;
}

export interface ReportSnapshot {
	sentAt: UtcMillis;
	receiverName: string;
	rowNames: Record<Id, string>;
	assignmentNames: Record<Id, string>; // the assignments in `byAssignment`
	actualMinutes: Minutes; // actual time in the receiver's scope for the period when it was sent
}

/** A report to one receiver for a period of days (ADR 0024). */
export interface Report {
	id: Id; // `${receiverId}_${from}`
	receiverId: Id;
	from: IsoDate;
	to: IsoDate; // at most 13 days after `from`
	status: ReportStatus;
	mode: SuggestionMode;
	lines: ReportLine[]; // empty in a draft: a draft follows the suggestion
	overrides: ReportOverride[];
	byAssignment: Record<Id, Minutes> | null; // reported minutes per assignment, set when sent
	snapshot: ReportSnapshot | null; // set when sent
	lastChangeId: Id | null;
}

export interface LegacyReportLine {
	receiverCodeId: Id;
	minutesPerDay: [Minutes, Minutes, Minutes, Minutes, Minutes, Minutes, Minutes]; // Mon–Sun
}

export interface LegacyReportSnapshot {
	sentAt: UtcMillis;
	assignmentName: string;
	receiverName: string;
	codeNames: Record<Id, string>;
	actualMinutes: Minutes; // actual time for the week when it was sent
}

/** A report per assignment, receiver and ISO week (ADR 0012), from before ADR 0024. */
export interface LegacyReport {
	id: Id; // `${assignmentId}_${receiverId}_${week}`
	assignmentId: Id;
	receiverId: Id;
	week: IsoWeek;
	status: ReportStatus;
	mode: SuggestionMode;
	lines: LegacyReportLine[];
	snapshot: LegacyReportSnapshot | null; // set when sent
	lastChangeId: Id | null; // the changeLog entry written with the latest locked change
}

export type ChangeAction = 'create' | 'update' | 'delete' | 'send' | 'unlock' | 'restore';

export interface ChangeLogEntry {
	id: Id;
	at: UtcMillis;
	path: string; // e.g. 'reports/a1_r1_2026-W48'
	action: ChangeAction;
	week: IsoWeek | null;
	/** The period of a report to a receiver (ADR 0024); missing for everything else. */
	from?: IsoDate;
	to?: IsoDate;
	before: Record<string, unknown> | null;
	after: Record<string, unknown> | null;
	reason: string;
	by: 'app' | 'claude';
}

export interface Settings {
	noTimerBy: ClockTime | null; // reminder: no timer running, default '09:30'
	timerRunningAt: ClockTime | null; // reminder: timer still running, default '19:00'
	remindEmptyDay: boolean;
	reportReminderFridayAt: ClockTime | null; // default '15:00'
	flexWarning: Minutes; // default 1200 (±20 h)
	/**
	 * When the Android shell shows the timer's notice (issue 169): only in a lunch or errand, or the
	 * whole day while the timer runs (silent, without an icon in the status bar). Default pauses.
	 */
	timerNotice: TimerNotice;
	/** The reminders of a sick leave (issue 187), all on by default. */
	remindOverSchedule: boolean; // more work on the day than the leave's schedule leaves
	remindCertificate: boolean; // the day before day 8
	remindSickPayEnd: boolean; // the employer's last day of sick pay, day 14
	remindSickLeaveEnd: boolean; // the workday before the last sick day
}

export type TimerNotice = 'pauses' | 'allDay';

/**
 * Where a device's notifications are drawn: a browser's service worker (`web`, the reminders) or
 * the Android shell (`android`, the timer's notice of issue 169, which shows no reminders).
 */
export type DeviceKind = 'web' | 'android';

export interface Device {
	id: Id;
	fcmToken: string;
	label: string;
	kind: DeviceKind;
}
