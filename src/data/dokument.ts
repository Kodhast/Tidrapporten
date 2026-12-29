// The one place where domain types become Firestore documents and back (ADR 0012). Ids and the
// parent assignment come from the path, not from the document.
import type { DocumentData } from 'firebase/firestore';
import type {
	AbsenceType,
	Assignment,
	AssignmentTerms,
	ChangeLogEntry,
	Customer,
	Device,
	Employer,
	Entry,
	EntrySubject,
	EntryTime,
	FreeDay,
	Id,
	Break,
	PauseMark,
	LegacyReceiver,
	Receiver,
	ReceiverCode,
	ReceiverParty,
	ReceiverScope,
	LegacyReport,
	LegacyReportLine,
	LegacyReportSnapshot,
	Report,
	ReportLine,
	ReportOverride,
	ReportSnapshot,
	Settings,
	SickLeave,
	SickLeaveStep,
	StandardDaySlot,
	TimeCode,
	Timer
} from '../domain/types.ts';
import {
	asRecord,
	bool,
	int,
	intMap,
	list,
	millis,
	oneOf,
	str,
	stringMap,
	strOrNull,
	timestamp,
	without
} from './kodning.ts';

/**
 * Settings whose changes alter the flex of weeks already counted carry the id of the changeLog
 * entry written with the latest such change (ADR 0016). The domain does not need it, so a plain
 * write stores null and a logged write sets it.
 */
const NO_LOG = { lastChangeId: null };

export interface Codec<T> {
	/** The document's own fields, without schemaVersion, createdAt and updatedAt. */
	toData(value: T): DocumentData;
	/** The value from a document; `parentId` is the assignment for codes and receivers. */
	fromData(id: Id, data: DocumentData, parentId?: Id): T;
}

const terms = (value: unknown): AssignmentTerms => {
	const t = asRecord(value);
	return {
		from: str(t.from),
		scopePercent: int(t.scopePercent, 100),
		workdayMinutes: int(t.workdayMinutes, 480)
	};
};

// A slot without kind is a pass, as all slots were before issue 104.
const slot = (value: unknown): StandardDaySlot => {
	const s = asRecord(value);
	return s.kind === 'pause'
		? { start: str(s.start), end: str(s.end), codeId: '', kind: 'pause' }
		: { start: str(s.start), end: str(s.end), codeId: str(s.codeId) };
};

export const assignmentCodec: Codec<Assignment> = {
	toData: (value) => ({ ...without(value, 'id'), ...NO_LOG }),
	fromData: (id, d) => ({
		id,
		name: str(d.name),
		startDate: str(d.startDate),
		endDate: strOrNull(d.endDate),
		terms: list(d.terms).map(terms),
		openingFlex: int(d.openingFlex),
		standardDay: list(d.standardDay).map(slot),
		archived: bool(d.archived),
		order: int(d.order),
		employerId: strOrNull(d.employerId),
		customerId: strOrNull(d.customerId),
		internal: d.internal === true
	})
};

export const employerCodec: Codec<Employer> = {
	toData: (value) => ({ ...without(value, 'id'), ...NO_LOG }),
	fromData: (id, d) => ({
		id,
		name: str(d.name),
		suggestionMode: oneOf(d.suggestionMode, ['fillNorm', 'actualQuarter'], 'fillNorm'),
		archived: bool(d.archived),
		order: int(d.order),
		terms: list(d.terms).map(terms),
		endDate: strOrNull(d.endDate),
		openingFlex: int(d.openingFlex)
	})
};

export const customerCodec: Codec<Customer> = {
	toData: (value) => without(value, 'id'),
	fromData: (id, d) => ({
		id,
		name: str(d.name),
		archived: bool(d.archived),
		order: int(d.order)
	})
};

export const codeCodec: Codec<TimeCode> = {
	toData: (value) => without(value, 'id', 'assignmentId'),
	fromData: (id, d, parentId = '') => ({
		id,
		assignmentId: parentId,
		name: str(d.name),
		billable: bool(d.billable, true),
		archived: bool(d.archived),
		order: int(d.order)
	})
};

const party = (value: unknown): ReceiverParty | null => {
	if (value === null || typeof value !== 'object') return null;
	const p = asRecord(value);
	const id = strOrNull(p.id);
	return id && (p.kind === 'employer' || p.kind === 'customer') ? { kind: p.kind, id } : null;
};

const receiverCode = (value: unknown): ReceiverCode => {
	const c = asRecord(value);
	return { id: str(c.id), name: str(c.name) };
};

