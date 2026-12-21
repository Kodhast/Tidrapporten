// The move to receivers on the top level (ADR 0024), written from what the JSON export read: the
// copy the owner downloads and the move come from the same reading of the server.
import { collection, doc, writeBatch, type DocumentData, type Firestore } from 'firebase/firestore';
import {
	leftBehind,
	MAX_ROWS,
	movedReceivers,
	unlockedWeeks,
	unreported,
	type MoveInput
} from '../domain/flytt.ts';
import { newId } from '../domain/installningar.ts';
import type {
	Assignment,
	Customer,
	Employer,
	Id,
	IsoDate,
	LegacyReceiver,
	LegacyReport,
	Receiver,
	TimeCode
} from '../domain/types.ts';
import {
	assignmentCodec,
	codeCodec,
	customerCodec,
	employerCodec,
	isLegacyReportData,
	legacyReceiverCodec,
	legacyReportCodec,
	receiverCodec
} from './dokument.ts';
import { createMeta } from './kodning.ts';
import { scopedReceiversPath } from './periodrapporter.ts';
import { logData, userDoc, userPath } from './skrivning.ts';

/**
 * Why an account is not moved: it is moved already, a weekly report is unlocked, it has no
 * employer, or a receiver would get more rows than the rules allow.
 */
export type MoveRefusal = 'moved' | 'unlocked' | 'nothing' | 'rows';

export class MoveRefusedError extends Error {
	readonly why: MoveRefusal;
	constructor(why: MoveRefusal) {
		super(`The account is not moved: ${why}`);
		this.why = why;
	}
}

export interface ExportedAccount extends MoveInput {
	/** The receivers the account already has on the top level. */
	receivers: Receiver[];
}

/** The parts of an export the move reads, by the documents' paths. */
export const exportedAccount = (
	documents: readonly { path: string; data: DocumentData }[]
): ExportedAccount => {
	const employers: Employer[] = [];
	const customers: Customer[] = [];
	const assignments: Assignment[] = [];
	const legacy: LegacyReceiver[] = [];
	const codes: Record<Id, TimeCode[]> = {};
	const receivers: Receiver[] = [];
	const weeks: LegacyReport[] = [];
	for (const { path, data } of documents) {
		const [top, id, sub, subId] = path.split('/') as [string, string, string?, string?];
		if (top === 'employers') employers.push(employerCodec.fromData(id, data));
		else if (top === 'customers') customers.push(customerCodec.fromData(id, data));
		else if (top === scopedReceiversPath) receivers.push(receiverCodec.fromData(id, data));
		else if (top === 'reports' && isLegacyReportData(data))
			weeks.push(legacyReportCodec.fromData(id, data));
		else if (top === 'assignments' && sub === undefined)
			assignments.push(assignmentCodec.fromData(id, data));
		else if (top === 'assignments' && sub === 'codes' && subId)
			(codes[id] ??= []).push(codeCodec.fromData(subId, data, id));
		else if (top === 'assignments' && sub === 'receivers' && subId)
			legacy.push(legacyReceiverCodec.fromData(subId, data, id));
	}
	return { employers, customers, assignments, legacy, codes, receivers, weeks };
};

export interface MoveResult {
	/** The receivers the account got. */
	receivers: Receiver[];
	/** The names of the old receivers that were not moved. */
	left: string[];
	/** The names of the assignments whose time no receiver gets. */
	unreported: string[];
}

/**
 * Gives the account its receivers on the top level, in one batch with a change log entry
 * (ADR 0009). Refused, with nothing written, when it has such receivers already, when a weekly
 * report is unlocked (it is sent again first: after the move the weeks are not reported), or when
 * it has no employer to report to. The old receivers and the weekly reports are left as they are.
 * A receiver's id is its party's, so a second move of the same account (another device, or one
 * made from an old reading) writes over a created document, which the rules refuse: the whole
 * batch fails.
 */
export const moveToReceivers = async (
	db: Firestore,
	uid: Id,
	documents: readonly { path: string; data: DocumentData }[],
	today: IsoDate,
	makeId: () => Id = newId
): Promise<MoveResult> => {
	const account = exportedAccount(documents);
	if (account.receivers.length > 0) throw new MoveRefusedError('moved');
	if (unlockedWeeks(account.weeks).length > 0) throw new MoveRefusedError('unlocked');
	const receivers = movedReceivers(account, today, makeId);
	if (receivers.length === 0) throw new MoveRefusedError('nothing');
	if (receivers.some((r) => r.rows.length > MAX_ROWS)) throw new MoveRefusedError('rows');
	const batch = writeBatch(db);
	for (const receiver of receivers) {
		batch.set(userDoc(db, uid, userPath(scopedReceiversPath, receiver.id)), {
			...receiverCodec.toData(receiver),
			...createMeta()
		});
	}
	batch.set(
		doc(collection(db, 'users', uid, 'changeLog')),
		logData({
			path: scopedReceiversPath,
			action: 'create',
			week: null,
			before: null,
			after: { receiverIds: receivers.map((r) => r.id) },
			reason: 'Bytt till rapport per mottagare'
		})
	);
	await batch.commit();
	return {
		receivers,
		left: leftBehind(account.legacy, receivers).map((r) => r.name),
		unreported: unreported(account.assignments, receivers).map((a) => a.name)
	};
};
