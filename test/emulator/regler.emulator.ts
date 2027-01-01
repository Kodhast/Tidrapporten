import {
	assertFails,
	assertSucceeds,
	initializeTestEnvironment,
	type RulesTestEnvironment
} from '@firebase/rules-unit-testing';
import {
	collection,
	deleteDoc,
	doc,
	getDoc,
	getDocs,
	query,
	serverTimestamp,
	setDoc,
	Timestamp,
	updateDoc,
	where,
	writeBatch,
	type DocumentData,
	type Firestore
} from 'firebase/firestore';
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
	absenceTypeCodec,
	assignmentCodec,
	breakCodec,
	sickLeaveCodec,
	codeCodec,
	customerCodec,
	deviceCodec,
	employerCodec,
	entryCodec,
	freeDayCodec,
	legacyReceiverCodec,
	legacyReportCodec,
	receiverCodec,
	reportCodec,
	settingsCodec,
	timerCodec,
	DEFAULT_SETTINGS
} from '../../src/data/dokument.ts';
import { createMeta, updateMeta, without } from '../../src/data/kodning.ts';
import {
	ensureDefaultAbsenceTypes,
	saveAbsenceType,
	saveAssignment,
	saveCustomer,
	saveEmployer,
	saveFirstAssignment,
	saveFreeDay,
	saveReceiver
} from '../../src/data/installningar.ts';
import {
	addEntries,
	LockedChangeError,
	saveEntries,
	saveEntry,
	saveReport,
	saveSickLeave,
	pauseTimer,
	startTimer,
	stopPausedTimer,
	stopSick,
	stopTimer,
	switchTimer,
	moveTimerStart,
	startOpenPause,
	savePause,
	deleteTimerPause,
	movePause,
	TimerChangedError,
	undoStopSick
} from '../../src/data/skrivning.ts';
import { timerEntry } from '../../src/domain/timer.ts';
import { startDocuments } from '../../src/domain/komigang.ts';
import { dateOf, startOfDay } from '../../src/domain/tid.ts';
import {
	absentFor,
	assignment,
	code,
	employer,
	receiver,
	receiverReport,
	report,
	scopedReceiver,
	sickLeave,
	work
} from '../../src/domain/testdata.ts';
import {
	deleteDraft,
	PeriodTakenError,
	saveDraft,
	savePeriodReport,
	ReceiverChangedError,
	saveScopedReceiver,
	sendPeriodReport,
	unlockPeriodReport
} from '../../src/data/periodrapporter.ts';
import { removeDevice, saveDevice, saveSettings } from '../../src/data/paminnelser.ts';
import type { Break, Entry, LegacyReport, Report, SickLeave } from '../../src/domain/types.ts';
import { EMULATOR_HOST, EMULATOR_PORTS, EMULATOR_PROJECT_ID } from '../../src/firebase/config.ts';

// Made-up users and data only.
const OWNER = 'testperson-1';
const OTHER = 'testperson-2';

const lunchBreak: Break = {
	id: 'b1',
	start: Date.UTC(2026, 10, 25, 11),
	end: Date.UTC(2026, 10, 25, 11, 40),
	kind: 'lunch'
};

let env: RulesTestEnvironment;

beforeAll(async () => {
	env = await initializeTestEnvironment({
		projectId: EMULATOR_PROJECT_ID,
		firestore: {
			host: EMULATOR_HOST,
			port: EMULATOR_PORTS.firestore,
			rules: readFileSync(new URL('../../firestore.rules', import.meta.url), 'utf8')
		}
	});
});

beforeEach(() => env.clearFirestore());

afterAll(() => env.cleanup());

const owner = (): Firestore => env.authenticatedContext(OWNER).firestore() as unknown as Firestore;
const other = (): Firestore => env.authenticatedContext(OTHER).firestore() as unknown as Firestore;
const anonymous = (): Firestore => env.unauthenticatedContext().firestore() as unknown as Firestore;

const at = (db: Firestore, path: string, uid = OWNER) => doc(db, 'users', uid, path);
const create = (db: Firestore, path: string, data: DocumentData) =>
	setDoc(at(db, path), { ...data, ...createMeta() });

const breakAt = async (db: Firestore, id: string): Promise<Break | null> => {
	const snapshot = await getDoc(at(db, `breaks/${id}`));
	return snapshot.exists() ? breakCodec.fromData(snapshot.id, snapshot.data()) : null;
};

const denied = (promise: Promise<unknown>) => expect(assertFails(promise)).resolves.toBeDefined();
const allowed = (promise: Promise<unknown>) =>
	expect(assertSucceeds(promise)).resolves.toBeUndefined();

/** A changeLog entry as the data layer writes it. */
const logEntry = (overrides: DocumentData = {}): DocumentData => ({
	at: serverTimestamp(),
	path: 'entries/e1',
	action: 'update',
	week: '2026-W48',
	before: { note: '' },
	after: { note: 'x' },
	reason: '',
	by: 'app',
	...createMeta(),
	...overrides
});

let logCount = 0;

/**
 * Writes a setting together with a new log entry for it, as ADR 0016 requires for the changes
 * that alter the flex: a create, or an update when `update` is set.
 */
const logged = (
	db: Firestore,
	path: string,
	data: DocumentData,
	update = false,
	logOverrides: DocumentData = {}
) => {
	const logId = `l-${++logCount}`;
	const batch = writeBatch(db);
	batch.set(
		at(db, `changeLog/${logId}`),
		logEntry({
			path,
			action: update ? 'update' : 'create',
			week: null,
			before: update ? { before: true } : null,
			after: { after: true },
			...logOverrides
		})
	);
	const value = { ...data, lastChangeId: logId };
	if (update) batch.update(at(db, path), { ...value, ...updateMeta() });
	else batch.set(at(db, path), { ...value, ...createMeta() });
	return batch.commit();
};

/** Receivers, free days and sick leaves are logged when they are created (ADR 0016, 0025). */
const loggedOnCreate = (path: string) => /receivers|freeDays|sickLeaves/.test(path);

/** Creates any valid document, with a log entry where the rules need one. */
const createAny = (db: Firestore, path: string, data: DocumentData) =>
	loggedOnCreate(path) ? logged(db, path, data) : create(db, path, data);

// A valid document of every kind, written as the data layer writes it.
const valid: [string, DocumentData][] = [
	['assignments/a1', assignmentCodec.toData(assignment({ employerId: 'g1', customerId: 'k1' }))],
	[
		'employers/g1',
		employerCodec.toData({
			id: 'g1',
			name: 'Exempelkonsult AB',
			suggestionMode: 'fillNorm',
			archived: false,
			order: 0,
			terms: [{ from: '2026-01-05', scopePercent: 100, workdayMinutes: 480 }],
			endDate: null,
			openingFlex: 0
		})
	],
	['customers/k1', customerCodec.toData({ id: 'k1', name: 'Kund A', archived: false, order: 0 })],
	['assignments/a1/codes/c1', codeCodec.toData(code('c1'))],
	['assignments/a1/receivers/r1', legacyReceiverCodec.toData(receiver())],
	[
		'absenceTypes/semester',
		absenceTypeCodec.toData({
			id: 'semester',
			name: 'Semester',
			counting: 'fillsNorm',
			archived: false,
			order: 0
		})
	],
	[
		'freeDays/2026-12-24',
		freeDayCodec.toData({ date: '2026-12-24', free: false, name: 'Julafton' })
	],
	['entries/e1', entryCodec.toData(work('2026-11-25', '08:00', '17:00'))],
	['pauses/2026-11-25', {}],
	['breaks/b1', breakCodec.toData(lunchBreak)],
	['sickLeaves/s1', sickLeaveCodec.toData(sickLeave())],
	[
		'reports/a1_r1_2026-W48',
		legacyReportCodec.toData(report('2026-W48', 'draft', [60, 0, 0, 0, 0, 0, 0]))
	],
	[
		'devices/d1',
		deviceCodec.toData({ id: 'd1', fcmToken: 'token-1', label: 'Telefon', kind: 'web' })
	],
	[
		'state/timer',
		timerCodec.toData({
			assignmentId: 'a1',
			subject: { kind: 'code', codeId: 'c1' },
			start: Date.UTC(2026, 10, 25, 7)
		})
	],
	['state/settings', settingsCodec.toData(DEFAULT_SETTINGS)]
];

/** The valid document at the path. */
const validAt = (path: string): DocumentData => valid.find(([p]) => p === path)![1];

describe('only the owner', () => {
	it.each(valid)('can create, read and update %s', async (path, data) => {
		await allowed(createAny(owner(), path, data));
		await expect(assertSucceeds(getDoc(at(owner(), path)))).resolves.toBeDefined();
		// A free day and a sick leave are logged on every write; the others keep the fields that need a log.
		await allowed(
			/^(freeDays|sickLeaves)/.test(path)
				? logged(owner(), path, data, true)
				: updateDoc(at(owner(), path), { ...data, ...updateMeta() })
		);
	});

	it('takes an assignment whose standard day has a pause (issue 104)', async () => {
		const standardDay = [
			{ start: '08:00', end: '17:00', codeId: 'c1' },
			{ start: '12:00', end: '12:30', codeId: '', kind: 'pause' as const }
		];
		await allowed(
			createAny(owner(), 'assignments/a1', assignmentCodec.toData(assignment({ standardDay })))
		);
	});

	it('takes an internal assignment only with an employer and no customer, and never changes which it is (ADR 0024)', async () => {
		const internal = assignmentCodec.toData(assignment({ employerId: 'g1', internal: true }));
		await allowed(createAny(owner(), 'assignments/i1', internal));
		await allowed(updateDoc(at(owner(), 'assignments/i1'), { name: 'Internt', ...updateMeta() }));
		await denied(updateDoc(at(owner(), 'assignments/i1'), { internal: false, ...updateMeta() }));
		await denied(updateDoc(at(owner(), 'assignments/i1'), { customerId: 'k1', ...updateMeta() }));
		await denied(createAny(owner(), 'assignments/i2', { ...internal, employerId: null }));
		await denied(createAny(owner(), 'assignments/i2', { ...internal, customerId: 'k1' }));
		await denied(createAny(owner(), 'assignments/i2', { ...internal, internal: 'ja' }));
		// An ordinary assignment, also one saved before the field, does not become internal.
		const plain = assignmentCodec.toData(assignment({ employerId: 'g1' }));
		await allowed(createAny(owner(), 'assignments/a1', without(plain, 'internal')));
		await allowed(updateDoc(at(owner(), 'assignments/a1'), { ...plain, ...updateMeta() }));
		await denied(updateDoc(at(owner(), 'assignments/a1'), { internal: true, ...updateMeta() }));
	});

	it('still takes an assignment and a receiver from a 1.0 client without the new fields', async () => {
		const old = without(
			assignmentCodec.toData(assignment()),
			'employerId',
			'customerId',
			'internal'
		);
		await allowed(createAny(owner(), 'assignments/a1', old));
		await allowed(updateDoc(at(owner(), 'assignments/a1'), { ...old, ...updateMeta() }));
		const oldReceiver = without(legacyReceiverCodec.toData(receiver()), 'party');
		await allowed(createAny(owner(), 'assignments/a1/receivers/r1', oldReceiver));
	});

	it('takes an employer from before ADR 0021, and its first write with the defaults is no change', async () => {
		const old = without(validAt('employers/g1'), 'terms', 'endDate', 'openingFlex', 'lastChangeId');
		await allowed(createAny(owner(), 'employers/g1', old));
		await allowed(
			updateDoc(at(owner(), 'employers/g1'), {
				...old,
				name: 'Nytt namn',
				terms: [],
				endDate: null,
				openingFlex: 0,
				lastChangeId: null,
				...updateMeta()
			})
		);
		await denied(
			updateDoc(at(owner(), 'employers/g1'), {
				...old,
				terms: [{ from: '2026-01-05', scopePercent: 100, workdayMinutes: 480 }],
				...updateMeta()
			})
		);
		await denied(
			updateDoc(at(owner(), 'employers/g1'), { ...old, openingFlex: 1.5, ...updateMeta() })
		);
	});

	it.each(valid)(
		'is alone with %s: others and signed-out users are refused',
		async (path, data) => {
			await env.withSecurityRulesDisabled((ctx) =>
				setDoc(doc(ctx.firestore(), 'users', OWNER, path), { ...data, schemaVersion: 1 })
			);
			for (const db of [other(), anonymous()]) {
				await denied(getDoc(at(db, path)));
				await denied(setDoc(at(db, path), { ...data, ...createMeta() }));
				await denied(deleteDoc(at(db, path)));
			}
		}
	);

	it('cannot write into another user’s tree, even with valid data', async () => {
		await denied(
			setDoc(at(owner(), 'assignments/a1', OTHER), {
				...assignmentCodec.toData(assignment()),
				...createMeta()
			})
		);
	});

	it('cannot list another user’s entries', async () => {
		await denied(getDocs(collection(other(), 'users', OWNER, 'entries')));
		await expect(
			assertSucceeds(getDocs(collection(owner(), 'users', OWNER, 'entries')))
		).resolves.toBeDefined();
	});

	it('is refused in its own tree when signed in some other way than the login Worker', async () => {
		const anonymousSignIn = env
			.authenticatedContext(OWNER, { firebase: { sign_in_provider: 'anonymous', identities: {} } })
			.firestore() as unknown as Firestore;
		await denied(create(anonymousSignIn, 'entries/e1', validAt('entries/e1')));
		await env.withSecurityRulesDisabled((ctx) =>
			setDoc(doc(ctx.firestore(), 'users', OWNER, 'entries/e1'), { ...validAt('entries/e1') })
		);
		await denied(getDoc(at(anonymousSignIn, 'entries/e1')));
	});

	it('cannot use the user document itself', async () => {
		await denied(setDoc(doc(owner(), 'users', OWNER), { name: 'x' }));
		await denied(getDoc(doc(owner(), 'users', OWNER)));
	});
});

