// The move to receivers on the top level with Firestore replaced by a recorder: what it reads out
// of an export, when it is refused and what one batch writes. That the rules accept the batch is
// tested in a real Chrome against the emulators (test/e2e/byte.e2e.ts).
import type { Firestore } from 'firebase/firestore';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const recorded = vi.hoisted(() => ({
	sets: [] as { path: string; data: Record<string, unknown> }[],
	commits: 0
}));

vi.mock('firebase/firestore', async (importOriginal) => {
	const real = await importOriginal<typeof import('firebase/firestore')>();
	const ref = (...segments: string[]) => ({ path: segments.join('/') });
	return {
		...real,
		doc: (parent: unknown, ...segments: string[]) =>
			segments.length === 0 ? ref((parent as { path: string }).path, 'logg1') : ref(...segments),
		collection: (_db: unknown, ...segments: string[]) => ref(...segments),
		serverTimestamp: () => 'SERVERTID',
		writeBatch: () => ({
			set: (r: { path: string }, data: Record<string, unknown>) =>
				recorded.sets.push({ path: r.path, data }),
			commit: async () => void recorded.commits++
		})
	};
});

const { exportedAccount, moveToReceivers, MoveRefusedError } = await import('./flytt.ts');

const db = {} as Firestore;
const U = 'users/testperson-1/';
const ids = () => {
	let next = 0;
	return () => `ny${++next}`;
};

// A made-up account as the export reads it: an employer, a customer, an assignment with a code,
// the employer's and the customer's receivers below it, and a sent week.
const documents = [
	{ path: 'employers/g1', data: { name: 'Exempelkonsult AB', suggestionMode: 'actualQuarter' } },
	{ path: 'customers/k1', data: { name: 'Kund A' } },
	{ path: 'assignments/a1', data: { name: 'Uppdrag A', employerId: 'g1', customerId: 'k1' } },
	{ path: 'assignments/a1/codes/c1', data: { name: 'Utveckling' } },
	{
		path: 'assignments/a1/receivers/r1',
		data: {
			name: 'Exempelkonsult AB',
			position: 1,
			party: { kind: 'employer', id: 'g1' },
			codes: [{ id: 'R1', name: 'Kund A' }],
			mapping: { c1: 'R1' }
		}
	},
	{
		path: 'assignments/a1/receivers/r2',
		data: {
			name: 'Kund A',
			position: 2,
			party: { kind: 'customer', id: 'k1' },
			codes: [{ id: 'K1', name: 'Timmar' }],
			mapping: { c1: 'K1' }
		}
	},
	{ path: 'assignments/a1/receivers/r3', data: { name: 'Mellanhand', position: 3 } },
	{
		path: 'reports/a1_r1_2026-W50',
		data: { assignmentId: 'a1', receiverId: 'r1', week: '2026-W50', status: 'sent' }
	},
	{ path: 'entries/e1', data: {} }
];

beforeEach(() => {
	recorded.sets = [];
	recorded.commits = 0;
});

describe('exportedAccount', () => {
	it('reads the documents the move needs by their paths', () => {
		const account = exportedAccount(documents);
		expect(account.employers.map((e) => e.id)).toEqual(['g1']);
		expect(account.assignments.map((a) => a.employerId)).toEqual(['g1']);
		expect(account.codes.a1!.map((c) => [c.id, c.assignmentId])).toEqual([['c1', 'a1']]);
		expect(account.legacy.map((r) => [r.id, r.assignmentId])).toEqual([
			['r1', 'a1'],
			['r2', 'a1'],
			['r3', 'a1']
		]);
		expect(account.weeks.map((w) => w.week)).toEqual(['2026-W50']);
		expect(account.receivers).toEqual([]);
	});
});

describe('moveToReceivers', () => {
	it('writes the receivers and one log entry in a batch, and names what is not moved', async () => {
		const result = await moveToReceivers(db, 'testperson-1', documents, '2026-12-16', ids());
		expect(result.left).toEqual(['Mellanhand']);
		expect(result.unreported).toEqual([]);
		expect(recorded.commits).toBe(1);
		expect(recorded.sets.map((s) => s.path.replace(U, ''))).toEqual([
			'receivers/g1',
			'receivers/k1',
			'changeLog/logg1'
		]);
		expect(recorded.sets[0]!.data).toMatchObject({
			name: 'Exempelkonsult AB',
			scope: { kind: 'employer', id: 'g1' },
			suggestionMode: 'actualQuarter',
			rows: [{ id: 'R1', name: 'Kund A' }],
			mapping: { c1: 'R1' },
			breakAtMonthEnd: true,
			firstFrom: '2026-12-14',
			archived: false,
			schemaVersion: 1,
			createdAt: 'SERVERTID'
		});
		expect(recorded.sets[1]!.data).toMatchObject({
			name: 'Kund A',
			scope: { kind: 'customer', id: 'k1' },
			rows: [{ id: 'K1', name: 'Timmar' }]
		});
		expect(recorded.sets[2]!.data).toMatchObject({
			path: 'receivers',
			action: 'create',
			week: null,
			before: null,
			after: { receiverIds: ['g1', 'k1'] },
			reason: 'Bytt till rapport per mottagare',
			by: 'app'
		});
	});

	const refused = async (extra: (typeof documents)[number][], drop: string[] = []) => {
		const error = await moveToReceivers(
			db,
			'testperson-1',
			[...documents.filter((d) => !drop.includes(d.path)), ...extra],
			'2026-12-16',
			ids()
		).catch((e: unknown) => e);
		expect(error).toBeInstanceOf(MoveRefusedError);
		expect(recorded.sets).toEqual([]);
		return (error as InstanceType<typeof MoveRefusedError>).why;
	};

	it('is refused, with nothing written, for an account that is moved', async () => {
		expect(await refused([{ path: 'receivers/m1', data: { name: 'Exempelkonsult AB' } }])).toBe(
			'moved'
		);
	});

	it('is refused while a weekly report is unlocked', async () => {
		expect(
			await refused([
				{
					path: 'reports/a1_r1_2026-W51',
					data: { assignmentId: 'a1', receiverId: 'r1', week: '2026-W51', status: 'unlocked' }
				}
			])
		).toBe('unlocked');
	});

	it('is refused when the employer would get more rows than a receiver can have', async () => {
		const codes = Array.from({ length: 101 }, (_, i) => ({
			path: `assignments/a1/codes/x${i}`,
			data: { name: `Kod ${i}`, order: i + 1 }
		}));
		expect(await refused(codes)).toBe('rows');
	});

	it('is refused without an employer or a customer’s receiver to move', async () => {
		expect(await refused([], ['employers/g1', 'assignments/a1/receivers/r2'])).toBe('nothing');
	});
});
