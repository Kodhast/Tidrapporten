// Made-up documents with every field set, for the round trips in dokument.test.ts and
// export.test.ts. Test data only.
import { Timestamp } from 'firebase/firestore';
import {
	absentAllDay,
	absentFor,
	assignment,
	code,
	receiver,
	receiverReport,
	report,
	scopedReceiver,
	sickLeave,
	work
} from '../domain/testdata.ts';
import type { ChangeLogEntry, Settings, Timer } from '../domain/types.ts';
import {
	absenceTypeCodec,
	assignmentCodec,
	breakCodec,
	codeCodec,
	type Codec,
	customerCodec,
	employerCodec,
	DEFAULT_SETTINGS,
	deviceCodec,
	entryCodec,
	freeDayCodec,
	pauseCodec,
	legacyReceiverCodec,
	legacyReportCodec,
	receiverCodec,
	reportCodec,
	settingsCodec,
	sickLeaveCodec,
	timerCodec
} from './dokument.ts';

export const sent = {
	...report('2026-W48', 'sent', [480, 480, 480, 480, 480, 0, 0]),
	snapshot: {
		sentAt: Date.UTC(2026, 10, 27, 14, 0),
		assignmentName: 'Exempeluppdraget',
		receiverName: 'Mottagare ett',
		codeNames: { 'R-arbete': 'Arbete' },
		actualMinutes: 2490
	},
	lastChangeId: 'logg-1'
};

/** Eight days: the week and the Monday that ends November (ADR 0024). */
export const sentPeriod = receiverReport('2026-11-23', '2026-11-30', 'sent', {
	lines: [{ rowId: 'R-arbete', minutesPerDay: [480, 480, 480, 480, 450, 0, 0, 480] }],
	overrides: [{ rowId: 'R-arbete', date: '2026-11-27', minutes: 450 }],
	byAssignment: { a1: 2400, a2: 450 },
	snapshot: {
		sentAt: Date.UTC(2026, 10, 30, 16, 0),
		receiverName: 'Exempelkonsult AB',
		rowNames: { 'R-arbete': 'Arbete' },
		assignmentNames: { a1: 'Exempeluppdraget', a2: 'Uppdrag B' },
		actualMinutes: 2890
	},
	lastChangeId: 'logg-2'
});

/** The log entry of a locked change of a report with a period. */
export const periodLogEntry: ChangeLogEntry = {
	id: 'logg-2',
	at: 0,
	path: 'reports/m1_2026-11-23',
	action: 'send',
	week: null,
	from: '2026-11-23',
	to: '2026-11-30',
	before: { status: 'unlocked' },
	after: { status: 'sent' },
	reason: 'Fel rad på fredag',
	by: 'app'
};

export const logEntry: ChangeLogEntry = {
	id: 'logg-1',
	at: 0,
	path: 'reports/a1_r1_2026-W48',
	action: 'unlock',
	week: '2026-W48',
	before: { status: 'sent' },
	after: { status: 'unlocked' },
	reason: 'Fel kod på fredag',
	by: 'app'
};

export const timer: Timer = {
	assignmentId: 'a1',
	subject: { kind: 'code', codeId: 'c1' },
	start: Date.UTC(2026, 10, 25, 7, 0)
};

/** A timer in an open lunch (issue 115): its start is where the pause began. */
export const pausedTimer: Timer = {
	...timer,
	start: Date.UTC(2026, 10, 25, 11, 0),
	pausedSince: Date.UTC(2026, 10, 25, 11, 0),
	pauseKind: 'lunch'
};

export const settings: Settings = {
	...DEFAULT_SETTINGS,
	noTimerBy: null,
	flexWarning: 600,
	timerNotice: 'allDay',
	remindOverSchedule: false,
	remindCertificate: false,
	remindSickPayEnd: false,
	remindSickLeaveEnd: false
};