describe('field validation', () => {
	const entry = entryCodec.toData(work('2026-11-25', '08:00', '17:00'));
	const start = Timestamp.fromMillis(Date.UTC(2026, 10, 25, 7));

	it.each([
		['an extra field', 'entries/e1', { ...entry, extra: 'x' }],
		[
			'a missing field',
			'entries/e1',
			{ assignmentId: 'a1', subject: entry.subject, time: entry.time }
		],
		['a note over 500 characters', 'entries/e1', { ...entry, note: 'x'.repeat(501) }],
		[
			'an end before the start',
			'entries/e1',
			{
				...entry,
				time: { kind: 'interval', start, end: Timestamp.fromMillis(start.toMillis() - 60_000) }
			}
		],
		[
			'an interval over 24 hours',
			'entries/e1',
			{
				...entry,
				time: {
					kind: 'interval',
					start,
					end: Timestamp.fromMillis(start.toMillis() + 25 * 3_600_000)
				}
			}
		],
		[
			'a whole day on an internal code',
			'entries/e1',
			{ ...entry, time: { kind: 'allDay', date: '2026-11-25' } }
		],
		[
			'absence in minutes on an internal code',
			'entries/e1',
			{ ...entry, time: { kind: 'duration', date: '2026-11-25', minutes: 300 } }
		],
		...[0, 1441, 7.5, '300'].map(
			(minutes) =>
				[
					`absence of ${JSON.stringify(minutes)} minutes`,
					'entries/e1',
					{
						...entry,
						subject: { kind: 'absence', absenceTypeId: 'sjukdom' },
						time: { kind: 'duration', date: '2026-11-25', minutes }
					}
				] as [string, string, DocumentData]
		),
		[
			'an unknown subject kind',
			'entries/e1',
			{ ...entry, subject: { kind: 'other', codeId: 'c1' } }
		],
		[
			'an interval before 2020',
			'entries/e1',
			{ ...entryCodec.toData(work('2019-12-31', '08:00', '17:00')) }
		],
		[
			'an interval more than a year ahead',
			'entries/e1',
			{ ...entryCodec.toData(work('2028-01-10', '08:00', '17:00')) }
		],
		[
			'a timer that starts days ahead',
			'state/timer',
			timerCodec.toData({
				assignmentId: 'a1',
				subject: { kind: 'code', codeId: 'c1' },
				start: Date.now() + 3 * 86_400_000
			})
		],
		[
			'an open pause that does not begin at the start',
			'state/timer',
			timerCodec.toData({
				assignmentId: 'a1',
				subject: { kind: 'code', codeId: 'c1' },
				start: Date.now() - 60_000,
				pausedSince: Date.now() - 120_000,
				pauseKind: 'lunch'
			})
		],
		[
			'an open pause of an unknown kind',
			'state/timer',
			{
				...timerCodec.toData({
					assignmentId: 'a1',
					subject: { kind: 'code', codeId: 'c1' },
					start: Date.now() - 60_000,
					pausedSince: Date.now() - 60_000
				}),
				pauseKind: 'fika'
			}
		],
		['a number as a name', 'assignments/a1', { ...assignmentCodec.toData(assignment()), name: 42 }],
		[
			'an employer id that is no id',
			'assignments/a1',
			{ ...assignmentCodec.toData(assignment()), employerId: 'g/1' }
		],
		[
			'an employer without a name',
			'employers/g1',
			{ name: '', suggestionMode: 'fillNorm', archived: false, order: 0 }
		],
		[
			'an employer with an unknown suggestion',
			'employers/g1',
			{ name: 'Exempelkonsult AB', suggestionMode: 'gissa', archived: false, order: 0 }
		],
		[
			'a customer with an extra field',
			'customers/k1',
			{ name: 'Kund A', archived: false, order: 0, pris: 1 }
		],
		[
			'a name over 100 characters',
			'assignments/a1',
			{ ...assignmentCodec.toData(assignment()), name: 'x'.repeat(101) }
		],
		[
			'an end date before the start',
			'assignments/a1',
			{ ...assignmentCodec.toData(assignment()), endDate: '2025-12-31' }
		],
		[
			'a malformed day',
			'assignments/a1',
			{ ...assignmentCodec.toData(assignment()), startDate: '1 jan' }
		],
		[
			'month 13',
			'assignments/a1',
			{ ...assignmentCodec.toData(assignment()), startDate: '2026-13-01' }
		],
		['an id with an underscore', 'entries/e1', { ...entry, assignmentId: 'a_1' }],
		['an empty id', 'entries/e1', { ...entry, assignmentId: '' }],
		['no terms', 'assignments/a1', { ...assignmentCodec.toData(assignment()), terms: [] }],
		[
			'a decimal flex balance',
			'assignments/a1',
			{ ...assignmentCodec.toData(assignment()), openingFlex: 1.5 }
		],
		[
			'position 0',
			'assignments/a1/receivers/r1',
			{ ...legacyReceiverCodec.toData(receiver()), position: 0 }
		],
		[
			'a receiver linked to an unknown kind of party',
			'assignments/a1/receivers/r1',
			{ ...legacyReceiverCodec.toData(receiver()), party: { kind: 'mellanhand', id: 'm1' } }
		],
		[
			'a receiver linked without an id',
			'assignments/a1/receivers/r1',
			{ ...legacyReceiverCodec.toData(receiver()), party: { kind: 'customer', id: null } }
		],
		[
			'a receiver link with an extra key',
			'assignments/a1/receivers/r1',
			{
				...legacyReceiverCodec.toData(receiver()),
				party: { kind: 'customer', id: 'k1', namn: 'x' }
			}
		],
		[
			'an unknown suggestion mode',
			'assignments/a1/receivers/r1',
			{ ...legacyReceiverCodec.toData(receiver()), suggestionMode: 'all' }
		],
		[
			'an unknown counting',
			'absenceTypes/x',
			{ name: 'X', counting: 'bonus', archived: false, order: 0 }
		],
		['a free day under a malformed id', 'freeDays/julafton', { free: true, name: 'Jul' }],
		['a pause with data', 'pauses/2026-11-25', { note: 'lunch' }],
		[
			'a pause of its own without a kind',
			'breaks/b1',
			without(breakCodec.toData(lunchBreak), 'kind')
		],
		[
			'a pause of its own of an unknown kind',
			'breaks/b1',
			{ ...breakCodec.toData(lunchBreak), kind: 'fika' }
		],
		[
			'a pause of its own that ends where it begins',
			'breaks/b1',
			breakCodec.toData({ ...lunchBreak, end: lunchBreak.start })
		],
		[
			'a pause of its own longer than 24 hours',
			'breaks/b1',
			breakCodec.toData({ ...lunchBreak, end: lunchBreak.start + 24 * 3_600_000 + 60_000 })
		],
		[
			'a pause of its own with an extra field',
			'breaks/b1',
			{ ...breakCodec.toData(lunchBreak), note: 'x' }
		],
		[
			'a pause of its own with a number for its start',
			'breaks/b1',
			{ ...breakCodec.toData(lunchBreak), start: 1 }
		],
		[
			'a malformed clock time',
			'state/settings',
			{ ...settingsCodec.toData(DEFAULT_SETTINGS), noTimerBy: '25:00' }
		],
		[
			'a negative flex warning',
			'state/settings',
			{ ...settingsCodec.toData(DEFAULT_SETTINGS), flexWarning: -1 }
		],
		[
			'a sick leave’s reminder that is no switch',
			'state/settings',
			{ ...settingsCodec.toData(DEFAULT_SETTINGS), remindCertificate: 'ja' }
		],
		['an empty device token', 'devices/d1', { fcmToken: '', label: 'Telefon' }],
		['an unknown device kind', 'devices/d1', { fcmToken: 't', label: 'Telefon', kind: 'ios' }],
		[
			'an unknown timer notice',
			'state/settings',
			{ ...settingsCodec.toData(DEFAULT_SETTINGS), timerNotice: 'weekly' }
		]
	] as [string, string, DocumentData][])('refuses %s', async (_, path, data) => {
		await denied(create(owner(), path, data));
	});

	it('refuses a document without server times or schemaVersion', async () => {
		await denied(setDoc(at(owner(), 'entries/e1'), { ...entry, schemaVersion: 1 }));
		await denied(
			setDoc(at(owner(), 'entries/e1'), {
				...entry,
				schemaVersion: 1,
				createdAt: Timestamp.fromMillis(0),
				updatedAt: serverTimestamp()
			})
		);
		await denied(
			setDoc(at(owner(), 'entries/e1'), { ...entry, ...createMeta(), schemaVersion: 0 })
		);
	});

	it('keeps createdAt on update', async () => {
		await create(owner(), 'entries/e1', entry);
		await denied(updateDoc(at(owner(), 'entries/e1'), { note: 'x', createdAt: serverTimestamp() }));
		await expect(
			assertSucceeds(updateDoc(at(owner(), 'entries/e1'), { note: 'x', ...updateMeta() }))
		).resolves.toBeUndefined();
	});

	it('refuses an update that breaks a valid document', async () => {
		await create(owner(), 'entries/e1', entry);
		await denied(updateDoc(at(owner(), 'entries/e1'), { note: 'x'.repeat(501), ...updateMeta() }));
		await denied(updateDoc(at(owner(), 'entries/e1'), { extra: 1, ...updateMeta() }));
	});

	it('lets nobody delete assignments, codes, receivers, absence types or settings', async () => {
		for (const [path, data] of valid.filter(([p]) =>
			/^(assignments|absenceTypes|state\/settings)/.test(p)
		)) {
			await createAny(owner(), path, data);
			await denied(deleteDoc(at(owner(), path)));
		}
	});
});

describe('the change log', () => {
	const log = logEntry;

	it('can be created', async () => {
		await expect(
			assertSucceeds(setDoc(at(owner(), 'changeLog/l1'), log()))
		).resolves.toBeUndefined();
	});

	it('can be asked for by the period’s first day, by the owner only (issue 218)', async () => {
		const period = { week: null, from: '2026-12-14', to: '2026-12-20' };
		await setDoc(at(owner(), 'changeLog/l1'), log(period));
		await setDoc(at(owner(), 'changeLog/l2'), log());
		const asked = (db: Firestore) =>
			getDocs(
				query(
					collection(db, `users/${OWNER}/changeLog`),
					where('from', '>=', '2026-12-01'),
					where('from', '<=', '2026-12-20')
				)
			);
		expect((await asked(owner())).docs.map((d) => d.id)).toEqual(['l1']);
		await denied(asked(other()));
	});

	it('can never be changed or deleted', async () => {
		await setDoc(at(owner(), 'changeLog/l1'), log());
		await denied(updateDoc(at(owner(), 'changeLog/l1'), { reason: 'ändrad', ...updateMeta() }));
		await denied(deleteDoc(at(owner(), 'changeLog/l1')));
	});

	it.each([
		['written by claude', { by: 'claude' }],
		['with its own time', { at: Timestamp.fromMillis(0) }],
		['with an unknown action', { action: 'drop' }],
		['with a reason over 500 characters', { reason: 'x'.repeat(501) }],
		['with week 54', { week: '2026-W54' }],
		['with week 00', { week: '2026-W00' }],
		[
			'with a before of more than 50 fields',
			{ before: Object.fromEntries(Array.from({ length: 51 }, (_, i) => [`f${i}`, i])) }
		],
		['with an extra field', { extra: 1 }]
	])('refuses an entry %s', async (_, overrides) => {
		await denied(setDoc(at(owner(), 'changeLog/l1'), log(overrides)));
	});
});

