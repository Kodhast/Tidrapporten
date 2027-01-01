// Connects the settings views to Firestore: follows what each view shows and saves through the
// data layer. The views themselves get plain values and can be tested without Firebase.
import type { Firestore } from 'firebase/firestore';
import type { Functions } from 'firebase/functions';
import { restoreFile } from '../../data/aterstall.ts';
import { useEffect, useState } from 'react';
import {
	absenceTypesPath,
	assignmentsPath,
	codesPath,
	customersPath,
	employersPath,
	ensureDefaultAbsenceTypes,
	freeDaysPath,
	receiversPath,
	saveAbsenceType,
	saveAssignment,
	saveCustomer,
	saveEmployer,
	saveFreeDay,
	saveInternalCode,
	saveReceiver,
	watchCollection
} from '../../data/installningar.ts';
import {
	absenceTypeCodec,
	assignmentCodec,
	codeCodec,
	customerCodec,
	employerCodec,
	freeDayCodec,
	legacyReceiverCodec,
	receiverCodec,
	type Codec
} from '../../data/dokument.ts';
import { readAll } from '../../data/export.ts';
import { moveToReceivers } from '../../data/flytt.ts';
import { saveScopedReceiver, scopedReceiversPath } from '../../data/periodrapporter.ts';
import { deleteAssignment, deletePart, emptyAccount } from '../../data/radering.ts';
import { readLastDay } from '../../data/timer.ts';
import { freeDaysByDate } from '../../domain/helgdagar.ts';
import { sickDaysOf } from '../../domain/sjukskrivning.ts';
import { exportFile, exportFileName } from '../../data/exportformat.ts';
import {
	INTERNAL_NAME,
	internalAssignment,
	internalOf,
	newId,
	nextNumber
} from '../../domain/installningar.ts';
import {
	newReceiver,
	receiverOf,
	rowSources,
	usesReceivers,
	withCodePlaced
} from '../../domain/mottagare.ts';
import { termsOn } from '../../domain/norm.ts';
import { mondayOf } from '../../domain/rapportperiod.ts';
import { dateOf } from '../../domain/tid.ts';
import { scopeAssignments } from '../../domain/periodforslag.ts';
import type { Employer, Id, Receiver, ReceiverScope } from '../../domain/types.ts';
import { hasSeveralScopes, leavesSummary, scopeNameOf } from '../../domain/sjuklista.ts';
import { useCodes, useSickLeaves } from '../lyssnare.ts';
import { replaceRoute, type Route } from '../rutter.ts';
import { SjukskrivningarVy } from '../sjuk/SjukskrivningarVy';
import { FranvaroVy } from './FranvaroVy';
import { InstallningarVy } from './InstallningarVy';
import { MottagareVy } from './MottagareVy';
import { PartVy } from './PartVy';
import { UppdragVy } from './UppdragVy';

type SettingsRoute = Extract<
	Route,
	{
		view:
			| 'installningar'
			| 'uppdrag'
			| 'mottagare'
			| 'franvaro'
			| 'sjukskrivningar'
			| 'arbetsgivare'
			| 'kund';
	}
>;

export interface InstallningarRuttProps {
	db: Firestore;
	functions: Functions;
	uid: Id;
	route: SettingsRoute;
	online: boolean;
}

/** A collection below the user, or null until the first snapshot. */
function useCollection<T>(
	db: Firestore,
	uid: Id,
	path: string | null,
	codec: Codec<T>,
	parentId?: Id
): T[] | null {
	const [state, setState] = useState<{ path: string | null; values: T[] | null }>({
		path,
		values: null
	});
	useEffect(() => {
		if (path === null) return;
		return watchCollection(db, uid, path, codec, (values) => setState({ path, values }), parentId);
	}, [db, uid, path, codec, parentId]);
	// Values from another path (the view changed) are not shown while the new ones load.
	return state.path === path ? state.values : null;
}

/** Saves the value as a JSON file through the browser's download. */
const download = (name: string, value: unknown) => {
	const url = URL.createObjectURL(
		new Blob([JSON.stringify(value, null, 2)], { type: 'application/json' })
	);
	const link = document.createElement('a');
	link.href = url;
	link.download = name;
	link.click();
	URL.revokeObjectURL(url);
};

