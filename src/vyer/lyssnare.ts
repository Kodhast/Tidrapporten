// Listeners the views share: the codes and the receivers of every assignment, and the time.
import type { Firestore } from 'firebase/firestore';
import { useEffect, useState } from 'react';
import { codeCodec, legacyReceiverCodec, type Codec } from '../data/dokument.ts';
import { codesPath, receiversPath, watchCollection } from '../data/installningar.ts';
import type { Id, LegacyReceiver, TimeCode, UtcMillis } from '../domain/types.ts';

/** A collection under each assignment, by assignment id; an id is missing until its values come. */
const usePerAssignment = <T>(
	db: Firestore,
	uid: Id,
	assignmentIds: readonly Id[],
	path: (assignmentId: Id) => string,
	codec: Codec<T>
) => {
	const [values, setValues] = useState<Record<Id, T[]>>({});
	const key = assignmentIds.join(',');
	useEffect(() => {
		const stops = key
			.split(',')
			.filter(Boolean)
			.map((id) =>
				watchCollection(
					db,
					uid,
					path(id),
					codec,
					(list) => setValues((v) => ({ ...v, [id]: list })),
					id
				)
			);
		return () => stops.forEach((stop) => stop());
		// The path and the codec are module constants.
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [db, uid, key]);
	return values;
};

/** The codes of every assignment, by assignment id. */
export const useCodes = (db: Firestore, uid: Id, assignmentIds: readonly Id[]) =>
	usePerAssignment<TimeCode>(db, uid, assignmentIds, codesPath, codeCodec);

/** The receivers of every assignment, by assignment id. */
export const useReceivers = (db: Firestore, uid: Id, assignmentIds: readonly Id[]) =>
	usePerAssignment<LegacyReceiver>(db, uid, assignmentIds, receiversPath, legacyReceiverCodec);

const MINUTE = 60_000;

/** The time, moved on at each whole minute and when the app is shown again. */
export const useNow = (): UtcMillis => {
	const [now, setNow] = useState(() => Date.now());
	useEffect(() => {
		let timeout: ReturnType<typeof setTimeout>;
		const tick = () => {
			setNow(Date.now());
			timeout = setTimeout(tick, MINUTE - (Date.now() % MINUTE));
		};
		timeout = setTimeout(tick, MINUTE - (Date.now() % MINUTE));
		const shown = () => {
			if (document.visibilityState === 'visible') setNow(Date.now());
		};
		document.addEventListener('visibilitychange', shown);
		return () => {
			clearTimeout(timeout);
			document.removeEventListener('visibilitychange', shown);
		};
	}, []);
	return now;
};