describe('locking reports', () => {
	const id = 'a1_r1_2026-W48';
	const draft = (): LegacyReport => ({
		...report('2026-W48', 'draft', [480, 480, 480, 480, 480, 0, 0])
	});
	const sent = (): LegacyReport => ({
		...draft(),
		status: 'sent',
		snapshot: {
			sentAt: Date.UTC(2026, 10, 27, 14),
			assignmentName: 'Exempeluppdraget',
			receiverName: 'Mottagare ett',
			codeNames: { 'R-arbete': 'Arbete' },
			actualMinutes: 2490
		}
	});
	const ref = () => at(owner(), `reports/${id}`);
	const write = (r: LegacyReport) =>
		updateDoc(ref(), { ...legacyReportCodec.toData(r), ...updateMeta() });

	/** A write of the report together with a log entry, as one batch. */
	const withLog = async (r: LegacyReport, logId: string, logOverrides: DocumentData = {}) => {
		const db = owner();
		const batch = writeBatch(db);
		batch.set(
			at(db, `changeLog/${logId}`),
			logEntry({
				path: `reports/${id}`,
				action: 'unlock',
				before: { status: 'sent' },
				after: { status: r.status },
				reason: 'Fel kod på fredag',
				...logOverrides
			})
		);
		const data = legacyReportCodec.toData({ ...r, lastChangeId: logId });
		// Sending sets the server's time; otherwise the stored snapshot stays.
		const snapshot =
			r.status === 'sent'
				? { ...data.snapshot, sentAt: serverTimestamp() }
				: (await getDoc(ref())).data()?.snapshot;
		batch.update(at(db, `reports/${id}`), { ...data, snapshot, ...updateMeta() });
		return batch.commit();
	};

	const sendIt = async () => {
		await saveReport(owner(), OWNER, id, draft());
		await saveReport(owner(), OWNER, id, sent());
	};

	it('lets a draft be changed, sent and deleted freely', async () => {
		await expect(saveReport(owner(), OWNER, id, draft())).resolves.toMatchObject({
			status: 'draft'
		});
		await expect(
			assertSucceeds(write({ ...draft(), mode: 'actualQuarter' }))
		).resolves.toBeUndefined();
		await expect(assertSucceeds(deleteDoc(ref()))).resolves.toBeUndefined();
		await sendIt();
		expect((await getDoc(ref())).data()?.status).toBe('sent');
	});

	it('refuses a sent report without a snapshot', async () => {
		await saveReport(owner(), OWNER, id, draft());
		await denied(write({ ...draft(), status: 'sent' }));
	});

	it('refuses a report under an id that does not match its fields', async () => {
		await denied(
			setDoc(at(owner(), 'reports/a1_r2_2026-W48'), {
				...legacyReportCodec.toData(draft()),
				...createMeta()
			})
		);
	});

	it('refuses a new report that starts unlocked', async () => {
		await denied(
			setDoc(ref(), {
				...legacyReportCodec.toData({ ...sent(), status: 'unlocked' }),
				...createMeta()
			})
		);
	});

	it('refuses any change to a sent report, and deleting it', async () => {
		await sendIt();
		await denied(write({ ...sent(), mode: 'actualQuarter' }));
		await denied(write({ ...sent(), status: 'draft' }));
		await denied(deleteDoc(ref()));
	});

	it('refuses an unlock without a log entry', async () => {
		await sendIt();
		await denied(write({ ...sent(), status: 'unlocked', lastChangeId: 'saknas' }));
		await denied(write({ ...sent(), status: 'unlocked' }));
	});

	it('allows an unlock with a new log entry', async () => {
		await sendIt();
		await expect(
			assertSucceeds(withLog({ ...sent(), status: 'unlocked' }, 'l1'))
		).resolves.toBeUndefined();
	});

	it.each([
		['an empty reason', { reason: '' }],
		['a reason of only spaces', { reason: '   ' }],
		['another report’s path', { path: 'reports/a1_r2_2026-W48' }],
		['another week', { week: '2026-W47' }],
		['another action', { action: 'update' }],
		['no before', { before: null }],
		['no after', { after: null }]
	])('refuses an unlock whose log entry has %s', async (_, overrides) => {
		await sendIt();
		await denied(withLog({ ...sent(), status: 'unlocked' }, 'l1', overrides));
	});

	it('refuses an unlock that also changes the report', async () => {
		await sendIt();
		await denied(withLog({ ...sent(), status: 'unlocked', mode: 'actualQuarter' }, 'l1'));
	});

	it('refuses a change to an unlocked report without a new log entry', async () => {
		await sendIt();
		await withLog({ ...sent(), status: 'unlocked' }, 'l1');
		const unlocked = { ...sent(), status: 'unlocked' as const, lastChangeId: 'l1' };
		await denied(write({ ...unlocked, mode: 'actualQuarter' }));
		// Reusing the log entry from the unlock does not count either.
		await denied(write({ ...unlocked, mode: 'actualQuarter', lastChangeId: 'l1' }));
	});

	it('allows a change and a new send of an unlocked report, each with its own log entry', async () => {
		await sendIt();
		await withLog({ ...sent(), status: 'unlocked' }, 'l1');
		await expect(
			assertSucceeds(
				withLog({ ...sent(), status: 'unlocked', mode: 'actualQuarter' }, 'l2', {
					action: 'update'
				})
			)
		).resolves.toBeUndefined();
		await expect(
			assertSucceeds(withLog({ ...sent(), mode: 'actualQuarter' }, 'l3', { action: 'send' }))
		).resolves.toBeUndefined();
		expect((await getDoc(ref())).data()?.status).toBe('sent');
	});

	it('refuses a change to an unlocked report logged as a send', async () => {
		await sendIt();
		await withLog({ ...sent(), status: 'unlocked' }, 'l1');
		await denied(
			withLog({ ...sent(), status: 'unlocked', mode: 'actualQuarter' }, 'l2', { action: 'send' })
		);
	});

	it('refuses a send whose snapshot time is not the server’s', async () => {
		await saveReport(owner(), OWNER, id, draft());
		await denied(write(sent()));
		await sendIt();
		expect((await getDoc(ref())).data()?.snapshot.sentAt).toBeInstanceOf(Timestamp);
	});

	it('refuses deleting an unlocked report', async () => {
		await sendIt();
		await withLog({ ...sent(), status: 'unlocked' }, 'l1');
		await denied(deleteDoc(ref()));
	});
});

describe('changes that alter the flex (ADR 0016)', () => {
	const changed: [string, string, DocumentData, DocumentData][] = [
		['openingFlex', 'assignments/a1', assignmentCodec.toData(assignment()), { openingFlex: 120 }],
		[
			'startDate',
			'assignments/a1',
			assignmentCodec.toData(assignment()),
			{ startDate: '2026-02-01' }
		],
		['endDate', 'assignments/a1', assignmentCodec.toData(assignment()), { endDate: '2026-12-31' }],
		[
			'terms',
			'assignments/a1',
			assignmentCodec.toData(assignment()),
			{ terms: [{ from: '2026-01-01', scopePercent: 80, workdayMinutes: 480 }] }
		],
		[
			'counting',
			'absenceTypes/komp',
			validAt('absenceTypes/semester'),
			{ counting: 'flexWithdrawal' }
		],
		[
			'position',
			'assignments/a1/receivers/r1',
			legacyReceiverCodec.toData(receiver()),
			{ position: 2 }
		],
		['employment terms', 'employers/g1', validAt('employers/g1'), { terms: [] }],
		['employment endDate', 'employers/g1', validAt('employers/g1'), { endDate: '2026-12-31' }],
		['employment openingFlex', 'employers/g1', validAt('employers/g1'), { openingFlex: -30 }]
	];

	it.each(changed)(
		'%s: refused without a new log entry, allowed with one',
		async (_, path, data, change) => {
			await createAny(owner(), path, data);
			await denied(updateDoc(at(owner(), path), { ...data, ...change, ...updateMeta() }));
			await allowed(logged(owner(), path, { ...data, ...change }, true));
			// The entry just written cannot be used again, to change the field back.
			const lastChangeId = (await getDoc(at(owner(), path))).data()?.lastChangeId as string;
			await denied(updateDoc(at(owner(), path), { ...data, lastChangeId, ...updateMeta() }));
		}
	);

	it.each([
		['another path', { path: 'assignments/a2' }],
		['a week', { week: '2026-W48' }],
		['another action', { action: 'create' }],
		['no before', { before: null }],
		['no after', { after: null }]
	])('refuses a logged change whose log entry has %s', async (_, overrides) => {
		const data = assignmentCodec.toData(assignment());
		await create(owner(), 'assignments/a1', data);
		await denied(logged(owner(), 'assignments/a1', { ...data, openingFlex: 60 }, true, overrides));
	});

	it('lets names, archiving and order change without a log entry', async () => {
		for (const [path, data, change] of [
			['assignments/a1', assignmentCodec.toData(assignment()), { name: 'Nytt namn', order: 2 }],
			['absenceTypes/semester', validAt('absenceTypes/semester'), { archived: true }],
			[
				'assignments/a1/receivers/r1',
				legacyReceiverCodec.toData(receiver()),
				{ name: 'Ny mottagare' }
			]
		] as [string, DocumentData, DocumentData][]) {
			await createAny(owner(), path, data);
			await allowed(updateDoc(at(owner(), path), { ...data, ...change, ...updateMeta() }));
		}
	});

	it('needs a log entry for a new receiver and every new or changed free day', async () => {
		await denied(
			create(owner(), 'assignments/a1/receivers/r2', legacyReceiverCodec.toData(receiver()))
		);
		await allowed(
			logged(owner(), 'assignments/a1/receivers/r2', legacyReceiverCodec.toData(receiver()))
		);
		const day = validAt('freeDays/2026-12-24');
		await denied(create(owner(), 'freeDays/2026-12-24', day));
		await allowed(logged(owner(), 'freeDays/2026-12-24', day));
		await denied(updateDoc(at(owner(), 'freeDays/2026-12-24'), { ...day, ...updateMeta() }));
		// Deleting a free day cannot name a log entry; the app logs it.
		await allowed(deleteDoc(at(owner(), 'freeDays/2026-12-24')));
	});

	it('needs a log entry for a new and a changed sick leave, but not to delete one (ADR 0025)', async () => {
		const path = 'sickLeaves/s1';
		await denied(create(owner(), path, validAt(path)));
		await allowed(logged(owner(), path, validAt(path)));
		await denied(updateDoc(at(owner(), path), { to: '2027-01-20', ...updateMeta() }));
		await allowed(logged(owner(), path, { ...validAt(path), to: '2027-01-20' }, true));
		await allowed(deleteDoc(at(owner(), path)));
	});

	it.each([
		['both an employer and an assignment', { assignmentId: 'a1' }],
		['neither', { employerId: null }],
		['no absence type', { absenceTypeId: '' }],
		['an end before the start', { to: '2027-01-10' }],
		['a malformed start', { from: 'igår' }],
		['no steps', { steps: [] }],
		['an unknown field', { diagnos: 'x' }]
	])('refuses a sick leave with %s', async (_name, change) => {
		const data = { ...validAt('sickLeaves/s1'), ...change };
		await denied(logged(owner(), 'sickLeaves/s1', data));
	});

	it('lets a new assignment and a new absence type be created without a log entry', async () => {
		await allowed(create(owner(), 'assignments/a1', assignmentCodec.toData(assignment())));
		await allowed(create(owner(), 'absenceTypes/semester', validAt('absenceTypes/semester')));
	});
});