export const legacyReceiverCodec: Codec<LegacyReceiver> = {
	toData: (value) => ({ ...without(value, 'id', 'assignmentId'), ...NO_LOG }),
	fromData: (id, d, parentId = '') => ({
		id,
		assignmentId: parentId,
		name: str(d.name),
		position: int(d.position, 1),
		suggestionMode: oneOf(d.suggestionMode, ['fillNorm', 'actualQuarter'], 'fillNorm'),
		codes: list(d.codes).map(receiverCode),
		mapping: stringMap(d.mapping),
		archived: bool(d.archived),
		party: party(d.party)
	})
};

export const absenceTypeCodec: Codec<AbsenceType> = {
	toData: (value) => ({ ...without(value, 'id'), ...NO_LOG }),
	fromData: (id, d) => ({
		id,
		name: str(d.name),
		counting: oneOf(d.counting, ['fillsNorm', 'flexWithdrawal', 'worked'], 'fillsNorm'),
		archived: bool(d.archived),
		order: int(d.order)
	})
};

export const freeDayCodec: Codec<FreeDay> = {
	toData: (value) => ({ ...without(value, 'date'), ...NO_LOG }),
	fromData: (id, d) => ({ date: id, free: bool(d.free, true), name: str(d.name) })
};

const subjectToData = (subject: EntrySubject): DocumentData => ({ ...subject });

const subjectFromData = (value: unknown): EntrySubject => {
	const s = asRecord(value);
	return s.kind === 'absence'
		? { kind: 'absence', absenceTypeId: str(s.absenceTypeId) }
		: { kind: 'code', codeId: str(s.codeId) };
};

const timeToData = (time: EntryTime): DocumentData =>
	time.kind === 'interval'
		? { kind: 'interval', start: timestamp(time.start), end: timestamp(time.end) }
		: { ...time };

const timeFromData = (value: unknown): EntryTime => {
	const t = asRecord(value);
	if (t.kind === 'allDay') return { kind: 'allDay', date: str(t.date) };
	return t.kind === 'duration'
		? { kind: 'duration', date: str(t.date), minutes: int(t.minutes) }
		: { kind: 'interval', start: millis(t.start), end: millis(t.end) };
};

export const entryCodec: Codec<Entry> = {
	toData: (e) => ({
		assignmentId: e.assignmentId,
		subject: subjectToData(e.subject),
		time: timeToData(e.time),
		note: e.note
	}),
	fromData: (id, d) => ({
		id,
		assignmentId: str(d.assignmentId),
		subject: subjectFromData(d.subject),
		time: timeFromData(d.time),
		note: str(d.note)
	})
};

const sickLeaveStep = (value: unknown): SickLeaveStep => {
	const s = asRecord(value);
	const days = list(s.weekdays);
	return {
		from: str(s.from),
		percent: int(s.percent, 100),
		// A missing or malformed day is no sick time: null means the whole day only when stored.
		weekdays: Array.from({ length: 5 }, (_, i) => (days[i] === null ? null : int(days[i])))
	};
};

/** A sick leave (ADR 0025). A logged write sets lastChangeId, as for the settings. */
export const sickLeaveCodec: Codec<SickLeave> = {
	toData: (value) => without(value, 'id'),
	fromData: (id, d) => ({
		id,
		employerId: strOrNull(d.employerId),
		assignmentId: strOrNull(d.assignmentId),
		absenceTypeId: str(d.absenceTypeId),
		from: str(d.from),
		to: strOrNull(d.to),
		steps: list(d.steps)
			.map(sickLeaveStep)
			.sort((a, b) => a.from.localeCompare(b.from)),
		exceptDates: list(d.exceptDates).filter((date) => typeof date === 'string'),
		lastChangeId: strOrNull(d.lastChangeId)
	})
};

// An open pause (issue 115) is written as two fields that are null while the timer runs. A timer
// stored before them, or written by an older app, has neither and reads as running.
export const timerCodec: Codec<Timer> = {
	toData: (t) => ({
		assignmentId: t.assignmentId,
		subject: subjectToData(t.subject),
		start: timestamp(t.start),
		pausedSince: t.pausedSince == null ? null : timestamp(t.pausedSince),
		pauseKind: t.pausedSince == null ? null : (t.pauseKind ?? null)
	}),
	fromData: (_id, d) => {
		const timer: Timer = {
			assignmentId: str(d.assignmentId),
			subject: subjectFromData(d.subject),
			start: millis(d.start)
		};
		if (d.pausedSince == null) return timer;
		return {
			...timer,
			pausedSince: millis(d.pausedSince),
			pauseKind: d.pauseKind === 'lunch' || d.pauseKind === 'errand' ? d.pauseKind : null
		};
	}
};

