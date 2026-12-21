import { Timestamp } from 'firebase/firestore';
import { describe, expect, it } from 'vitest';
import { assignment, code, receiver, work } from '../domain/testdata.ts';
import {
	absenceTypeCodec,
	assignmentCodec,
	changeLogCodec,
	codeCodec,
	type Codec,
	customerCodec,
	employerCodec,
	DEFAULT_SETTINGS,
	deviceCodec,
	entryCodec,
	freeDayCodec,
	legacyReceiverCodec,
	legacyReportCodec,
	legacyReportId,
	isLegacyReportData,
	receiverCodec,
	reportCodec,
	settingsCodec,
	timerCodec
} from './dokument.ts';
import {
	logEntry,
	pausedTimer,
	periodLogEntry,
	roundTrips,
	sent,
	sentPeriod,
	stored,
	timer
} from './fixturer.ts';
import { createMeta, updateMeta, without } from './kodning.ts';

describe('round trip domain → document → domain', () => {
	it.each(roundTrips)('%s', (_, codec, value, id, parent) => {
		const data = codec.toData(value as never);
		expect(codec.fromData(id, stored(data), parent)).toEqual(value);
	});

	it('change log, whose time the server sets', () => {
		const data = changeLogCodec.toData(logEntry);
		expect(data).not.toHaveProperty('at');
		const back = changeLogCodec.fromData('logg-1', {
			...stored(data),
			at: Timestamp.fromMillis(1_000)
		});
		expect(back).toEqual({ ...logEntry, at: 1_000 });
	});
});

describe('receivers and reports per period (ADR 0024)', () => {
	it('keeps the period of a log entry, and writes none for an entry without one', () => {
		const data = changeLogCodec.toData(periodLogEntry);
		expect(data).toMatchObject({ week: null, from: '2026-11-23', to: '2026-11-30' });
		expect(changeLogCodec.fromData('logg-2', { ...stored(data), at: 0 })).toEqual(periodLogEntry);
		expect(changeLogCodec.toData(logEntry)).not.toHaveProperty('from');
		expect(
			changeLogCodec.fromData('logg-1', stored(changeLogCodec.toData(logEntry)))
		).not.toHaveProperty('to');
	});

	it('tells a report per week from a report per period by its fields', () => {
		expect(isLegacyReportData(legacyReportCodec.toData(sent))).toBe(true);
		expect(isLegacyReportData(reportCodec.toData(sentPeriod))).toBe(false);
	});

	it('stores the snapshot’s time as a Firestore timestamp and nothing for a draft', () => {
		expect(reportCodec.toData(sentPeriod).snapshot.sentAt).toBeInstanceOf(Timestamp);
		expect(reportCodec.toData({ ...sentPeriod, snapshot: null }).snapshot).toBeNull();
	});

	it('reads a report with odd fields without losing the rest', () => {
		const data = {
			...reportCodec.toData(sentPeriod),
			status: 'archived',
			lines: [{ rowId: 'R-arbete', minutesPerDay: [60, 'x', 30.4] }, 'skräp'],
			overrides: [{ rowId: 'R-arbete', date: '2026-11-27' }],
			byAssignment: { a1: 90, a2: 'många' }
		};
		expect(reportCodec.fromData('m1_2026-11-23', data)).toMatchObject({
			// An unknown status is read as sent, the state that allows the least.
			status: 'sent',
			lines: [
				{ rowId: 'R-arbete', minutesPerDay: [60, 0, 30] },
				{ rowId: '', minutesPerDay: [] }
			],
			overrides: [{ rowId: 'R-arbete', date: '2026-11-27', minutes: 0 }],
			byAssignment: { a1: 90 }
		});
	});

	it('reads a receiver with an unknown scope as one assignment, the scope that gets the least', () => {
		expect(receiverCodec.fromData('m1', { scope: { kind: 'world', id: 'g1' } }).scope).toEqual({
			kind: 'assignment',
			id: 'g1'
		});
		expect(receiverCodec.fromData('m1', {})).toMatchObject({
			scope: { kind: 'assignment', id: '' },
			rows: [],
			mapping: {},
			breakAtMonthEnd: false,
			// A receiver from before the field begins with the current week.
			firstFrom: null
		});
		expect(receiverCodec.fromData('m1', { firstFrom: '2026-12-14' }).firstFrom).toBe('2026-12-14');
		expect(receiverCodec.toData(receiverCodec.fromData('m1', {}))).not.toHaveProperty('id');
	});
});