describe('the data layer’s writes pass the rules', () => {
	const id = 'a1_r1_2026-W48';
	const sent = (): LegacyReport => ({
		...report('2026-W48', 'sent', [480, 480, 480, 480, 480, 0, 0]),
		snapshot: {
			sentAt: Date.UTC(2026, 10, 27, 14),
			assignmentName: 'Exempeluppdraget',
			receiverName: 'Mottagare ett',
			codeNames: {},
			actualMinutes: 2400
		}
	});

	it('saveReport sends, unlocks, changes and sends again, logging the locked changes', async () => {
		const db = owner();
		await saveReport(db, OWNER, id, sent());
		const unlocked = await saveReport(db, OWNER, id, { ...sent(), status: 'unlocked' }, 'Fel kod');
		expect(unlocked?.lastChangeId).toBeTruthy();
		await saveReport(db, OWNER, id, { ...unlocked!, mode: 'actualQuarter' }, 'Rättad fredag');
		await saveReport(
			db,
			OWNER,
			id,
			{ ...unlocked!, mode: 'actualQuarter', status: 'sent' },
			'Skickad igen'
		);
		const logs = await getDocs(collection(db, 'users', OWNER, 'changeLog'));
		expect(logs.docs.map((d) => d.data().action).sort()).toEqual(['send', 'unlock', 'update']);
	});

	it('saveReport refuses a locked change without a reason, before writing', async () => {
		await saveReport(owner(), OWNER, id, sent());
		await expect(
			saveReport(owner(), OWNER, id, { ...sent(), status: 'unlocked' })
		).rejects.toBeInstanceOf(LockedChangeError);
		await expect(
			saveReport(owner(), OWNER, id, { ...sent(), mode: 'actualQuarter' }, 'x')
		).rejects.toBeInstanceOf(LockedChangeError);
	});

	it('saveEntry logs a correction in a sent week and not in an open one', async () => {
		const db = owner();
		const reports = [sent()];
		const open = { ...work('2026-11-18', '08:00', '17:00'), id: 'e-open' };
		const inSent = { ...work('2026-11-25', '08:00', '17:00'), id: 'e-sent' };
		await saveEntry(db, OWNER, null, open, reports);
		await saveEntry(db, OWNER, null, inSent, reports);
		await saveEntry(db, OWNER, inSent, { ...inSent, note: 'Rättad' }, reports, '');
		await saveEntry(db, OWNER, inSent, null, reports);
		const logs = await getDocs(collection(db, 'users', OWNER, 'changeLog'));
		expect(logs.docs.map((d) => d.data().action).sort()).toEqual(['create', 'delete', 'update']);
		expect(logs.docs.every((d) => d.data().path === 'entries/e-sent')).toBe(true);
	});

	it('saveSickLeave creates, changes and deletes, each logged, and takes the vacation it replaces', async () => {
		const db = owner();
		const vacation = {
			id: 'ledig-1',
			assignmentId: 'a1',
			subject: { kind: 'absence' as const, absenceTypeId: 'semester' },
			time: { kind: 'allDay' as const, date: '2027-01-12' },
			note: ''
		};
		await saveEntry(db, OWNER, null, vacation, []);
		const first = sickLeave();
		const write = (
			before: SickLeave | null,
			after: SickLeave | null,
			changes: [Entry, Entry | null][] = []
		) => saveSickLeave(db, OWNER, { before, after, changes, reason: '' }, []);
		await write(null, first, [[vacation, null]]);
		expect((await getDocs(collection(db, 'users', OWNER, 'entries'))).size).toBe(0);
		const ended = { ...first, to: '2027-01-20' };
		await write(first, ended);
		const stored = await getDoc(at(db, `sickLeaves/${first.id}`));
		expect(stored.data()).toMatchObject({ to: '2027-01-20' });
		await write(ended, null);
		const logs = await getDocs(collection(db, 'users', OWNER, 'changeLog'));
		expect(logs.docs.map((d) => d.data().action).sort()).toEqual(['create', 'delete', 'update']);
		expect(logs.docs.every((d) => d.data().path === `sickLeaves/${first.id}`)).toBe(true);
	});

	it('saveSickLeave shortens vacation in the same batch, logged with the reason when sent (ADR 0027)', async () => {
		const db = owner();
		const reports = [sent()];
		const vacation = (id: string, date: string): Entry => ({
			id,
			assignmentId: 'a1',
			subject: { kind: 'absence', absenceTypeId: 'semester' },
			time: { kind: 'allDay', date },
			note: ''
		});
		const inSent = vacation('ledig-1', '2026-11-25');
		const open = vacation('ledig-2', '2026-12-01');
		await saveEntry(db, OWNER, null, inSent, []);
		await saveEntry(db, OWNER, null, open, []);
		const shorter = (e: Entry, date: string): Entry => ({
			...e,
			time: { kind: 'duration', date, minutes: 360 }
		});
		await saveSickLeave(
			db,
			OWNER,
			{
				before: null,
				after: sickLeave({ from: '2026-11-23' }),
				changes: [
					[inSent, shorter(inSent, '2026-11-25')],
					[open, shorter(open, '2026-12-01')]
				],
				reason: 'Intyg i efterhand'
			},
			reports
		);
		const entries = await getDocs(collection(db, 'users', OWNER, 'entries'));
		expect(entries.docs.map((d) => d.data().time)).toEqual([
			{ kind: 'duration', date: '2026-11-25', minutes: 360 },
			{ kind: 'duration', date: '2026-12-01', minutes: 360 }
		]);
		const logs = await getDocs(collection(db, 'users', OWNER, 'changeLog'));
		expect(logs.docs.map((d) => [d.data().path, d.data().action, d.data().reason]).sort()).toEqual([
			['entries/ledig-1', 'update', 'Intyg i efterhand'],
			['sickLeaves/s1', 'create', 'Intyg i efterhand']
		]);
	});

	it('addAbsenceDays writes five days in one batch and logs those in a sent week (issue 118)', async () => {
		const db = owner();
		const dates = ['2026-11-18', '2026-11-19', '2026-11-20', '2026-11-23', '2026-11-24'];
		const days = dates.map((date) => ({
			id: `ledig-${date}`,
			assignmentId: 'a1',
			subject: { kind: 'absence' as const, absenceTypeId: 'semester' },
			time: { kind: 'allDay' as const, date },
			note: ''
		}));
		await saveEntries(
			db,
			OWNER,
			days.map((d) => [null, d] as const),
			[sent()],
			'Semester inlagd i efterhand'
		);
		const entries = await getDocs(collection(db, 'users', OWNER, 'entries'));
		expect(entries.docs.map((d) => d.id).sort()).toEqual(days.map((d) => d.id));
		const logs = await getDocs(collection(db, 'users', OWNER, 'changeLog'));
		expect(logs.docs.map((d) => d.data().path).sort()).toEqual([
			'entries/ledig-2026-11-23',
			'entries/ledig-2026-11-24'
		]);
		expect(logs.docs.every((d) => d.data().reason === 'Semester inlagd i efterhand')).toBe(true);
	});

	it('saveEntry logs a correction on a day in a sent period with the period (ADR 0024)', async () => {
		const db = owner();
		const locks = {
			weeks: [],
			periods: {
				assignments: [assignment({ employerId: 'g1' })],
				receivers: [scopedReceiver()],
				reports: [receiverReport('2026-12-28', '2026-12-31', 'sent')]
			}
		};
		const inPeriod = { ...work('2026-12-31', '08:00', '17:00'), id: 'e-period' };
		// The day after is in the same week but not in the period.
		const after = { ...work('2027-01-01', '08:00', '17:00'), id: 'e-open' };
		await saveEntry(db, OWNER, null, inPeriod, locks, 'Glömd dag');
		await saveEntry(db, OWNER, null, after, locks);
		const logs = await getDocs(collection(db, 'users', OWNER, 'changeLog'));
		expect(logs.docs).toHaveLength(1);
		expect(logs.docs[0]!.data()).toMatchObject({
			path: 'entries/e-period',
			action: 'create',
			week: null,
			from: '2026-12-28',
			to: '2026-12-31',
			reason: 'Glömd dag'
		});
	});

	it('saveEntries splits an interval in a sent week in one batch, each part logged (issue 117)', async () => {
		const db = owner();
		const reports = [sent()];
		const other = { ...work('2026-11-25', '08:00', '17:00'), id: 'e-other' };
		await saveEntry(db, OWNER, null, other, reports, 'Glömt');
		const added = { ...work('2026-11-25', '10:00', '11:00', 'c2'), id: 'e-new' };
		const first = {
			...other,
			time: { ...other.time, end: added.time.kind === 'interval' ? added.time.start : 0 }
		};
		const second = {
			...other,
			id: 'e-split',
			time: { ...other.time, start: added.time.kind === 'interval' ? added.time.end : 0 }
		};
		await saveEntries(
			db,
			OWNER,
			[
				[null, added],
				[other, first],
				[null, second]
			],
			reports,
			'Möte'
		);
		const entries = await getDocs(collection(db, 'users', OWNER, 'entries'));
		expect(entries.docs.map((d) => d.id).sort()).toEqual(['e-new', 'e-other', 'e-split']);
		const logs = (await getDocs(collection(db, 'users', OWNER, 'changeLog'))).docs.map((d) =>
			d.data()
		);
		expect(
			logs
				.filter((l) => l.reason === 'Möte')
				.map((l) => `${l.action} ${l.path}`)
				.sort()
		).toEqual(['create entries/e-new', 'create entries/e-split', 'update entries/e-other']);
	});

	it('addEntries writes the standard day in one batch without a log', async () => {
		const db = owner();
		const day = [
			{ ...work('2026-11-23', '08:00', '12:00'), id: 'std-1' },
			{ ...work('2026-11-23', '12:45', '16:45', 'c2'), id: 'std-2' }
		];
		await addEntries(db, OWNER, day);
		const entries = await getDocs(collection(db, 'users', OWNER, 'entries'));
		expect(entries.docs.map((d) => d.id).sort()).toEqual(['std-1', 'std-2']);
		expect((await getDocs(collection(db, 'users', OWNER, 'changeLog'))).size).toBe(0);
	});

	it('addEntries writes the standard day’s pauses and ends the old mark in the same batch (issue 104, ADR 0022)', async () => {
		const db = owner();
		await allowed(create(db, 'pauses/2026-11-23', {}));
		const day = [
			{ ...work('2026-11-23', '08:00', '12:00'), id: 'std-1' },
			{ ...work('2026-11-23', '12:30', '17:00'), id: 'std-2' }
		];
		const lunch: Break = {
			id: 'std-paus',
			start: Date.UTC(2026, 10, 23, 11),
			end: Date.UTC(2026, 10, 23, 11, 30),
			kind: 'other'
		};
		const gap = { start: Date.UTC(2026, 10, 23, 6), end: Date.UTC(2026, 10, 23, 6, 30) };
		await addEntries(db, OWNER, day, [lunch], { date: '2026-11-23', gaps: [gap] });
		expect((await getDoc(at(db, 'pauses/2026-11-23'))).exists()).toBe(false);
		expect((await getDocs(collection(db, 'users', OWNER, 'entries'))).size).toBe(2);
		const breaks = (await getDocs(collection(db, 'users', OWNER, 'breaks'))).docs.map((d) =>
			breakCodec.fromData(d.id, d.data())
		);
		expect(breaks.map(({ start, end, kind }) => ({ start, end, kind }))).toEqual(
			expect.arrayContaining([
				{ start: lunch.start, end: lunch.end, kind: 'other' },
				{ ...gap, kind: 'other' }
			])
		);
		expect(breaks).toHaveLength(2);
	});

	it('a pause of its own is the owner’s: changed and deleted without a log (ADR 0022)', async () => {
		const db = owner();
		await allowed(create(db, 'breaks/b1', breakCodec.toData(lunchBreak)));
		await denied(getDoc(at(other(), 'breaks/b1')));
		await denied(create(other(), 'breaks/b2', breakCodec.toData(lunchBreak)));
		await denied(deleteDoc(at(other(), 'breaks/b1')));
		await allowed(
			updateDoc(at(db, 'breaks/b1'), {
				...breakCodec.toData({ ...lunchBreak, end: lunchBreak.end + 600_000 }),
				...updateMeta()
			})
		);
		await allowed(deleteDoc(at(db, 'breaks/b1')));
		expect((await getDocs(collection(db, 'users', OWNER, 'changeLog'))).size).toBe(0);
	});

	it('stopTimer writes one entry and empties the timer; a second stop is refused', async () => {
		const db = owner();
		const timer = {
			assignmentId: 'a1',
			subject: { kind: 'code' as const, codeId: 'c1' },
			start: Date.UTC(2026, 10, 25, 7)
		};
		await create(db, 'state/timer', timerCodec.toData(timer));
		const entry = await stopTimer(db, OWNER, timer, Date.UTC(2026, 10, 25, 15));
		expect(entry.id).toBe(`timer-${timer.start}`);
		expect((await getDoc(at(db, 'state/timer'))).exists()).toBe(false);
		await denied(stopTimer(db, OWNER, timer, Date.UTC(2026, 10, 25, 16)));
		const entries = await getDocs(collection(db, 'users', OWNER, 'entries'));
		expect(entries.size).toBe(1);
	});

	describe('going home sick (issue 187)', () => {
		const now = Date.UTC(2026, 10, 25, 10);
		const timer = {
			assignmentId: 'a1',
			subject: { kind: 'code' as const, codeId: 'c1' },
			start: Date.UTC(2026, 10, 25, 7)
		};
		const sick = [{ ...absentFor('2026-11-25', 300, 'sjukdom'), id: 'sjuk-1' }];
		const ids = async (path: string) =>
			(await getDocs(collection(owner(), 'users', OWNER, path))).docs.map((d) => d.id).sort();
		const storedTimer = async () => {
			const doc = await getDoc(at(owner(), 'state/timer'));
			return doc.exists() ? timerCodec.fromData('timer', doc.data()) : null;
		};

		it('writes the interval and the sick time with the stop, and takes all of it back', async () => {
			const db = owner();
			await startTimer(db, OWNER, timer);
			const stop = { timer, at: now, sick, current: null };
			await stopSick(db, OWNER, stop, []);
			expect(await storedTimer()).toBeNull();
			expect(await ids('entries')).toEqual(['sjuk-1', `timer-${timer.start}`]);
			expect(
				entryCodec.fromData('sjuk-1', (await getDoc(at(db, 'entries/sjuk-1'))).data()!)
			).toEqual(sick[0]);
			// Another device's late press writes nothing more.
			await denied(stopSick(db, OWNER, { ...stop, sick: [{ ...sick[0]!, id: 'sjuk-2' }] }, []));
			await undoStopSick(db, OWNER, stop, []);
			expect(await storedTimer()).toEqual(timer);
			expect(await ids('entries')).toEqual([]);
			expect(await ids('changeLog')).toEqual([]);
			// The timer that runs again stops as usual.
			await stopTimer(db, OWNER, timer, now);
			expect(await ids('entries')).toEqual([`timer-${timer.start}`]);
		});

		it('does not take it back over a timer started since', async () => {
			const db = owner();
			await startTimer(db, OWNER, timer);
			const stop = { timer, at: now, sick, current: null };
			await stopSick(db, OWNER, stop, []);
			const other = { ...timer, start: now + 60_000 };
			await startTimer(db, OWNER, other);
			await denied(undoStopSick(db, OWNER, stop, []));
			expect(await storedTimer()).toEqual(other);
			expect(await ids('entries')).toHaveLength(2);
		});

		it('ends an open pause and opens it again', async () => {
			const db = owner();
			await startTimer(db, OWNER, timer);
			const paused = await startOpenPause(db, OWNER, timer, 'lunch', now, []);
			const at = now + 30 * 60_000;
			const stop = { timer: paused, at, sick, current: null };
			await stopSick(db, OWNER, stop, []);
			expect(await breakAt(db, `timer-${now}`)).toMatchObject({ start: now, end: at });
			await undoStopSick(db, OWNER, stop, []);
			expect(await storedTimer()).toEqual(paused);
			expect(await ids('breaks')).toEqual([]);
			expect(await ids('entries')).toEqual([`timer-${timer.start}`]);
		});

		it('cuts a pause with an end at the stop, and gives it its end again', async () => {
			const db = owner();
			await startTimer(db, OWNER, timer);
			const start = Date.now() - 5 * 60_000;
			const until = start + 30 * 60_000;
			const paused = await pauseTimer(db, OWNER, timer, { from: start, until }, 'lunch');
			const pause = (await breakAt(db, `timer-${start}`))!;
			const at = start + 5 * 60_000;
			const stop = { timer: paused, at, sick, current: pause };
			await stopSick(db, OWNER, stop, []);
			expect(await storedTimer()).toBeNull();
			expect(await breakAt(db, pause.id)).toEqual({ ...pause, end: at });
			await undoStopSick(db, OWNER, stop, []);
			expect(await storedTimer()).toEqual(paused);
			expect(await breakAt(db, pause.id)).toEqual(pause);
		});

		it('logs every entry in a sent week, both ways', async () => {
			const db = owner();
			await startTimer(db, OWNER, timer);
			const reports = [report('2026-W48', 'sent', [480, 480, 480, 480, 480, 0, 0])];
			const stop = { timer, at: now, sick, current: null };
			await stopSick(db, OWNER, stop, reports);
			expect(await ids('changeLog')).toHaveLength(2);
			await undoStopSick(db, OWNER, stop, reports);
			expect(await ids('changeLog')).toHaveLength(4);
		});
	});

	it('startTimer starts a timer, and never replaces one that runs', async () => {
		const db = owner();
		const timer = {
			assignmentId: 'a1',
			subject: { kind: 'code' as const, codeId: 'c1' },
			start: Date.UTC(2026, 10, 25, 7)
		};
		await startTimer(db, OWNER, timer);
		expect((await getDoc(at(db, 'state/timer'))).data()).toMatchObject({ assignmentId: 'a1' });
		await denied(startTimer(db, OWNER, { ...timer, start: timer.start + 3_600_000 }));
	});

	it('switchTimer writes the entry so far and goes on with the new code from its end', async () => {
		const db = owner();
		const timer = {
			assignmentId: 'a1',
			subject: { kind: 'code' as const, codeId: 'c1' },
			start: Date.UTC(2026, 10, 25, 7)
		};
		await startTimer(db, OWNER, timer);
		const switchAt = Date.UTC(2026, 10, 25, 9);
		const next = await switchTimer(
			db,
			OWNER,
			timer,
			{ assignmentId: 'a1', subject: { kind: 'code', codeId: 'c2' } },
			switchAt
		);
		expect(next).toEqual({
			assignmentId: 'a1',
			subject: { kind: 'code', codeId: 'c2' },
			start: switchAt
		});
		const stored = await getDoc(at(db, 'state/timer'));
		expect(timerCodec.fromData('timer', stored.data()!)).toEqual(next);
		const entry = await getDoc(at(db, `entries/timer-${timer.start}`));
		expect(entry.data()?.subject).toEqual({ kind: 'code', codeId: 'c1' });
		// A device that had not seen the change cannot switch the same timer again.
		await denied(
			switchTimer(
				db,
				OWNER,
				timer,
				{ assignmentId: 'a1', subject: { kind: 'code', codeId: 'c3' } },
				switchAt + 60_000
			)
		);
	});

	it('switchTimer from an earlier time splits the timer there, only with its entry (issue 117)', async () => {
		const db = owner();
		const now = Math.floor(Date.now() / 60_000) * 60_000;
		const timer = {
			assignmentId: 'a1',
			subject: { kind: 'code' as const, codeId: 'c1' },
			start: now - 2 * 3_600_000
		};
		await startTimer(db, OWNER, timer);
		// Without the entry the new start is refused.
		await denied(
			updateDoc(at(db, 'state/timer'), {
				...timerCodec.toData({
					...timer,
					subject: { kind: 'code', codeId: 'c2' },
					start: now - 20 * 60_000
				}),
				...updateMeta()
			})
		);
		const next = await switchTimer(
			db,
			OWNER,
			timer,
			{ assignmentId: 'a1', subject: { kind: 'code', codeId: 'c2' } },
			now - 20 * 60_000
		);
		expect(next.start).toBe(now - 20 * 60_000);
		const entry = entryCodec.fromData(
			`timer-${timer.start}`,
			(await getDoc(at(db, `entries/timer-${timer.start}`))).data()!
		);
		expect(entry.time).toEqual({ kind: 'interval', start: timer.start, end: next.start });
	});

	it('a stop or change of an older timer cannot remove the one another device started', async () => {
		const db = owner();
		const code = (codeId: string) => ({ kind: 'code' as const, codeId });
		const queued = { assignmentId: 'a1', subject: code('c1'), start: Date.UTC(2026, 10, 25, 7) };
		const other = { assignmentId: 'a1', subject: code('c2'), start: Date.UTC(2026, 10, 25, 8) };
		await startTimer(db, OWNER, other);
		await denied(stopTimer(db, OWNER, queued, Date.UTC(2026, 10, 25, 9)));
		await denied(
			switchTimer(
				db,
				OWNER,
				queued,
				{ assignmentId: 'a1', subject: code('c3') },
				Date.UTC(2026, 10, 25, 9)
			)
		);
		await denied(deleteDoc(at(db, 'state/timer')));
		expect(timerCodec.fromData('timer', (await getDoc(at(db, 'state/timer'))).data()!)).toEqual(
			other
		);
		expect((await getDocs(collection(db, 'users', OWNER, 'entries'))).size).toBe(0);
	});

	it('switchTimer within the first minute changes the code and keeps the start', async () => {
		const db = owner();
		const timer = {
			assignmentId: 'a1',
			subject: { kind: 'code' as const, codeId: 'c1' },
			start: Date.UTC(2026, 10, 25, 7)
		};
		await startTimer(db, OWNER, timer);
		const next = await switchTimer(
			db,
			OWNER,
			timer,
			{ assignmentId: 'a1', subject: { kind: 'code', codeId: 'c2' } },
			timer.start + 20_000
		);
		expect(next.start).toBe(timer.start);
		expect(timerCodec.fromData('timer', (await getDoc(at(db, 'state/timer'))).data()!)).toEqual(
			next
		);
		expect((await getDocs(collection(db, 'users', OWNER, 'entries'))).size).toBe(0);
	});

	it('moveTimerStart moves the start of the running timer, from a day ago up to now', async () => {
		const db = owner();
		const now = Date.now();
		const timer = {
			assignmentId: 'a1',
			subject: { kind: 'code' as const, codeId: 'c1' },
			start: now - 30 * 60_000
		};
		await startTimer(db, OWNER, timer);
		const earlier = now - 75 * 60_000;
		await moveTimerStart(db, OWNER, timer, earlier);
		const stored = timerCodec.fromData('timer', (await getDoc(at(db, 'state/timer'))).data()!);
		expect(stored).toEqual({ ...timer, start: earlier });
		expect((await getDocs(collection(db, 'users', OWNER, 'entries'))).size).toBe(0);
		// A device that had not seen the move cannot move the old start again.
		await expect(moveTimerStart(db, OWNER, timer, now - 60 * 60_000)).rejects.toBeInstanceOf(
			TimerChangedError
		);
		const moved = { ...timer, start: earlier };
		// Not into the future, and not more than a day back.
		await denied(moveTimerStart(db, OWNER, moved, now + 60 * 60_000));
		await denied(moveTimerStart(db, OWNER, moved, now - 25 * 3_600_000));
		// A device that had not seen the move cannot stop the timer with its old start.
		await denied(stopTimer(db, OWNER, timer, now));
		// Not onto the start of an entry another timer became.
		const other = now - 3 * 3_600_000;
		await create(
			db,
			`entries/timer-${other}`,
			entryCodec.toData({
				...work('2026-11-25', '08:00', '09:00'),
				id: `timer-${other}`,
				time: { kind: 'interval', start: other, end: other + 60_000 }
			})
		);
		await denied(moveTimerStart(db, OWNER, moved, other));
		// A plain write that moves the start and changes the code still needs the old entry.
		await denied(
			updateDoc(at(db, 'state/timer'), {
				...timerCodec.toData({ ...moved, subject: { kind: 'code', codeId: 'c2' }, start: now }),
				...updateMeta()
			})
		);
	});

	it('pauseTimer splits the timer: the entry so far, the timer again after the pause, the pause of its own (issue 95, ADR 0022)', async () => {
		const db = owner();
		const now = Date.now();
		const timer = {
			assignmentId: 'a1',
			subject: { kind: 'code' as const, codeId: 'c1' },
			start: now - 3 * 3_600_000
		};
		await startTimer(db, OWNER, timer);
		const pause = { from: now - 60_000, until: now + 29 * 60_000 };
		const next = await pauseTimer(db, OWNER, timer, pause, 'lunch');
		expect(next).toEqual({ ...timer, start: pause.until });
		const stored = timerCodec.fromData('timer', (await getDoc(at(db, 'state/timer'))).data()!);
		expect(stored).toEqual(next);
		const entry = entryCodec.fromData(
			`timer-${timer.start}`,
			(await getDoc(at(db, `entries/timer-${timer.start}`))).data()!
		);
		expect(entry.time).toEqual({ kind: 'interval', start: timer.start, end: pause.from });
		expect(await breakAt(db, `timer-${pause.from}`)).toEqual({
			id: `timer-${pause.from}`,
			start: pause.from,
			end: pause.until,
			kind: 'lunch'
		});
		// A device that had not seen the pause cannot pause or stop the old timer again.
		await denied(pauseTimer(db, OWNER, timer, pause, 'lunch'));
		await denied(stopTimer(db, OWNER, timer, now));
	});

	it('a timer in a pause moves within the time ahead, comes back now and stops without an entry', async () => {
		const db = owner();
		const now = Date.now();
		const timer = {
			assignmentId: 'a1',
			subject: { kind: 'code' as const, codeId: 'c1' },
			start: now - 2 * 3_600_000
		};
		await startTimer(db, OWNER, timer);
		const first = { from: now - 5 * 60_000, until: now + 10 * 60_000 };
		const paused = await pauseTimer(db, OWNER, timer, first, 'errand');
		const pause = (await breakAt(db, `timer-${first.from}`))!;
		// Ändra pausen: a later end, and the pause follows.
		const longer = now + 40 * 60_000;
		await moveTimerStart(db, OWNER, paused, longer, pause);
		const later = { ...paused, start: longer };
		expect(timerCodec.fromData('timer', (await getDoc(at(db, 'state/timer'))).data()!)).toEqual(
			later
		);
		expect(await breakAt(db, pause.id)).toEqual({ ...pause, end: longer });
		// Not more than a day ahead.
		await denied(moveTimerStart(db, OWNER, later, now + 25 * 3_600_000));
		// Stopped in the pause: the timer goes, only the entry before the pause is left, and the
		// pause ends at the stop.
		await stopPausedTimer(db, OWNER, later, now, { ...pause, end: longer });
		expect((await getDoc(at(db, 'state/timer'))).exists()).toBe(false);
		expect((await getDocs(collection(db, 'users', OWNER, 'entries'))).size).toBe(1);
		expect(await breakAt(db, pause.id)).toEqual({ ...pause, end: now });

		// Tillbaka nu: the start moves to now, and the timer runs again.
		const again = { ...timer, start: now - 60 * 60_000 };
		await startTimer(db, OWNER, again);
		const second = { from: now - 2 * 60_000, until: now + 20 * 60_000 };
		const inPause = await pauseTimer(db, OWNER, again, second, 'lunch');
		const back = Date.now();
		await moveTimerStart(db, OWNER, inPause, back, (await breakAt(db, `timer-${second.from}`))!);
		expect(await breakAt(db, `timer-${second.from}`)).toMatchObject({ end: back });
		const running = { ...inPause, start: back };
		// A running timer is not stopped without its entry.
		await denied(stopPausedTimer(db, OWNER, running, Date.now()));
		await stopTimer(db, OWNER, running, Date.now() + 120_000);
		expect((await getDoc(at(db, `entries/timer-${back}`))).exists()).toBe(true);
	});

	it('an open pause: one press, a changed beginning, an end, back now and a stop without an entry (issue 115)', async () => {
		const db = owner();
		const now = Date.now();
		const timer = {
			assignmentId: 'a1',
			subject: { kind: 'code' as const, codeId: 'c1' },
			start: now - 3 * 3_600_000
		};
		await startTimer(db, OWNER, timer);
		const open = await startOpenPause(db, OWNER, timer, 'lunch', now - 10 * 60_000);
		expect(open).toEqual({
			...timer,
			start: now - 10 * 60_000,
			pausedSince: now - 10 * 60_000,
			pauseKind: 'lunch'
		});
		expect(timerCodec.fromData('timer', (await getDoc(at(db, 'state/timer'))).data()!)).toEqual(
			open
		);
		// An open pause has no post until it ends (ADR 0022).
		expect((await getDocs(collection(db, 'users', OWNER, 'breaks'))).size).toBe(0);
		const before = entryCodec.fromData(
			`timer-${timer.start}`,
			(await getDoc(at(db, `entries/timer-${timer.start}`))).data()!
		);
		expect(before.time).toEqual({ kind: 'interval', start: timer.start, end: open.start });
		// A device that had not seen the pause cannot stop the old timer with an entry.
		await denied(stopTimer(db, OWNER, timer, now));
		// Nor can an older app that reads the open pause as a timer running from its beginning: the
		// pause would be saved as worked time, by a stop or a code change.
		const unknowing = { ...timer, start: open.start };
		await denied(stopTimer(db, OWNER, unknowing, now));
		await denied(
			switchTimer(db, OWNER, unknowing, { ...timer, subject: { kind: 'code', codeId: 'c2' } }, now)
		);

		// Ändra pausen: it began five minutes earlier, and the interval before follows.
		const earlier = open.start - 5 * 60_000;
		await savePause(db, OWNER, open, before, earlier, null);
		const moved = { ...open, start: earlier, pausedSince: earlier };
		expect(timerCodec.fromData('timer', (await getDoc(at(db, 'state/timer'))).data()!)).toEqual(
			moved
		);
		const after = (await getDoc(at(db, `entries/timer-${timer.start}`))).data()!;
		expect(entryCodec.fromData('x', after).time).toMatchObject({ end: earlier });

		// An end ahead: the timer runs by itself from there, as a pause with an end and a post.
		const until = now + 20 * 60_000;
		const movedBefore = { ...before, time: { ...before.time, end: earlier } } as Entry;
		await savePause(db, OWNER, moved, movedBefore, earlier, until);
		const ending = { ...timer, start: until };
		expect(timerCodec.fromData('timer', (await getDoc(at(db, 'state/timer'))).data()!)).toEqual(
			ending
		);
		const withEnd = (await breakAt(db, `timer-${earlier}`))!;
		expect(withEnd).toEqual({ id: `timer-${earlier}`, start: earlier, end: until, kind: 'lunch' });
		// Back to open ("När jag trycker"): the post goes, and the kind stays with the timer.
		await savePause(db, OWNER, ending, movedBefore, earlier, null, [], withEnd);
		expect(await breakAt(db, withEnd.id)).toBeNull();
		const reopened = {
			...timer,
			start: earlier,
			pausedSince: earlier,
			pauseKind: 'lunch' as const
		};
		expect(timerCodec.fromData('timer', (await getDoc(at(db, 'state/timer'))).data()!)).toEqual(
			reopened
		);
		// Back now: the open pause is written up to now.
		const back = Date.now();
		await moveTimerStart(db, OWNER, reopened, back);
		expect(timerCodec.fromData('timer', (await getDoc(at(db, 'state/timer'))).data()!)).toEqual({
			...timer,
			start: back
		});
		expect(await breakAt(db, withEnd.id)).toEqual({ ...withEnd, end: back });
		// A running timer is not stopped without its entry.
		await denied(stopPausedTimer(db, OWNER, { ...timer, start: back }, Date.now()));

		// A second open pause is stopped without an entry, and written up to the stop.
		const second = await startOpenPause(
			db,
			OWNER,
			{ ...timer, start: back },
			'errand',
			back + 90_000
		);
		const stop = second.start + 5 * 60_000;
		await stopPausedTimer(db, OWNER, second, stop);
		expect((await getDoc(at(db, 'state/timer'))).exists()).toBe(false);
		expect((await getDoc(at(db, `entries/timer-${back}`))).data()).toBeDefined();
		expect(await breakAt(db, `timer-${second.start}`)).toEqual({
			id: `timer-${second.start}`,
			start: second.start,
			end: stop,
			kind: 'errand'
		});
	});

	it('an open pause forgotten overnight ends at midnight when stopped (ADR 0022)', async () => {
		const db = owner();
		const now = Date.now();
		const since = startOfDay(dateOf(now)) - 60 * 60_000;
		const open = {
			assignmentId: 'a1',
			subject: { kind: 'code' as const, codeId: 'c1' },
			start: since,
			pausedSince: since,
			pauseKind: 'lunch' as const
		};
		await create(db, 'state/timer', timerCodec.toData(open));
		await stopPausedTimer(db, OWNER, open, now);
		expect((await getDoc(at(db, 'state/timer'))).exists()).toBe(false);
		expect(await breakAt(db, `timer-${since}`)).toMatchObject({
			start: since,
			end: startOfDay(dateOf(now))
		});
	});

	it('an open pause ended on a day with the old mark ends the mark and keeps its gaps as pauses (ADR 0022)', async () => {
		const db = owner();
		const now = Date.now();
		const today = dateOf(now);
		await allowed(create(db, `pauses/${today}`, {}));
		const timer = {
			assignmentId: 'a1',
			subject: { kind: 'code' as const, codeId: 'c1' },
			start: now - 60 * 60_000
		};
		await startTimer(db, OWNER, timer);
		const open = await startOpenPause(db, OWNER, timer, 'lunch', now - 10 * 60_000);
		const gap = { start: now - 3 * 3_600_000, end: now - 2 * 3_600_000 };
		await moveTimerStart(db, OWNER, open, Date.now(), null, { date: today, gaps: [gap] });
		expect((await getDoc(at(db, `pauses/${today}`))).exists()).toBe(false);
		const breaks = (await getDocs(collection(db, 'users', OWNER, 'breaks'))).docs.map((d) =>
			breakCodec.fromData(d.id, d.data())
		);
		expect(breaks.map((b) => b.kind).sort()).toEqual(['lunch', 'other']);
		expect(breaks.find((b) => b.kind === 'other')).toMatchObject(gap);
	});

	it('deleting the pause the timer is in deletes the interval before and runs from its start (issue 115)', async () => {
		const db = owner();
		const now = Date.now();
		const timer = {
			assignmentId: 'a1',
			subject: { kind: 'code' as const, codeId: 'c1' },
			start: now - 2 * 3_600_000
		};
		await startTimer(db, OWNER, timer);
		const open = await startOpenPause(db, OWNER, timer, 'lunch', now - 60_000);
		const before = entryCodec.fromData(
			`timer-${timer.start}`,
			(await getDoc(at(db, `entries/timer-${timer.start}`))).data()!
		);
		await deleteTimerPause(db, OWNER, open, before);
		expect(timerCodec.fromData('timer', (await getDoc(at(db, 'state/timer'))).data()!)).toEqual(
			timer
		);
		expect((await getDoc(at(db, `entries/timer-${timer.start}`))).exists()).toBe(false);
		// Without deleting the interval, the start cannot move back onto it.
		const again = await startOpenPause(db, OWNER, timer, 'lunch', now - 30_000);
		await denied(
			updateDoc(at(db, 'state/timer'), {
				...timerCodec.toData({ ...again, start: timer.start, pausedSince: null }),
				...updateMeta()
			})
		);

		// A pause with an end is deleted the same way, and its post with it.
		const stored = await getDoc(at(db, `entries/timer-${timer.start}`));
		const interval = entryCodec.fromData(stored.id, stored.data()!);
		const until = now + 10 * 60_000;
		await savePause(db, OWNER, again, interval, again.start, until);
		const pause = (await breakAt(db, `timer-${again.start}`))!;
		await deleteTimerPause(db, OWNER, { ...timer, start: until }, interval, [], '', pause);
		expect(timerCodec.fromData('timer', (await getDoc(at(db, 'state/timer'))).data()!)).toEqual(
			timer
		);
		expect(await breakAt(db, pause.id)).toBeNull();
	});

	it('movePause moves a pause that has been, its post and the running timer after it (issue 115)', async () => {
		const db = owner();
		const now = Date.now();
		const timer = {
			assignmentId: 'a1',
			subject: { kind: 'code' as const, codeId: 'c1' },
			start: now - 3 * 3_600_000
		};
		await startTimer(db, OWNER, timer);
		const open = await startOpenPause(db, OWNER, timer, 'lunch', now - 60 * 60_000);
		const backAt = now - 30 * 60_000;
		await moveTimerStart(db, OWNER, open, backAt);
		const pause = (await breakAt(db, `timer-${open.start}`))!;
		const running = { ...timer, start: backAt };
		const beforeDoc = await getDoc(at(db, `entries/timer-${timer.start}`));
		const before = entryCodec.fromData(beforeDoc.id, beforeDoc.data()!);
		const after = timerEntry(running, now);
		const span = { start: now - 55 * 60_000, end: now - 25 * 60_000 };
		await movePause(db, OWNER, before, after, span.start, span.end, [], '', running, {
			before: pause,
			after: { ...pause, ...span }
		});
		expect(timerCodec.fromData('timer', (await getDoc(at(db, 'state/timer'))).data()!)).toEqual({
			...timer,
			start: span.end
		});
		const moved = (await getDoc(at(db, `entries/timer-${timer.start}`))).data()!;
		expect(entryCodec.fromData('x', moved).time).toMatchObject({ end: span.start });
		expect(await breakAt(db, pause.id)).toEqual({ ...pause, ...span });
	});

	it('saveEntry refuses to change an entry’s id', async () => {
		const e = work('2026-11-25', '08:00', '12:00');
		await expect(saveEntry(owner(), OWNER, e, { ...e, id: 'annan' }, [])).rejects.toThrow(
			'An entry keeps its id'
		);
	});

	it('stopTimer gives at least one minute when the clock is behind the start', async () => {
		const db = owner();
		const timer = {
			assignmentId: 'a1',
			subject: { kind: 'code' as const, codeId: 'c1' },
			start: Date.UTC(2026, 10, 25, 7)
		};
		await create(db, 'state/timer', timerCodec.toData(timer));
		const entry = await stopTimer(db, OWNER, timer, timer.start - 3_600_000);
		expect(entry.time).toMatchObject({ end: timer.start + 60_000 });
	});

	it('stopTimer stops a timer left running for days, as 24 hours, logged in a sent week', async () => {
		const db = owner();
		const saved = await saveReport(db, OWNER, id, sent());
		const timer = {
			assignmentId: 'a1',
			subject: { kind: 'code' as const, codeId: 'c1' },
			start: Date.UTC(2026, 10, 23, 7)
		};
		await create(db, 'state/timer', timerCodec.toData(timer));
		const entry = await stopTimer(db, OWNER, timer, Date.UTC(2026, 10, 27, 7), [saved!]);
		expect(entry.time).toMatchObject({ end: timer.start + 24 * 3_600_000 });
		const logs = await getDocs(collection(db, 'users', OWNER, 'changeLog'));
		expect(logs.docs.map((d) => d.data().path)).toEqual([`entries/${entry.id}`]);
	});

	it('pauseTimer logs the entry before the pause in a sent week (issue 95)', async () => {
		const db = owner();
		const saved = await saveReport(db, OWNER, id, sent());
		const timer = {
			assignmentId: 'a1',
			subject: { kind: 'code' as const, codeId: 'c1' },
			start: Date.UTC(2026, 10, 25, 7)
		};
		await create(db, 'state/timer', timerCodec.toData(timer));
		const pause = { from: Date.UTC(2026, 10, 25, 11), until: Date.UTC(2026, 10, 25, 11, 30) };
		await pauseTimer(db, OWNER, timer, pause, 'lunch', [saved!]);
		const logs = await getDocs(collection(db, 'users', OWNER, 'changeLog'));
		expect(logs.docs.map((d) => d.data().path)).toEqual([`entries/timer-${timer.start}`]);
		expect(logs.docs[0]?.data().week).toBe('2026-W48');
	});
});