// A pause of its own (ADR 0022). An unknown kind, from a newer app, reads as other.
export const breakCodec: Codec<Break> = {
	toData: (b) => ({ start: timestamp(b.start), end: timestamp(b.end), kind: b.kind }),
	fromData: (id, d) => ({
		id,
		start: millis(d.start),
		end: millis(d.end),
		kind: d.kind === 'lunch' || d.kind === 'errand' ? d.kind : 'other'
	})
};

export const pauseCodec: Codec<PauseMark> = {
	toData: () => ({}),
	fromData: (id) => ({ date: id })
};

const line = (value: unknown): LegacyReportLine => {
	const l = asRecord(value);
	const days = list(l.minutesPerDay).map((m) => int(m));
	return {
		receiverCodeId: str(l.receiverCodeId),
		minutesPerDay: Array.from(
			{ length: 7 },
			(_, i) => days[i] ?? 0
		) as LegacyReportLine['minutesPerDay']
	};
};

const snapshotToData = (s: { sentAt: number }): DocumentData => ({
	...s,
	sentAt: timestamp(s.sentAt)
});

const snapshotFromData = (value: unknown): LegacyReportSnapshot | null => {
	if (value === null || typeof value !== 'object') return null;
	const s = asRecord(value);
	return {
		sentAt: millis(s.sentAt),
		assignmentName: str(s.assignmentName),
		receiverName: str(s.receiverName),
		codeNames: stringMap(s.codeNames),
		actualMinutes: int(s.actualMinutes)
	};
};

export const legacyReportId = (assignmentId: Id, receiverId: Id, week: string): Id =>
	`${assignmentId}_${receiverId}_${week}`;

export const legacyReportCodec: Codec<LegacyReport> = {
	toData: (value) => ({
		...without(value, 'id'),
		snapshot: value.snapshot ? snapshotToData(value.snapshot) : null
	}),
	fromData: (id, d) => ({
		id,
		assignmentId: str(d.assignmentId),
		receiverId: str(d.receiverId),
		week: str(d.week),
		// An unknown status is read as sent, the state that allows the least.
		status: oneOf(d.status, ['draft', 'sent', 'unlocked'], 'sent'),
		mode: oneOf(d.mode, ['fillNorm', 'actualQuarter'], 'fillNorm'),
		lines: list(d.lines).map(line),
		snapshot: snapshotFromData(d.snapshot),
		lastChangeId: strOrNull(d.lastChangeId)
	})
};

// An unknown kind, from a newer app, reads as one assignment: the scope that gets the least.
const scope = (value: unknown): ReceiverScope => {
	const s = asRecord(value);
	return {
		kind: oneOf(s.kind, ['employer', 'customer', 'assignment'], 'assignment'),
		id: str(s.id)
	};
};

/** A receiver on the top level (ADR 0024). */
export const receiverCodec: Codec<Receiver> = {
	toData: (value) => without(value, 'id'),
	fromData: (id, d) => ({
		id,
		name: str(d.name),
		scope: scope(d.scope),
		suggestionMode: oneOf(d.suggestionMode, ['fillNorm', 'actualQuarter'], 'fillNorm'),
		rows: list(d.rows).map(receiverCode),
		mapping: stringMap(d.mapping),
		breakAtMonthEnd: bool(d.breakAtMonthEnd),
		firstFrom: strOrNull(d.firstFrom),
		archived: bool(d.archived),
		order: int(d.order)
	})
};

const periodLine = (value: unknown): ReportLine => {
	const l = asRecord(value);
	return { rowId: str(l.rowId), minutesPerDay: list(l.minutesPerDay).map((m) => int(m)) };
};

const override = (value: unknown): ReportOverride => {
	const o = asRecord(value);
	return { rowId: str(o.rowId), date: str(o.date), minutes: int(o.minutes) };
};

const periodSnapshot = (value: unknown): ReportSnapshot | null => {
	if (value === null || typeof value !== 'object') return null;
	const s = asRecord(value);
	return {
		sentAt: millis(s.sentAt),
		receiverName: str(s.receiverName),
		rowNames: stringMap(s.rowNames),
		assignmentNames: stringMap(s.assignmentNames),
		actualMinutes: int(s.actualMinutes)
	};
};