const Loading = () => <p className="kh-text-body innehall">Hämtar …</p>;

export function InstallningarRutt({ db, functions, uid, route, online }: InstallningarRuttProps) {
	// The day when the view opened; settings rarely stay open over midnight.
	const [today] = useState(() => dateOf(Date.now()));
	const assignmentId =
		route.view === 'uppdrag' ? route.id : route.view === 'mottagare' ? route.assignmentId : null;
	const assignments = useCollection(db, uid, assignmentsPath, assignmentCodec);
	// The employer's internal codes are those of its built-in assignment (ADR 0024).
	const internal =
		route.view === 'arbetsgivare' && route.id && assignments
			? internalOf(assignments, route.id)
			: undefined;
	const codesOf = assignmentId ?? internal?.id ?? null;
	const absenceTypes = useCollection(db, uid, absenceTypesPath, absenceTypeCodec);
	const freeDays = useCollection(db, uid, freeDaysPath, freeDayCodec);
	const codes = useCollection(
		db,
		uid,
		codesOf && codesPath(codesOf),
		codeCodec,
		codesOf ?? undefined
	);
	const receivers = useCollection(
		db,
		uid,
		assignmentId && receiversPath(assignmentId),
		legacyReceiverCodec,
		assignmentId ?? undefined
	);
	const employers = useCollection(db, uid, employersPath, employerCodec);
	const [sickLeavesFailed, setSickLeavesFailed] = useState(false);
	const sickLeaves = useSickLeaves(db, uid, () => setSickLeavesFailed(true));
	const customers = useCollection(db, uid, customersPath, customerCodec);
	// The receivers on the top level (ADR 0024). An account that has them gets its report settings
	// per receiver; one that has none keeps the receivers per assignment.
	const scopedAll = useCollection(db, uid, scopedReceiversPath, receiverCodec);
	const moved = scopedAll !== null && usesReceivers(scopedAll);
	// The ids of receivers a page may create: the same for an employer through the renders.
	const [freshIds] = useState(() => new Map<Id, Id>());
	// A receiver's rows take the codes of the assignments in its scope, on the employer's and the
	// customer's page.
	const pageScope: ReceiverScope | null =
		!moved || (route.view !== 'arbetsgivare' && route.view !== 'kund') || !route.id
			? null
			: { kind: route.view === 'kund' ? 'customer' : 'employer', id: route.id };
	const allCodes = useCodes(
		db,
		uid,
		pageScope && assignments
			? scopeAssignments(pageScope, assignments)
					.filter((a) => !a.archived)
					.map((a) => a.id)
			: []
	);

	// The documents are returned, so that what follows the copy works on what the copy holds.
	const saveCopy = async () => {
		const now = Date.now();
		const documents = await readAll(db, uid);
		download(exportFileName(now), exportFile(documents, now));
		return documents;
	};

	if (!assignments || !absenceTypes || !freeDays || !employers || !customers || !scopedAll) {
		return <Loading />;
	}
	const nextReceiverOrder = () => nextNumber(scopedAll.map((r) => r.order));
	// An employer always has a receiver in an account that has them. One that was never stored
	// (the employer is older than the account's receivers) is created with its first change.
	const employerReceiver = (employer: Employer): Receiver => {
		const scope: ReceiverScope = { kind: 'employer', id: employer.id };
		const stored = receiverOf(scopedAll, scope);
		if (stored) return stored;
		if (!freshIds.has(employer.id)) freshIds.set(employer.id, newId());
		return newReceiver(
			freshIds.get(employer.id)!,
			scope,
			employer.name,
			employer.suggestionMode,
			nextReceiverOrder(),
			mondayOf(today)
		);
	};
	const sourcesOf = (scope: ReceiverScope) =>
		rowSources(scope, assignments, allCodes, absenceTypes);
	const saveReport = (shown: Receiver | undefined) => (after: Receiver) =>
		saveScopedReceiver(db, uid, shown ?? null, after);

	switch (route.view) {
		case 'installningar':
			return (
				<InstallningarVy
					assignments={assignments}
					employers={employers}
					customers={customers}
					absenceTypes={absenceTypes.filter((t) => !t.archived).length}
					freeDays={freeDays.filter((d) => d.free).length}
					sickLeaves={
						sickLeavesFailed
							? 'Gick inte att läsa'
							: sickLeaves
								? leavesSummary(sickLeaves, today)
								: 'Hämtar …'
					}
					scopeToday={Object.fromEntries(
						assignments.map((a) => [a.id, (termsOn(a, today) ?? a.terms[0])?.scopePercent ?? 100])
					)}
					online={online}
					onExport={async () => {
						await saveCopy();
					}}
					onRestore={(file) => restoreFile(functions, file)}
					onMove={
						moved || scopedAll.length > 0 || !employers.some((e) => !e.archived)
							? undefined
							: // The copy first: the move is made from what it holds.
								async () => moveToReceivers(db, uid, await saveCopy(), dateOf(Date.now()))
					}
					onEmpty={async () => {
						// The copy first: without it nothing is deleted.
						await saveCopy();
						await emptyAccount(functions);
						// The defaults as at the first sign-in; the start then offers "Kom igång".
						await ensureDefaultAbsenceTypes(db, uid);
						replaceRoute({ view: 'idag' });
					}}
				/>
			);
		case 'sjukskrivningar': {
			if (!sickLeaves) return <Loading />;
			const several = hasSeveralScopes(sickLeaves, assignments, today);
			return (
				<SjukskrivningarVy
					leaves={sickLeaves}
					failed={sickLeavesFailed}
					today={today}
					scopeName={(leave) => (several ? scopeNameOf(leave, assignments, employers) : null)}
					online={online}
				/>
			);
		}
		case 'franvaro':
			return (
				<FranvaroVy
					absenceTypes={absenceTypes}
					freeDays={freeDays}
					today={today}
					online={online}
					onSaveAbsenceType={(before, after) => saveAbsenceType(db, uid, before, after)}
					onSaveFreeDay={(before, after) => saveFreeDay(db, uid, before, after)}
					onDeleteAbsenceType={(id) => deletePart(functions, { kind: 'absenceType', id })}
				/>
			);
		case 'uppdrag': {
			const assignment = route.id ? assignments.find((a) => a.id === route.id) : null;
			if (assignment === undefined)
				return <p className="kh-text-body innehall">Uppdraget finns inte.</p>;
			if (!sickLeaves || (route.id && (!codes || !receivers))) return <Loading />;
			return (
				<UppdragVy
					key={route.id ?? 'ny'}
					assignment={assignment}
					codes={codes ?? []}
					receivers={receivers ?? []}
					employers={employers}
					customers={customers}
					sickLeaves={sickLeaves}
					scoped={
						moved
							? [
									...scopedAll,
									...employers
										.filter((e) => !receiverOf(scopedAll, { kind: 'employer', id: e.id }))
										.map(employerReceiver)
								].filter((r) => !r.archived)
							: undefined
					}
					nextOrder={nextNumber(assignments.map((a) => a.order))}
					today={today}
					online={online}
					onSave={async (before, after, codeChanges, firstReceivers, rowChanges) => {
						await saveAssignment(db, uid, before, after, codeChanges, firstReceivers, rowChanges);
						if (!before) replaceRoute({ view: 'uppdrag', id: after.id });
					}}
					onLastDay={async (ending) => {
						// An empty list would suggest a too early day.
						if (sickLeavesFailed) throw new Error('sick leaves not read');
						const context = { assignments, freeDays: freeDaysByDate(freeDays) };
						const sick = sickDaysOf(ending, sickLeaves, context, today);
						const day = await readLastDay(db, uid, ending.id, sick.own);
						return { day, sharedSickTo: sick.sharedTo };
					}}
					onDelete={async (id) => {
						const refused = await deleteAssignment(functions, id);
						if (refused === null) replaceRoute({ view: 'installningar' });
						return refused;
					}}
					onDeleteCode={(id) =>
						deletePart(functions, { kind: 'code', id, assignmentId: route.id ?? '' })
					}
				/>
			);
		}
		case 'arbetsgivare': {
			const employer = route.id ? employers.find((e) => e.id === route.id) : null;
			if (employer === undefined)
				return <p className="kh-text-body innehall">Arbetsgivaren finns inte.</p>;
			const receiver = moved && employer ? employerReceiver(employer) : undefined;
			return (
				<PartVy
					key={route.id ?? 'ny'}
					kind="employer"
					value={employer}
					nextOrder={nextNumber(employers.map((e) => e.order))}
					online={online}
					today={today}
					internal={
						employer
							? {
									// Until the internal assignment's codes have come there are none to show.
									codes: (internal && codes) || [],
									onSave: async (change, row) => {
										const assignment =
											internal ??
											internalAssignment(employer, nextNumber(assignments.map((a) => a.order)));
										if (!assignment) throw new Error('The employer has no employment');
										// The row the code lands on at the employer is saved with the code.
										const placed =
											receiver &&
											withCodePlaced(
												receiver,
												change.after,
												{ name: INTERNAL_NAME, internal: true },
												row,
												change.before === null,
												newId()
											);
										await saveInternalCode(
											db,
											uid,
											assignment,
											change,
											receiver && placed ? [{ before: receiver, after: placed }] : []
										);
									},
									onDelete: (id) =>
										deletePart(functions, { kind: 'code', id, assignmentId: internal?.id ?? '' })
								}
							: undefined
					}
					report={
						receiver && {
							receiver,
							sources: sourcesOf(receiver.scope),
							onSave: saveReport(receiver)
						}
					}
					onSave={async (before, after) => {
						// A new employer gets its receiver with it, so that its assignments' codes get rows.
						await saveEmployer(
							db,
							uid,
							before,
							after,
							internal ?? null,
							!before && moved ? [{ before: null, after: employerReceiver(after) }] : []
						);
						if (!before) replaceRoute({ view: 'arbetsgivare', id: after.id });
					}}
					onDelete={async (id) => {
						const refused = await deletePart(functions, { kind: 'employer', id });
						if (refused === null) replaceRoute({ view: 'installningar' });
						return refused;
					}}
				/>
			);
		}
		case 'kund': {
			const customer = route.id ? customers.find((c) => c.id === route.id) : null;
			if (customer === undefined)
				return <p className="kh-text-body innehall">Kunden finns inte.</p>;
			const scope: ReceiverScope = { kind: 'customer', id: customer?.id ?? '' };
			// The customer's receiver, also an archived one: turning the report on again restores it.
			const stored = receiverOf(scopedAll, scope);
			return (
				<PartVy
					key={route.id ?? 'ny'}
					kind="customer"
					value={customer}
					nextOrder={nextNumber(customers.map((c) => c.order))}
					online={online}
					today={today}
					report={
						moved && customer
							? {
									receiver: stored ?? null,
									sources: sourcesOf(scope),
									onSave: saveReport(stored),
									onToggle: (on) =>
										saveScopedReceiver(
											db,
											uid,
											stored ?? null,
											stored
												? { ...stored, archived: !on }
												: newReceiver(
														newId(),
														scope,
														customer.name,
														'fillNorm',
														nextReceiverOrder(),
														mondayOf(today)
													)
										)
								}
							: undefined
					}
					onSave={async (before, after) => {
						await saveCustomer(db, uid, before, after);
						if (!before) replaceRoute({ view: 'kund', id: after.id });
					}}
					onDelete={async (id) => {
						const refused = await deletePart(functions, { kind: 'customer', id });
						if (refused === null) replaceRoute({ view: 'installningar' });
						return refused;
					}}
				/>
			);
		}
		case 'mottagare': {
			if (!codes || !receivers) return <Loading />;
			const receiver = route.id ? receivers.find((r) => r.id === route.id) : null;
			if (receiver === undefined)
				return <p className="kh-text-body innehall">Mottagaren finns inte.</p>;
			return (
				<MottagareVy
					key={route.id ?? 'ny'}
					assignmentId={route.assignmentId}
					receiver={receiver}
					receivers={receivers}
					codes={codes}
					absenceTypes={absenceTypes}
					online={online}
					onSave={async (before, after) => {
						await saveReceiver(db, uid, before, after);
						if (!before) {
							replaceRoute({ view: 'mottagare', assignmentId: after.assignmentId, id: after.id });
						}
					}}
					onDelete={async (id) => {
						const refused = await deletePart(functions, {
							kind: 'receiver',
							id,
							assignmentId: route.assignmentId
						});
						if (refused === null) replaceRoute({ view: 'uppdrag', id: route.assignmentId });
						return refused;
					}}
				/>
			);
		}
	}
}