describe('the settings’ writes pass the rules (issue 17)', () => {
	const logCount = async (db: Firestore) =>
		(await getDocs(collection(db, 'users', OWNER, 'changeLog'))).size;

	it('saveAssignment creates, changes the name freely and logs a changed balance', async () => {
		const db = owner();
		const a = assignment();
		await allowed(saveAssignment(db, OWNER, null, a, [{ before: null, after: code('c1') }]));
		await allowed(saveAssignment(db, OWNER, a, { ...a, name: 'Nytt namn', archived: true }));
		expect(await logCount(db)).toBe(0);
		const named = { ...a, name: 'Nytt namn', archived: true };
		await allowed(
			saveAssignment(db, OWNER, named, {
				...named,
				openingFlex: 270,
				terms: [...a.terms, { from: '2026-11-26', scopePercent: 80, workdayMinutes: 480 }]
			})
		);
		expect(await logCount(db)).toBe(1);
		const saved = await getDoc(at(db, 'assignments/a1'));
		expect(saved.data()).toMatchObject({ openingFlex: 270, name: 'Nytt namn' });
		expect((await getDoc(at(db, 'assignments/a1/codes/c1'))).exists()).toBe(true);
	});

	it('saveReceiver logs a new receiver and a moved one, not a new mapping', async () => {
		const db = owner();
		const r = receiver();
		await allowed(saveReceiver(db, OWNER, null, r));
		await allowed(saveReceiver(db, OWNER, r, { ...r, mapping: {} }));
		await allowed(saveReceiver(db, OWNER, r, { ...r, position: 2 }));
		expect(await logCount(db)).toBe(2);
	});

	it('saves employers and customers, and a new assignment with its receivers (ADR 0019)', async () => {
		const db = owner();
		const employer = {
			id: 'g1',
			name: 'Exempelkonsult AB',
			suggestionMode: 'fillNorm' as const,
			archived: false,
			order: 0,
			terms: [],
			endDate: null,
			openingFlex: 0
		};
		const customer = { id: 'k1', name: 'Kund A', archived: false, order: 0 };
		await allowed(saveEmployer(db, OWNER, null, employer));
		await allowed(saveEmployer(db, OWNER, employer, { ...employer, name: 'Nytt namn' }));
		await allowed(saveCustomer(db, OWNER, null, customer));
		await allowed(saveCustomer(db, OWNER, customer, { ...customer, name: 'Kund B' }));
		expect(await logCount(db)).toBe(0);
		// The employment's periods are logged (ADR 0021).
		const renamed = { ...employer, name: 'Nytt namn' };
		await allowed(
			saveEmployer(db, OWNER, renamed, {
				...renamed,
				terms: [{ from: '2026-01-05', scopePercent: 100, workdayMinutes: 480 }],
				openingFlex: -30
			})
		);
		expect(await logCount(db)).toBe(1);
		const a = assignment({ employerId: 'g1', customerId: 'k1' });
		await allowed(
			saveAssignment(
				db,
				OWNER,
				null,
				a,
				[{ before: null, after: code('c1') }],
				[
					receiver({ id: 'r1', party: { kind: 'employer', id: 'g1' } }),
					receiver({ id: 'r2', position: 2, party: { kind: 'customer', id: 'k1' } })
				]
			)
		);
		expect(await logCount(db)).toBe(3);
		expect((await getDoc(at(db, 'assignments/a1/receivers/r2'))).data()).toMatchObject({
			party: { kind: 'customer', id: 'k1' }
		});
	});

	it('saves the start at first use in one go, with the receivers on the top level (issue 64)', async () => {
		const db = owner();
		const docs = startDocuments(
			{
				employerName: 'Exempelkonsult AB',
				employmentScope: '100',
				suggestionMode: 'fillNorm',
				customerName: 'Kund A',
				customerReceives: true,
				assignment: {
					name: 'Uppdrag A',
					scope: '100',
					workday: '8',
					openingFlex: '0',
					startDate: '2026-11-23'
				},
				codes: [{ name: 'Utveckling', billable: true }]
			},
			'2026-11-26'
		)!;
		await allowed(saveFirstAssignment(db, OWNER, docs));
		expect(await logCount(db)).toBe(0);
		for (const path of [
			`employers/${docs.employer.id}`,
			`customers/${docs.customer!.id}`,
			`assignments/${docs.assignment.id}`,
			`assignments/${docs.assignment.id}/codes/${docs.codes[0]!.id}`,
			`assignments/${docs.internal.assignment.id}`,
			`assignments/${docs.internal.assignment.id}/codes/${docs.internal.codes[2]!.id}`,
			`receivers/${docs.receivers[0]!.id}`,
			`receivers/${docs.receivers[1]!.id}`
		]) {
			expect((await getDoc(at(db, path))).exists()).toBe(true);
		}
	});

	it('creates the default absence types once, and logs a changed counting', async () => {
		const db = owner();
		await expect(ensureDefaultAbsenceTypes(db, OWNER)).resolves.toBe(6);
		await expect(ensureDefaultAbsenceTypes(db, OWNER)).resolves.toBe(0);
		const semester = absenceTypeCodec.fromData(
			'semester',
			(await getDoc(at(db, 'absenceTypes/semester'))).data()!
		);
		await allowed(saveAbsenceType(db, OWNER, semester, { ...semester, name: 'Ledighet' }));
		await allowed(saveAbsenceType(db, OWNER, semester, { ...semester, counting: 'worked' }));
		expect(await logCount(db)).toBe(1);
	});

	it('gives one set of default absence types from two devices, and a deleted one stays gone', async () => {
		const db = owner();
		const results = await Promise.allSettled([
			ensureDefaultAbsenceTypes(db, OWNER),
			ensureDefaultAbsenceTypes(owner(), OWNER)
		]);
		// The second one either reads the first one's set or is denied when it commits, since its
		// create is an update by then. It writes nothing in both cases.
		const outcomes = results.map((r) =>
			r.status === 'fulfilled' ? r.value : (r.reason as { code: string }).code
		);
		expect(outcomes).toContain(6);
		expect([0, 'permission-denied']).toContain(outcomes.find((o) => o !== 6));
		const ids = async () =>
			(await getDocs(collection(db, 'users', OWNER, 'absenceTypes'))).docs.map((d) => d.id);
		expect(await ids()).toHaveLength(6);

		await env.withSecurityRulesDisabled(async (admin) => {
			await deleteDoc(doc(admin.firestore(), 'users', OWNER, 'absenceTypes', 'banktid'));
		});
		await expect(ensureDefaultAbsenceTypes(db, OWNER)).resolves.toBe(0);
		expect(await ids()).not.toContain('banktid');
	});

	it('saveFreeDay creates, renames, moves and removes a day, logging each', async () => {
		const db = owner();
		const day = { date: '2027-05-07', free: true, name: 'Klämdag' };
		await allowed(saveFreeDay(db, OWNER, null, day));
		await allowed(saveFreeDay(db, OWNER, day, { ...day, name: 'Ledig' }));
		const moved = { ...day, name: 'Ledig', date: '2027-05-14' };
		await allowed(saveFreeDay(db, OWNER, { ...day, name: 'Ledig' }, moved));
		await allowed(saveFreeDay(db, OWNER, moved, null));
		await allowed(
			saveFreeDay(db, OWNER, null, { date: '2026-12-24', free: false, name: 'Julafton' })
		);
		expect(await logCount(db)).toBe(6);
		expect(
			(await getDocs(collection(db, 'users', OWNER, 'freeDays'))).docs.map((d) => d.id)
		).toEqual(['2026-12-24']);
	});
});