/**
 * Whether a document in `reports` is one from before ADR 0024: those are per ISO week, the new
 * ones per period. Both live in the same collection.
 */
export const isLegacyReportData = (d: DocumentData): boolean => typeof d.week === 'string';

/** A report to a receiver for a period (ADR 0024). */
export const reportCodec: Codec<Report> = {
	toData: (value) => ({
		...without(value, 'id'),
		snapshot: value.snapshot ? snapshotToData(value.snapshot) : null
	}),
	fromData: (id, d) => ({
		id,
		receiverId: str(d.receiverId),
		from: str(d.from),
		to: str(d.to),
		// An unknown status is read as sent, the state that allows the least.
		status: oneOf(d.status, ['draft', 'sent', 'unlocked'], 'sent'),
		mode: oneOf(d.mode, ['fillNorm', 'actualQuarter'], 'fillNorm'),
		lines: list(d.lines).map(periodLine),
		overrides: list(d.overrides).map(override),
		byAssignment:
			d.byAssignment === null || typeof d.byAssignment !== 'object' ? null : intMap(d.byAssignment),
		snapshot: periodSnapshot(d.snapshot),
		lastChangeId: strOrNull(d.lastChangeId)
	})
};

const plainMap = (value: unknown): Record<string, unknown> | null =>
	value === null || typeof value !== 'object' || Array.isArray(value) ? null : asRecord(value);

/** `at` is written by the data layer as the server time, so toData leaves it out. */
export const changeLogCodec: Codec<ChangeLogEntry> = {
	toData: (value) => without(value, 'id', 'at'),
	fromData: (id, d) => ({
		id,
		at: millis(d.at),
		path: str(d.path),
		action: oneOf(d.action, ['create', 'update', 'delete', 'send', 'unlock', 'restore'], 'update'),
		week: strOrNull(d.week),
		// Only a report to a receiver has a period (ADR 0024).
		...(typeof d.from === 'string' && typeof d.to === 'string' ? { from: d.from, to: d.to } : {}),
		before: plainMap(d.before),
		after: plainMap(d.after),
		reason: str(d.reason),
		by: oneOf(d.by, ['app', 'claude'], 'app')
	})
};

export const DEFAULT_SETTINGS: Settings = {
	noTimerBy: '09:30',
	timerRunningAt: '19:00',
	remindEmptyDay: true,
	reportReminderFridayAt: '15:00',
	flexWarning: 1200,
	timerNotice: 'pauses',
	remindOverSchedule: true,
	remindCertificate: true,
	remindSickPayEnd: true,
	remindSickLeaveEnd: true
};

const clockOrNull = (value: unknown, fallback: string | null): string | null =>
	value === null ? null : typeof value === 'string' ? value : fallback;

export const settingsCodec: Codec<Settings> = {
	toData: (s) => ({ ...s }),
	fromData: (_id, d) => ({
		noTimerBy: clockOrNull(d.noTimerBy, DEFAULT_SETTINGS.noTimerBy),
		timerRunningAt: clockOrNull(d.timerRunningAt, DEFAULT_SETTINGS.timerRunningAt),
		remindEmptyDay: bool(d.remindEmptyDay, DEFAULT_SETTINGS.remindEmptyDay),
		reportReminderFridayAt: clockOrNull(
			d.reportReminderFridayAt,
			DEFAULT_SETTINGS.reportReminderFridayAt
		),
		flexWarning: int(d.flexWarning, DEFAULT_SETTINGS.flexWarning),
		// Missing before issue 169; an unknown value from a newer app shows the least.
		timerNotice: d.timerNotice === 'allDay' ? 'allDay' : 'pauses',
		// Missing before issue 193.
		remindOverSchedule: bool(d.remindOverSchedule, DEFAULT_SETTINGS.remindOverSchedule),
		remindCertificate: bool(d.remindCertificate, DEFAULT_SETTINGS.remindCertificate),
		remindSickPayEnd: bool(d.remindSickPayEnd, DEFAULT_SETTINGS.remindSickPayEnd),
		remindSickLeaveEnd: bool(d.remindSickLeaveEnd, DEFAULT_SETTINGS.remindSickLeaveEnd)
	})
};

export const deviceCodec: Codec<Device> = {
	toData: (value) => without(value, 'id'),
	fromData: (id, d) => ({
		id,
		fcmToken: str(d.fcmToken),
		label: str(d.label),
		// Missing on a device registered before issue 169, which is always a browser.
		kind: d.kind === 'android' ? 'android' : 'web'
	})
};