describe('stored documents', () => {
	it('keep ids and parents in the path, not in the document', () => {
		expect(codeCodec.toData(code('c1'))).not.toHaveProperty('id');
		expect(codeCodec.toData(code('c1'))).not.toHaveProperty('assignmentId');
		expect(freeDayCodec.toData({ date: '2026-12-24', free: true, name: 'X' })).toEqual({
			free: true,
			name: 'X',
			lastChangeId: null
		});
	});

	it('write the settings that alter the flex without a log entry, and read past the field', () => {
		const data = assignmentCodec.toData(assignment());
		expect(data.lastChangeId).toBeNull();
		expect(legacyReceiverCodec.toData(receiver()).lastChangeId).toBeNull();
		expect(assignmentCodec.fromData('a1', stored({ ...data, lastChangeId: 'logg-1' }))).toEqual(
			assignment()
		);
	});

	it('store instants as Firestore timestamps', () => {
		const data = entryCodec.toData(work('2026-11-25', '08:00', '09:00'));
		expect(data.time.start).toBeInstanceOf(Timestamp);
		expect(legacyReportCodec.toData(sent).snapshot.sentAt).toBeInstanceOf(Timestamp);
	});

	it('get schemaVersion and server times from the meta helpers', () => {
		expect(createMeta()).toMatchObject({ schemaVersion: 1 });
		expect(Object.keys(createMeta()).sort()).toEqual(['createdAt', 'schemaVersion', 'updatedAt']);
		expect(Object.keys(updateMeta()).sort()).toEqual(['schemaVersion', 'updatedAt']);
	});

	it('build the report id from assignment, receiver and week', () => {
		expect(legacyReportId('a1', 'r1', '2026-W48')).toBe('a1_r1_2026-W48');
	});

	it('copy without the given keys and leave the original', () => {
		const value = { id: 'x', name: 'y' };
		expect(without(value, 'id')).toEqual({ name: 'y' });
		expect(value).toEqual({ id: 'x', name: 'y' });
	});
});

