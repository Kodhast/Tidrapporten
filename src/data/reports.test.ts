// Sending and unlocking a report (issue 20), with Firestore replaced: which reason goes with each
// locked change. The transaction itself is saveReport's, run against the emulators in the e2e tests.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Firestore } from 'firebase/firestore';
import { report } from '../domain/testdata.ts';

interface Listener {
	filters: unknown[][];
	next: (snapshot: { docs: { id: string; data: () => Record<string, unknown> }[] }) => void;
	error: () => void;
	stop: () => void;
}
const store = vi.hoisted(() => ({
	log: new Map<string, Record<string, unknown>>(),
	listeners: [] as Listener[]
}));

vi.mock('firebase/firestore', async (importOriginal) => ({
	...(await importOriginal<typeof import('firebase/firestore')>()),
	collection: () => ({}),
	where: (...filter: unknown[]) => filter,
	query: (_collection: unknown, ...filters: unknown[][]) => filters,
	onSnapshot: (filters: unknown[][], next: Listener['next'], error: Listener['error']) => {
		const stop = vi.fn();
		store.listeners.push({ filters, next, error, stop });
		return stop;
	},
	getDoc: async (ref: { path: string }) => {
		const id = ref.path.split('/').pop()!;
		const data = store.log.get(id);
		return { id, exists: () => data !== undefined, data: () => data };
	}
}));

const saveReport = vi.hoisted(() => vi.fn());
vi.mock('./skrivning.ts', () => ({
	saveReport,
	userPath: (...parts: string[]) => parts.join('/'),
	userDoc: (_db: unknown, uid: string, path: string) => ({ path: `users/${uid}/${path}` })
}));

const { sendReport, unlockReport, watchWeekChangeLog, CHANGED_AFTER_UNLOCK } =
	await import('./reports.ts');

const db = {} as Firestore;
const draft = report('2026-W47', 'draft', [480, 0, 0, 0, 0, 0, 0]);

beforeEach(() => {
	saveReport.mockReset().mockResolvedValue(null);
	store.log.clear();
	store.listeners = [];
});

describe('sendReport', () => {
	it('sends a new or draft report without a reason', async () => {
		await sendReport(db, 'u1', draft, null);
		expect(saveReport).toHaveBeenCalledWith(db, 'u1', draft.id, { ...draft, status: 'sent' }, '');
	});

	it("sends an unlocked report again with the unlock's reason", async () => {
		store.log.set('log-1', { reason: 'Fel tidkod', action: 'unlock' });
		const unlocked = { ...draft, status: 'unlocked' as const, lastChangeId: 'log-1' };
		await sendReport(db, 'u1', draft, unlocked);
		expect(saveReport.mock.calls[0]![4]).toBe('Fel tidkod');
	});

	it('says why when the reason cannot be read', async () => {
		const unlocked = { ...draft, status: 'unlocked' as const, lastChangeId: 'saknas' };
		await sendReport(db, 'u1', draft, unlocked);
		expect(saveReport.mock.calls[0]![4]).toBe(CHANGED_AFTER_UNLOCK);
	});
});

describe('unlockReport', () => {
	it('unlocks with the reason given', async () => {
		const sent = { ...draft, status: 'sent' as const };
		await unlockReport(db, 'u1', sent, 'Fel tidkod');
		expect(saveReport).toHaveBeenCalledWith(
			db,
			'u1',
			sent.id,
			{ ...sent, status: 'unlocked' },
			'Fel tidkod'
		);
	});
});

describe('watchWeekChangeLog (issue 218)', () => {
	const snapshot = (...ids: string[]) => ({
		docs: ids.map((id) => ({ id, data: () => ({ path: 'entries/e1', action: 'update' }) }))
	});
	const watch = () => {
		const onChange = vi.fn();
		const onError = vi.fn();
		const stop = watchWeekChangeLog(db, 'u1', '2026-W47', onChange, onError);
		const [ofWeek, ofPeriods] = store.listeners as [Listener, Listener];
		const shown = () => onChange.mock.lastCall?.[0].map((l: { id: string }) => l.id);
		return { onChange, onError, stop, ofWeek, ofPeriods, shown };
	};

	it('asks for the week, and for the periods that begin early enough to end in it', () => {
		const { ofWeek, ofPeriods } = watch();
		expect(ofWeek.filters).toEqual([['week', '==', '2026-W47']]);
		// A period of 14 days from 3 November ends on Monday 16 November.
		expect(ofPeriods.filters).toEqual([
			['from', '>=', '2026-11-03'],
			['from', '<=', '2026-11-22']
		]);
	});

	it('waits for both answers and follows either', () => {
		const { onChange, ofWeek, ofPeriods, shown } = watch();
		ofWeek.next(snapshot('a'));
		expect(onChange).not.toHaveBeenCalled();
		ofPeriods.next(snapshot('b'));
		expect(shown()).toEqual(['a', 'b']);
		ofPeriods.next(snapshot('b', 'c'));
		expect(shown()).toEqual(['a', 'b', 'c']);
	});

	it('says when one of them fails, and stops both', () => {
		const { onChange, onError, stop, ofWeek, ofPeriods } = watch();
		ofPeriods.error();
		ofWeek.next(snapshot('a'));
		expect(onChange).not.toHaveBeenCalled();
		expect(onError).toHaveBeenCalledTimes(1);
		stop();
		expect(ofWeek.stop).toHaveBeenCalled();
		expect(ofPeriods.stop).toHaveBeenCalled();
	});
});