describe('the budget status (issue 28)', () => {
	const budget = (db: Firestore) => doc(db, 'system', 'budget');
	const status = {
		percent: 92,
		cost: 92,
		budget: 100,
		currency: 'SEK',
		month: '2026-11',
		schemaVersion: 1,
		updatedAt: Timestamp.now()
	};
	const seed = () =>
		env.withSecurityRulesDisabled((ctx) =>
			setDoc(doc(ctx.firestore(), 'system', 'budget'), status)
		);

	it('can be read by the signed-in user', async () => {
		await seed();
		await expect(assertSucceeds(getDoc(budget(owner())))).resolves.toBeDefined();
	});

	it('cannot be created, changed or deleted by the user', async () => {
		await denied(setDoc(budget(owner()), status));
		await seed();
		await denied(updateDoc(budget(owner()), { percent: 10 }));
		await denied(deleteDoc(budget(owner())));
	});

	it('cannot be read signed out or signed in some other way than the login Worker', async () => {
		await seed();
		const anonymousSignIn = env
			.authenticatedContext(OTHER, { firebase: { sign_in_provider: 'anonymous', identities: {} } })
			.firestore() as unknown as Firestore;
		await denied(getDoc(budget(anonymousSignIn)));
		await denied(getDoc(budget(anonymous())));
	});
});