describe('tolerant reading', () => {
	it('ignores unknown fields', () => {
		const data = { ...assignmentCodec.toData(assignment()), color: 'blue', schemaVersion: 2 };
		expect(assignmentCodec.fromData('a1', data)).toEqual(assignment());
	});

	it.each([
		['assignment', assignmentCodec as Codec<never>],
		['code', codeCodec as Codec<never>],
		['receiver', legacyReceiverCodec as Codec<never>],
		['absence type', absenceTypeCodec as Codec<never>],
		['free day', freeDayCodec as Codec<never>],
		['entry', entryCodec as Codec<never>],
		['timer', timerCodec as Codec<never>],
		['report', legacyReportCodec as Codec<never>],
		['report per period', reportCodec as Codec<never>],
		['receiver on the top level', receiverCodec as Codec<never>],
		['change log', changeLogCodec as Codec<never>],
		['settings', settingsCodec as Codec<never>],
		['device', deviceCodec as Codec<never>],
		['employer', employerCodec as Codec<never>],
		['customer', customerCodec as Codec<never>]
	])('reads an empty %s document with defaults', (_, codec) => {
		expect(() => codec.fromData('x', {}, 'a1')).not.toThrow();
	});

	it('keeps a pause in the standard day, and reads a slot without kind as a pass (issue 104)', () => {
		const standardDay = [
			{ start: '08:00', end: '17:00', codeId: 'c1' },
			{ start: '12:00', end: '12:30', codeId: '', kind: 'pause' as const }
		];
		const data = assignmentCodec.toData(assignment({ standardDay }));
		expect(assignmentCodec.fromData('a1', data).standardDay).toEqual(standardDay);
		const odd = {
			...data,
			standardDay: [{ start: '08:00', end: '17:00', codeId: 'c1', kind: 'x' }]
		};
		expect(assignmentCodec.fromData('a1', odd).standardDay).toEqual([standardDay[0]]);
	});

	it('reads a device from before issue 169 as a browser, and an unknown kind too', () => {
		const old = { fcmToken: 't', label: 'Chrome på dator' };
		expect(deviceCodec.fromData('d1', old).kind).toBe('web');
		expect(deviceCodec.fromData('d1', { ...old, kind: 'iphone' }).kind).toBe('web');
		expect(deviceCodec.fromData('a', { ...old, kind: 'android' }).kind).toBe('android');
	});

	it('reads a timer from before the open pause as running, and writes no pause for it (issue 115)', () => {
		const old = without(timerCodec.toData(timer), 'pausedSince', 'pauseKind');
		expect(timerCodec.fromData('timer', old)).toEqual(timer);
		expect(timerCodec.toData(timer)).toMatchObject({ pausedSince: null, pauseKind: null });
		const odd = { ...timerCodec.toData(pausedTimer), pauseKind: 'fika' };
		expect(timerCodec.fromData('timer', odd)).toEqual({ ...pausedTimer, pauseKind: null });
	});

	it('reads an assignment from before ADR 0024 as not internal, and keeps an internal one', () => {
		const old = without(assignmentCodec.toData(assignment()), 'internal');
		expect(assignmentCodec.fromData('a1', old).internal).toBe(false);
		expect(assignmentCodec.fromData('a1', { ...old, internal: 'ja' }).internal).toBe(false);
		const internal = assignment({ employerId: 'g1', internal: true });
		expect(assignmentCodec.fromData('a1', assignmentCodec.toData(internal))).toEqual(internal);
	});

	it('reads documents from 1.0 without employer, customer or party as null (ADR 0019)', () => {
		const old = without(assignmentCodec.toData(assignment()), 'employerId', 'customerId');
		expect(assignmentCodec.fromData('a1', old)).toMatchObject({
			employerId: null,
			customerId: null
		});
		const oldReceiver = without(legacyReceiverCodec.toData(receiver()), 'party');
		expect(legacyReceiverCodec.fromData('r1', oldReceiver, 'a1').party).toBeNull();
		expect(
			legacyReceiverCodec.fromData(
				'r1',
				{ ...oldReceiver, party: { kind: 'mellanhand', id: 'm1' } },
				'a1'
			).party
		).toBeNull();
		// An employer from before ADR 0021 has no employment: no periods, no end, no balance.
		expect(employerCodec.fromData('g1', {})).toMatchObject({
			suggestionMode: 'fillNorm',
			terms: [],
			endDate: null,
			openingFlex: 0
		});
	});

	it('fills in the defaults the domain expects', () => {
		expect(settingsCodec.fromData('settings', {})).toEqual(DEFAULT_SETTINGS);
		expect(legacyReceiverCodec.fromData('r1', {}, 'a1')).toMatchObject({
			assignmentId: 'a1',
			position: 1,
			suggestionMode: 'fillNorm',
			codes: [],
			mapping: {}
		});
		expect(freeDayCodec.fromData('2026-05-15', {})).toEqual({
			date: '2026-05-15',
			free: true,
			name: ''
		});
	});

	it('reads an unknown report status as sent, the state that allows least', () => {
		expect(legacyReportCodec.fromData('x', { status: 'archived' }).status).toBe('sent');
	});

	it('replaces malformed values instead of failing', () => {
		const back = assignmentCodec.fromData('a1', {
			name: 42,
			terms: 'all',
			openingFlex: 'many',
			archived: 'yes'
		});
		expect(back).toMatchObject({ name: '', terms: [], openingFlex: 0, archived: false });
		const line = legacyReportCodec.fromData('x', {
			lines: [{ receiverCodeId: 'R', minutesPerDay: [60, 'x'] }],
			snapshot: 'none'
		});
		expect(line.lines[0]?.minutesPerDay).toEqual([60, 0, 0, 0, 0, 0, 0]);
		expect(line.snapshot).toBeNull();
	});

	it('reads plain milliseconds as well as timestamps', () => {
		const back = entryCodec.fromData('e', {
			time: { kind: 'interval', start: 1000, end: Timestamp.fromMillis(2000) }
		});
		expect(back.time).toEqual({ kind: 'interval', start: 1000, end: 2000 });
	});

	it('drops non-string values from maps and keeps explicit nulls in settings', () => {
		expect(legacyReceiverCodec.fromData('r', { mapping: { c1: 'R', c2: 3 } }).mapping).toEqual({
			c1: 'R'
		});
		expect(settingsCodec.fromData('s', { noTimerBy: null }).noTimerBy).toBeNull();
		expect(changeLogCodec.fromData('l', { before: [1], after: 'x' })).toMatchObject({
			before: null,
			after: null
		});
	});

	it('reads a restore from a file in the change log (issue 57)', () => {
		expect(
			changeLogCodec.fromData('l', {
				path: '*',
				action: 'restore',
				after: { paths: ['entries/e1'], exportedAt: '2026-11-26T09:00:00.000Z' }
			})
		).toMatchObject({ action: 'restore', after: { paths: ['entries/e1'] } });
	});
});