// [name, codec, value, id, parent id]
export const roundTrips: [string, Codec<never>, unknown, string, string?][] = [
	[
		'assignment',
		assignmentCodec as Codec<never>,
		assignment({
			endDate: '2026-12-31',
			standardDay: [
				{ start: '08:00', end: '17:00', codeId: 'c1' },
				{ start: '12:00', end: '12:30', codeId: '', kind: 'pause' }
			],
			employerId: 'g1',
			customerId: 'k1'
		}),
		'a1'
	],
	[
		'internal assignment',
		assignmentCodec as Codec<never>,
		assignment({
			id: 'internt-g1',
			name: 'Internt',
			terms: [{ from: '2026-01-01', scopePercent: 0, workdayMinutes: 480 }],
			employerId: 'g1',
			internal: true
		}),
		'internt-g1'
	],
	[
		'employer',
		employerCodec as Codec<never>,
		{
			id: 'g1',
			name: 'Exempelkonsult AB',
			suggestionMode: 'actualQuarter',
			archived: true,
			order: 2,
			terms: [
				{ from: '2026-01-05', scopePercent: 100, workdayMinutes: 480 },
				{ from: '2026-09-01', scopePercent: 80, workdayMinutes: 465 }
			],
			endDate: '2027-03-31',
			openingFlex: -150
		},
		'g1'
	],
	[
		'customer',
		customerCodec as Codec<never>,
		{ id: 'k1', name: 'Kund A', archived: true, order: 1 },
		'k1'
	],
	['time code', codeCodec as Codec<never>, code('c1', { billable: false, order: 2 }), 'c1', 'a1'],
	[
		'receiver',
		legacyReceiverCodec as Codec<never>,
		receiver({ party: { kind: 'customer', id: 'k1' } }),
		'r1',
		'a1'
	],
	[
		'absence type',
		absenceTypeCodec as Codec<never>,
		{ id: 'komptid', name: 'Komptid', counting: 'flexWithdrawal', archived: false, order: 1 },
		'komptid'
	],
	[
		'free day',
		freeDayCodec as Codec<never>,
		{ date: '2026-12-24', free: false, name: 'Julafton' },
		'2026-12-24'
	],
	[
		'interval entry',
		entryCodec as Codec<never>,
		{ ...work('2026-11-25', '08:00', '17:00'), id: 'e1', note: 'Möte' },
		'e1'
	],
	[
		'whole-day entry',
		entryCodec as Codec<never>,
		{ ...absentAllDay('2026-11-25', 'semester'), id: 'e2' },
		'e2'
	],
	[
		'absence in minutes',
		entryCodec as Codec<never>,
		{ ...absentFor('2026-11-25', 293, 'sjukdom'), id: 'e3' },
		'e3'
	],
	['timer', timerCodec as Codec<never>, timer, 'timer'],
	['paused timer', timerCodec as Codec<never>, pausedTimer, 'timer'],
	['pause', pauseCodec as Codec<never>, { date: '2026-11-25' }, '2026-11-25'],
	[
		'break',
		breakCodec as Codec<never>,
		{
			id: 'timer-1795604400000',
			start: Date.UTC(2026, 10, 25, 11, 0),
			end: Date.UTC(2026, 10, 25, 11, 40),
			kind: 'lunch'
		},
		'timer-1795604400000'
	],
	[
		'sick leave',
		sickLeaveCodec as Codec<never>,
		sickLeave({
			to: '2027-02-28',
			steps: [
				{ from: '2027-01-11', percent: 100, weekdays: [null, null, null, null, null] },
				{ from: '2027-01-25', percent: 50, weekdays: [null, null, 240, 0, 0] }
			],
			exceptDates: ['2027-02-01'],
			lastChangeId: 'logg-3'
		}),
		's1'
	],
	[
		'sick leave of an assignment',
		sickLeaveCodec as Codec<never>,
		sickLeave({ id: 's2', employerId: null, assignmentId: 'a1' }),
		's2'
	],
	[
		'draft report',
		legacyReportCodec as Codec<never>,
		report('2026-W48', 'draft', [60, 0, 0, 0, 0, 0, 0]),
		'a1_r1_2026-W48'
	],
	['sent report', legacyReportCodec as Codec<never>, sent, 'a1_r1_2026-W48'],
	[
		'scoped receiver',
		receiverCodec as Codec<never>,
		scopedReceiver({
			scope: { kind: 'customer', id: 'k1' },
			suggestionMode: 'actualQuarter',
			archived: true,
			order: 3
		}),
		'm1'
	],
	[
		'draft period report',
		reportCodec as Codec<never>,
		receiverReport('2026-12-28', '2026-12-31', 'draft', {
			mode: 'actualQuarter',
			overrides: [{ rowId: 'R-arbete', date: '2026-12-29', minutes: 450 }]
		}),
		'm1_2026-12-28'
	],
	['sent period report', reportCodec as Codec<never>, sentPeriod, 'm1_2026-11-23'],
	['settings', settingsCodec as Codec<never>, settings, 'settings'],
	[
		'device',
		deviceCodec as Codec<never>,
		{ id: 'd1', fcmToken: 'token-1', label: 'Telefon', kind: 'android' },
		'd1'
	]
];

/** What Firestore gives back: the stored fields plus the common ones. */
export const stored = (data: object) => ({
	...data,
	schemaVersion: 1,
	createdAt: Timestamp.fromMillis(0),
	updatedAt: Timestamp.fromMillis(0)
});
