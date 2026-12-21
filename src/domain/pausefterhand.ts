// A lunch or an errand put into a saved interval afterwards (issue 168): where it begins by
// default, what the owner typed, and how the interval makes room for it. The pause itself is a
// pause of its own with its kind (ADR 0022), as from the timer.
import { CLOCK_ERROR, parseClock } from './dag.ts';
import type { Span } from './intervall.ts';
import { addDays, atLocalTime, clockOf, dateOf } from './tid.ts';
import type { PauseResult } from './timer.ts';
import type { Entry, Id, PauseKind, UtcMillis } from './types.ts';

const MINUTE = 60_000;

/** An entry with a time span, which a pause can be put into. */
export type IntervalEntry = Entry & { time: Span & { kind: 'interval' } };

export const isIntervalEntry = (entry: Entry): entry is IntervalEntry =>
	entry.time.kind === 'interval';

const floorMinute = (at: UtcMillis) => Math.floor(at / MINUTE) * MINUTE;
const ceilMinute = (at: UtcMillis) => Math.ceil(at / MINUTE) * MINUTE;
const QUARTER_MS = 15 * MINUTE;

/** Where a lunch begins by default when it is put into an interval afterwards (issue 168). */
export const LUNCH_START = '11:30';

/**
 * Where a pause put into the interval afterwards begins by default (issue 168): a lunch at 11:30,
 * an errand in the middle on a quarter, both moved so that the pause of `minutes` lies inside
 * the interval when it can.
 */
export const intervalPauseStart = (kind: PauseKind, interval: Span, minutes: number): UtcMillis => {
	const wanted =
		kind === 'lunch'
			? atLocalTime(dateOf(interval.start), LUNCH_START)
			: Math.round((interval.start + interval.end - minutes * MINUTE) / 2 / QUARTER_MS) *
				QUARTER_MS;
	const latest = floorMinute(interval.end - minutes * MINUTE);
	return Math.max(ceilMinute(interval.start), Math.min(wanted, latest));
};

/**
 * A pause put into a saved interval afterwards (issue 168), from the typed start and the length:
 * the clock time on the interval's first day, or its second for an interval over midnight. It must
 * lie inside the interval; a pause that reaches within a minute of the interval's start or end
 * takes that part too, since an interval is at least a minute. It may not take the whole interval.
 */
export const parseIntervalPause = (text: string, minutes: number, interval: Span): PauseResult => {
	const clock = parseClock(text);
	if (!clock) return { error: CLOCK_ERROR };
	const first = dateOf(interval.start);
	let from = atLocalTime(first, clock);
	if (from < floorMinute(interval.start) && dateOf(interval.end) !== first) {
		from = atLocalTime(addDays(first, 1), clock);
	}
	const until = from + minutes * MINUTE;
	const label = `${clockOf(interval.start)}–${clockOf(interval.end)}`;
	if (from < floorMinute(interval.start) || until > ceilMinute(interval.end)) {
		return { error: `Pausen måste ligga inom ${label}` };
	}
	const pause = {
		from: from - interval.start < MINUTE ? interval.start : from,
		until: interval.end - until < MINUTE ? interval.end : until
	};
	if (pause.from === interval.start && pause.until === interval.end) {
		return { error: 'Pausen kan inte ta hela intervallet. Radera intervallet i stället.' };
	}
	return { pause };
};

/**
 * The entry changes that make room for a pause inside the interval (issue 168): it ends where the
 * pause begins, and what is left after the pause is a new interval with `newId`, the same code and
 * no note. A pause at the start or the end shortens the interval instead.
 */
export const splitForPause = (
	entry: IntervalEntry,
	pause: { from: UtcMillis; until: UtcMillis },
	newId: Id
): [Entry | null, Entry][] => {
	const { start, end } = entry.time;
	const part = (id: Id, from: UtcMillis, to: UtcMillis, note: string): Entry => ({
		...entry,
		id,
		time: { kind: 'interval', start: from, end: to },
		note
	});
	if (pause.from === start) return [[entry, part(entry.id, pause.until, end, entry.note)]];
	const before = part(entry.id, start, pause.from, entry.note);
	if (pause.until === end) return [[entry, before]];
	return [
		[entry, before],
		[null, part(newId, pause.until, end, '')]
	];
};