describe('the reminders (issue 22)', () => {
	it('saves the settings and a device, the first time and again', async () => {
		const off = { ...DEFAULT_SETTINGS, timerRunningAt: null, flexWarning: 0 };
		await allowed(saveSettings(owner(), OWNER, DEFAULT_SETTINGS));
		await allowed(saveSettings(owner(), OWNER, off));
		expect((await getDoc(at(owner(), 'state/settings'))).get('timerRunningAt')).toBeNull();
		const device = {
			id: 'd1',
			fcmToken: 'token-1',
			label: 'Chrome på Android',
			kind: 'web' as const
		};
		await allowed(saveDevice(owner(), OWNER, device));
		await allowed(saveDevice(owner(), OWNER, { ...device, fcmToken: 'token-2' }));
		await allowed(removeDevice(owner(), OWNER, 'd1'));
		// The Android shell (issue 169), and a browser on a version from before the kind.
		await allowed(saveDevice(owner(), OWNER, { ...device, id: 'android-a1', kind: 'android' }));
		await allowed(create(owner(), 'devices/d2', { fcmToken: 'token-3', label: 'Chrome på dator' }));
		// Whether the account has the shell paired is a query on the kind.
		await allowed(
			getDocs(
				query(collection(owner(), 'users', OWNER, 'devices'), where('kind', '==', 'android'))
			).then(() => undefined)
		);
	});

	it('saves the Android notice for the whole day, and settings from before it (issue 169)', async () => {
		const older: DocumentData = settingsCodec.toData(DEFAULT_SETTINGS);
		delete older.timerNotice;
		// Nor did they have a sick leave's reminders (issue 193).
		for (const field of Object.keys(older).filter((f) =>
			[
				'remindOverSchedule',
				'remindCertificate',
				'remindSickPayEnd',
				'remindSickLeaveEnd'
			].includes(f)
		))
			delete older[field];
		expect(Object.keys(older)).toHaveLength(5);
		await allowed(setDoc(at(owner(), 'state/settings'), { ...older, ...createMeta() }));
		await allowed(saveSettings(owner(), OWNER, { ...DEFAULT_SETTINGS, timerNotice: 'allDay' }));
		expect((await getDoc(at(owner(), 'state/settings'))).get('timerNotice')).toBe('allDay');
	});

	it('keeps state/reminders to the function: the app can neither read nor write it', async () => {
		await env.withSecurityRulesDisabled((ctx) =>
			setDoc(doc(ctx.firestore(), 'users', OWNER, 'state/reminders'), { handled: {} })
		);
		await denied(getDoc(at(owner(), 'state/reminders')));
		await denied(setDoc(at(owner(), 'state/reminders'), { handled: {}, ...createMeta() }));
	});
});

describe('receivers on the top level (ADR 0024)', () => {
	const ref = () => at(owner(), 'receivers/m1');
	const raw = (overrides: DocumentData = {}) => ({
		...receiverCodec.toData(scopedReceiver()),
		...createMeta(),
		...overrides
	});

	it('lets the owner create and change a receiver, and nobody else read it', async () => {
		await allowed(saveScopedReceiver(owner(), OWNER, null, scopedReceiver()));
		const changed = scopedReceiver({
			name: 'Nytt namn',
			rows: [{ id: 'R-ny', name: 'Ny rad' }],
			mapping: { c1: 'R-ny' },
			breakAtMonthEnd: false,
			suggestionMode: 'actualQuarter',
			archived: true,
			order: 4
		});
		await allowed(saveScopedReceiver(owner(), OWNER, scopedReceiver(), changed));
		expect(receiverCodec.fromData('m1', (await getDoc(ref())).data()!)).toEqual(changed);
		await denied(getDoc(doc(other(), 'users', OWNER, 'receivers/m1')));
	});

	it('does not write over a receiver that was changed elsewhere, or one that already exists', async () => {
		await saveScopedReceiver(owner(), OWNER, null, scopedReceiver());
		const elsewhere = scopedReceiver({ rows: [{ id: 'R-ny', name: 'Ny rad' }], mapping: {} });
		await saveScopedReceiver(owner(), OWNER, scopedReceiver(), elsewhere);
		// The view still has the receiver as it was, and adds a row to that.
		const stale = scopedReceiver({ mapping: { ...scopedReceiver().mapping, c9: 'R-arbete' } });
		await expect(
			saveScopedReceiver(owner(), OWNER, scopedReceiver(), stale)
		).rejects.toBeInstanceOf(ReceiverChangedError);
		await expect(saveScopedReceiver(owner(), OWNER, null, stale)).rejects.toBeInstanceOf(
			ReceiverChangedError
		);
		expect(receiverCodec.fromData('m1', (await getDoc(ref())).data()!)).toEqual(elsewhere);
		// The same receiver with its mapping's keys in another order is not a change.
		const reordered = { ...elsewhere, mapping: { b: 'R-ny', a: 'R-ny' } };
		await saveScopedReceiver(owner(), OWNER, elsewhere, reordered);
		await allowed(
			saveScopedReceiver(
				owner(),
				OWNER,
				{ ...reordered, mapping: { a: 'R-ny', b: 'R-ny' } },
				elsewhere
			)
		);
	});

	it('saves the rows of a code with the assignment, and nothing when a receiver has changed', async () => {
		await saveScopedReceiver(owner(), OWNER, null, scopedReceiver());
		const a = assignment();
		const withRow = scopedReceiver({ mapping: { ...scopedReceiver().mapping, c9: 'R-arbete' } });
		await allowed(
			saveAssignment(
				owner(),
				OWNER,
				null,
				a,
				[{ before: null, after: code('c9') }],
				[],
				[{ before: scopedReceiver(), after: withRow }]
			)
		);
		expect(receiverCodec.fromData('m1', (await getDoc(ref())).data()!)).toEqual(withRow);
		// A stale receiver stops the whole save: the assignment is not renamed either.
		await expect(
			saveAssignment(
				owner(),
				OWNER,
				a,
				{ ...a, name: 'Annat namn' },
				[],
				[],
				[{ before: scopedReceiver(), after: scopedReceiver() }]
			)
		).rejects.toBeInstanceOf(ReceiverChangedError);
		expect((await getDoc(at(owner(), 'assignments/a1'))).get('name')).toBe(a.name);
	});

	it('creates a receiver the view made up, and writes nothing for a change that changes nothing', async () => {
		// An employer older than the account's receivers: the view shows a receiver that is not stored.
		const made = scopedReceiver({ rows: [], mapping: {} });
		const first = scopedReceiver({ rows: [{ id: 'R1', name: 'Arbete' }], mapping: {} });
		await allowed(saveScopedReceiver(owner(), OWNER, made, first));
		expect(receiverCodec.fromData('m1', (await getDoc(ref())).data()!)).toEqual(first);
		const updatedAt = (await getDoc(ref())).get('updatedAt');
		await allowed(saveScopedReceiver(owner(), OWNER, first, first));
		expect((await getDoc(ref())).get('updatedAt')).toEqual(updatedAt);
	});

	it('saves a new employer with its receiver', async () => {
		const made = scopedReceiver({ id: 'm7', rows: [], mapping: {} });
		await allowed(
			saveEmployer(owner(), OWNER, null, employer(), null, [{ before: null, after: made }])
		);
		expect(
			receiverCodec.fromData('m7', (await getDoc(at(owner(), 'receivers/m7'))).data()!)
		).toEqual(made);
	});

	it('refuses a change of the scope, and deleting the receiver', async () => {
		await saveScopedReceiver(owner(), OWNER, null, scopedReceiver());
		await denied(
			saveScopedReceiver(
				owner(),
				OWNER,
				scopedReceiver(),
				scopedReceiver({ scope: { kind: 'customer', id: 'k1' } })
			)
		);
		await denied(deleteDoc(ref()));
	});

	it.each([
		['an unknown kind of scope', { scope: { kind: 'world', id: 'g1' } }],
		['a scope with an extra field', { scope: { kind: 'employer', id: 'g1', more: 1 } }],
		['no scope', { scope: null }],
		['an empty name', { name: '' }],
		['rows that are not a list', { rows: {} }],
		['a field the app does not have', { position: 1 }]
	])('refuses a receiver with %s', async (_, overrides) => {
		await denied(setDoc(ref(), raw(overrides)));
	});

	it('takes a receiver with or without the day its first period begins, but not another value', async () => {
		await allowed(setDoc(ref(), without(raw(), 'firstFrom')));
		await allowed(setDoc(at(owner(), 'receivers/m2'), raw({ firstFrom: '2026-12-14' })));
		await denied(setDoc(at(owner(), 'receivers/m3'), raw({ firstFrom: '14 dec' })));
	});

	it('refuses to create a receiver that is there, so that a move made twice fails', async () => {
		await allowed(setDoc(ref(), raw()));
		await denied(setDoc(ref(), raw({ name: 'En gång till' })));
	});

	it('refuses a receiver without the month-end setting', async () => {
		await denied(setDoc(ref(), without(raw(), 'breakAtMonthEnd')));
	});
});

describe('reports per period (ADR 0024)', () => {
	const id = 'm1_2026-12-28';
	const ref = (reportId = id) => at(owner(), `reports/${reportId}`);
	const draft = (overrides: Partial<Report> = {}): Report =>
		receiverReport('2026-12-28', '2026-12-31', 'draft', {
			overrides: [{ rowId: 'R-arbete', date: '2026-12-29', minutes: 450 }],
			...overrides
		});
	/** The report as the app sends it; the server sets the snapshot's time. */
	const sent = (base: Report = draft()): Report => ({
		...base,
		status: 'sent',
		lines: [{ rowId: 'R-arbete', minutesPerDay: [480, 450, 480, 0] }],
		byAssignment: { a1: 1410 },
		snapshot: {
			sentAt: 0,
			receiverName: 'Exempelkonsult AB',
			rowNames: { 'R-arbete': 'Arbete' },
			assignmentNames: { a1: 'Exempeluppdraget' },
			actualMinutes: 1500
		}
	});
	const rawCreate = (r: Report, reportId = r.id) =>
		setDoc(ref(reportId), { ...reportCodec.toData(r), ...createMeta() });
	const rawUpdate = (r: Report) =>
		updateDoc(ref(r.id), { ...reportCodec.toData(r), ...updateMeta() });
	const stored = async (reportId = id) =>
		reportCodec.fromData(reportId, (await getDoc(ref(reportId))).data()!);

	it('lets a draft be saved, changed with a new end, and deleted', async () => {
		await allowed(saveDraft(owner(), OWNER, draft(), false));
		await allowed(
			saveDraft(owner(), OWNER, draft({ to: '2027-01-03', mode: 'actualQuarter' }), true)
		);
		expect(await stored()).toMatchObject({ to: '2027-01-03', status: 'draft', lines: [] });
		// A device that has not seen the stored draft yet still gets its change in.
		await allowed(saveDraft(owner(), OWNER, draft({ to: '2026-12-30' }), false));
		expect(await stored()).toMatchObject({ to: '2026-12-30' });
		await allowed(deleteDraft(owner(), OWNER, id));
		expect((await getDoc(ref())).exists()).toBe(false);
	});

	it.each([
		['an id that does not match its fields', draft(), 'm2_2026-12-28'],
		['an id from another first day', draft(), 'm1_2026-12-29'],
		['an end before the start', draft({ to: '2026-12-27' }), id],
		['fifteen days', draft({ to: '2027-01-11' }), id],
		['a day that is not a date', draft({ to: '2026-12-3x' }), id]
	])('refuses a draft with %s', async (_, r, reportId) => {
		await denied(rawCreate(r, reportId));
	});

	it('allows a period of fourteen days over a year end', async () => {
		await allowed(rawCreate(draft({ to: '2027-01-10' })));
	});

	it('sends a draft and a period without one, with the server’s time in the snapshot', async () => {
		await saveDraft(owner(), OWNER, draft(), false);
		await expect(sendPeriodReport(owner(), OWNER, sent(), draft())).resolves.toMatchObject({
			status: 'sent'
		});
		expect((await getDoc(ref())).data()?.snapshot.sentAt).toBeInstanceOf(Timestamp);
		const next = receiverReport('2027-01-01', '2027-01-03', 'draft');
		await expect(sendPeriodReport(owner(), OWNER, sent(next), null)).resolves.toMatchObject({
			id: 'm1_2027-01-01'
		});
	});

	it('refuses a sent report without what was reported per assignment, or without a snapshot', async () => {
		await denied(
			setDoc(ref(), {
				...reportCodec.toData({ ...sent(), byAssignment: null }),
				snapshot: { ...reportCodec.toData(sent()).snapshot, sentAt: serverTimestamp() },
				...createMeta()
			})
		);
		await denied(rawCreate({ ...sent(), snapshot: null }));
		// A snapshot time of the device's own is refused too.
		await denied(rawCreate(sent()));
	});

	it('refuses a new report that starts unlocked, and a draft written over a sent report', async () => {
		await denied(rawCreate({ ...sent(), status: 'unlocked' }));
		await sendPeriodReport(owner(), OWNER, sent(), null);
		await denied(saveDraft(owner(), OWNER, draft(), true));
		await denied(deleteDraft(owner(), OWNER, id));
	});

	it('refuses to send a period that shares a day with one already sent', async () => {
		await sendPeriodReport(owner(), OWNER, sent(), null);
		// 23 December–5 January would hold 28–31 December.
		const over = receiverReport('2026-12-23', '2027-01-05', 'draft');
		await expect(sendPeriodReport(owner(), OWNER, sent(over), null)).rejects.toBeInstanceOf(
			PeriodTakenError
		);
		// One that starts on its last day shares that day.
		const last = receiverReport('2026-12-31', '2027-01-03', 'draft');
		await expect(sendPeriodReport(owner(), OWNER, sent(last), null)).rejects.toBeInstanceOf(
			PeriodTakenError
		);
		expect((await getDoc(ref('m1_2026-12-31'))).exists()).toBe(false);
	});

	it('sends the periods before and after a sent one, and the same days to another receiver', async () => {
		await sendPeriodReport(owner(), OWNER, sent(), null);
		const before = receiverReport('2026-12-21', '2026-12-27', 'draft');
		const after = receiverReport('2027-01-01', '2027-01-03', 'draft');
		const customer = receiverReport('2026-12-28', '2027-01-03', 'draft', { receiverId: 'm2' });
		await expect(sendPeriodReport(owner(), OWNER, sent(before), null)).resolves.toBeDefined();
		await expect(sendPeriodReport(owner(), OWNER, sent(after), null)).resolves.toBeDefined();
		await expect(sendPeriodReport(owner(), OWNER, sent(customer), null)).resolves.toBeDefined();
	});

	it('does not let a draft or a report per week stand in the way of a send', async () => {
		await saveDraft(owner(), OWNER, receiverReport('2026-12-21', '2026-12-29', 'draft'), false);
		await expect(sendPeriodReport(owner(), OWNER, sent(), null)).resolves.toBeDefined();
	});

	it('unlocks with a reason and logs the period', async () => {
		const first = await sendPeriodReport(owner(), OWNER, sent(), null);
		const unlocked = await unlockPeriodReport(owner(), OWNER, first, 'Fel rad på tisdag');
		expect(unlocked.status).toBe('unlocked');
		const log = (await getDoc(at(owner(), `changeLog/${unlocked.lastChangeId}`))).data()!;
		expect(log).toMatchObject({
			path: `reports/${id}`,
			action: 'unlock',
			week: null,
			from: '2026-12-28',
			to: '2026-12-31',
			reason: 'Fel rad på tisdag'
		});
		expect((await getDoc(ref())).data()?.snapshot.sentAt).toBeInstanceOf(Timestamp);
	});

	it('refuses an unlock without a reason or without a log entry, and any other change of a sent report', async () => {
		const first = await sendPeriodReport(owner(), OWNER, sent(), null);
		await expect(unlockPeriodReport(owner(), OWNER, first, '  ')).rejects.toBeInstanceOf(
			LockedChangeError
		);
		await denied(updateDoc(ref(), { status: 'unlocked', updatedAt: serverTimestamp() }));
		await denied(updateDoc(ref(), { mode: 'actualQuarter', updatedAt: serverTimestamp() }));
		await denied(deleteDoc(ref()));
	});

	it('refuses an unlock whose log entry names another period or a week', async () => {
		await sendPeriodReport(owner(), OWNER, sent(), null);
		const unlockWith = (logOverrides: DocumentData) => {
			const db = owner();
			const batch = writeBatch(db);
			batch.set(
				at(db, 'changeLog/l1'),
				logEntry({
					path: `reports/${id}`,
					action: 'unlock',
					week: null,
					from: '2026-12-28',
					to: '2026-12-31',
					before: { status: 'sent' },
					after: { status: 'unlocked' },
					reason: 'Fel rad',
					...logOverrides
				})
			);
			batch.update(at(db, `reports/${id}`), {
				status: 'unlocked',
				lastChangeId: 'l1',
				updatedAt: serverTimestamp()
			});
			return batch.commit();
		};
		await denied(unlockWith({ to: '2026-12-30' }));
		await denied(unlockWith({ from: '2026-12-27' }));
		await denied(unlockWith({ week: '2026-W53' }));
		await denied(unlockWith({ reason: '' }));
		await allowed(unlockWith({}));
	});

	it('changes and sends an unlocked report again with new log entries, but keeps its period', async () => {
		const first = await sendPeriodReport(owner(), OWNER, sent(), null);
		const unlocked = await unlockPeriodReport(owner(), OWNER, first, 'Fel rad på tisdag');
		await expect(
			savePeriodReport(owner(), OWNER, { ...unlocked, to: '2027-01-03' }, 'Längre period')
		).rejects.toBeInstanceOf(LockedChangeError);
		await denied(rawUpdate({ ...unlocked, mode: 'actualQuarter' }));
		const corrected = {
			...sent(unlocked),
			lines: [{ rowId: 'R-arbete', minutesPerDay: [480, 480, 480, 0] }],
			overrides: []
		};
		const again = await sendPeriodReport(owner(), OWNER, corrected, unlocked);
		expect(again.status).toBe('sent');
		expect(again.lastChangeId).not.toBe(unlocked.lastChangeId);
		const log = (await getDoc(at(owner(), `changeLog/${again.lastChangeId}`))).data()!;
		expect(log).toMatchObject({ action: 'send', reason: 'Fel rad på tisdag' });
		expect((await stored()).lines).toEqual(corrected.lines);
	});

	it('refuses a logged change that moves the end of an unlocked report', async () => {
		const first = await sendPeriodReport(owner(), OWNER, sent(), null);
		await unlockPeriodReport(owner(), OWNER, first, 'Fel rad på tisdag');
		// Past the app: a logged change with the log entry naming the new period.
		const loggedChange = (logId: string, change: DocumentData, logTo: string) => {
			const db = owner();
			const batch = writeBatch(db);
			batch.set(
				at(db, `changeLog/${logId}`),
				logEntry({
					path: `reports/${id}`,
					action: 'update',
					week: null,
					from: '2026-12-28',
					to: logTo,
					before: {},
					after: change,
					reason: 'Rättad'
				})
			);
			batch.update(at(db, `reports/${id}`), {
				...change,
				lastChangeId: logId,
				updatedAt: serverTimestamp()
			});
			return batch.commit();
		};
		await denied(loggedChange('l8', { to: '2027-01-03' }, '2027-01-03'));
		await denied(loggedChange('l8', { to: '2026-12-30' }, '2026-12-30'));
		await allowed(loggedChange('l8', { mode: 'actualQuarter' }, '2026-12-31'));
	});
});

describe('the change log’s period (ADR 0024)', () => {
	const write = (overrides: DocumentData) =>
		setDoc(at(owner(), 'changeLog/l1'), logEntry({ path: 'reports/m1_2026-12-28', ...overrides }));

	it('takes a period without a week', async () => {
		await allowed(write({ week: null, from: '2026-12-28', to: '2026-12-31' }));
	});

	it.each([
		['a start without an end', { week: null, from: '2026-12-28' }],
		['an end without a start', { week: null, to: '2026-12-31' }],
		['a period and a week', { from: '2026-12-28', to: '2026-12-31' }],
		['a start that is not a day', { week: null, from: 'måndag', to: '2026-12-31' }]
	])('refuses %s', async (_, overrides) => {
		await denied(write(overrides));
	});
});
