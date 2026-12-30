// A lunch or an errand put into a saved interval afterwards (issue 168): where it begins by
// default, what the owner typed, and how the interval makes room for it. The pause itself is a
// pause of its own with its kind (ADR 0022), as from the timer. Also a pause added to a day as such
// (issue 210), whether it lies in work or not.
import { CLOCK_ERROR, listed, parseClock, spanLabel } from './dag.ts';
import { clipToDay, isTimerForgotten, subtract, type Span } from './intervall.ts';
import { pauseSpans, type DayPauses } from './pauser.ts';
import { addDays, atLocalTime, clockOf, dateOf } from './tid.ts';
import { isPaused, PAUSE_END_ERROR, timerEntry, type PauseResult } from './timer.ts';
import type { Entry, Id, IsoDate, PauseKind, Timer, UtcMillis } from './types.ts';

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

/**
 * What an interval over pauses of their own is saved as (issue 210): the parts beside them, since a
 * pause may not overlap work (ADR 0022). The interval as it is when no pause lies in it, and when
 * the pauses leave nothing of it: then it is meant instead of them.
 */
export const besidePauses = (interval: Span, breaks: readonly Span[]): Span[] => {
	const parts = subtract(interval, breaks).filter((p) => p.end - p.start >= MINUTE);
	return parts.length > 0 ? parts : [interval];
};

/** What a pause of its own on a day does (issue 210): to which intervals, or to the timer. */
export interface PausePlan {
	span: Span;
	/** The intervals that make room, with what they become. */
	changes: [Entry | null, Entry][];
	/** The pause is in the running timer's time and goes on the timer, as its Lunch. */
	onTimer: boolean;
}

export interface PausePlanInput {
	date: IsoDate;
	/** The typed clock times. */
	start: string;
	end: string;
	/** The day's entries; the running timer's own is passed over. */
	entries: readonly Entry[];
	pauses: DayPauses;
	timer: Timer | null;
	now: UtcMillis;
	/** The id of the part after the pause when an interval is split. */
	newId: () => Id;
}

const FUTURE_ERROR = 'Pausen kan inte börja senare än nu';

const withoutRunning = (entries: readonly Entry[], timer: Timer | null) => {
	const running = timer && timerEntry(timer, timer.start).id;
	return entries.filter((e) => e.id !== running);
};

/**
 * A new pause on the day from what the owner typed (issue 210). Every interval with a code that it
 * touches makes room; the seconds a stopped timer leaves at an interval's ends go with the pause's
 * edge, as in `parseIntervalPause`. It may not overlap another pause or absence, nor take a whole
 * interval. In the running timer's time it goes by the timer's rules, as `parsePause`.
 */
export const planPause = (
	input: PausePlanInput
): PausePlan | { error: { field: 'start' | 'end'; message: string } } => {
	const { date, timer, now } = input;
	const fail = (field: 'start' | 'end', message: string) => ({ error: { field, message } });
	const startClock = parseClock(input.start);
	if (!startClock) return fail('start', CLOCK_ERROR);
	const endClock = parseClock(input.end);
	if (!endClock) return fail('end', CLOCK_ERROR);
	// 00:00 as the end is the midnight the day ends at.
	const lastDay = endClock === '00:00' ? addDays(date, 1) : date;
	const span = { start: atLocalTime(date, startClock), end: atLocalTime(lastDay, endClock) };
	if (span.end <= span.start) return fail('end', PAUSE_END_ERROR);

	const intervals = withoutRunning(input.entries, timer).filter(isIntervalEntry);
	const typed = { ...span };
	for (const { time } of intervals) {
		// Within the minute the pause begins or ends in, an interval's end or start is its edge.
		if (floorMinute(time.end) === typed.start) span.start = Math.max(span.start, time.end);
		// What would be left of an interval is at least a minute.
		const before = typed.start - time.start;
		if (before > 0 && before < MINUTE) span.start = Math.min(span.start, time.start);
		const after = time.end - typed.end;
		if (after > 0 && after < MINUTE) span.end = Math.max(span.end, time.end);
	}
	const taken = pauseSpans(input.entries, input.pauses, date);
	for (const pause of taken) {
		if (floorMinute(pause.end) === typed.start) span.start = Math.max(span.start, pause.end);
	}
	// What begins within the minute the pause ends in, or the one before, begins where it ends: the
	// day shows its start without the seconds.
	const starts = [...intervals.map((e) => e.time.start), ...taken.map((p) => p.start)];
	if (timer) starts.push(timer.start);
	for (const start of starts) {
		if (floorMinute(start) === typed.end || ceilMinute(start) === typed.end) span.end = start;
	}
	// Nothing is left between two edges within the same minute.
	if (span.end - span.start < MINUTE / 2) return fail('end', PAUSE_END_ERROR);
	const touches = (other: Span) => other.start < span.end && span.start < other.end;

	const other = taken.find(touches);
	if (other) return fail('end', `Pausen överlappar ${spanLabel(other)}`);

	const changes: PausePlan['changes'] = [];
	for (const entry of intervals.filter((e) => touches(e.time))) {
		const label = spanLabel(entry.time);
		if (entry.subject.kind !== 'code') return fail('end', `Pausen överlappar ${label}`);
		const from = Math.max(span.start, entry.time.start);
		const until = Math.min(span.end, entry.time.end);
		if (from === entry.time.start && until === entry.time.end) {
			return fail('end', `Pausen täcker hela ${label}. Radera intervallet i stället.`);
		}
		changes.push(...splitForPause(entry, { from, until }, input.newId()));
	}

	// The timer's day alone: a pause planned for a later day is not the timer's.
	if (!timer || span.end <= timer.start || date > dateOf(now)) {
		// A pause ahead of the work would lie in the time of a timer started before it.
		if (span.start > now && changes.length === 0) return fail('start', FUTURE_ERROR);
		return { span, changes, onTimer: false };
	}
	if (isPaused(timer, now)) return fail('end', 'Timern är i en paus. Ändra den på Idag.');
	if (isTimerForgotten(timer, now)) {
		return fail('end', 'Timern har gått i över tio timmar. Ange först på Idag när du slutade.');
	}
	const earliest = timer.start + MINUTE;
	if (span.start < earliest) {
		return fail('start', `Pausen kan börja tidigast ${clockOf(ceilMinute(earliest))}`);
	}
	if (span.start > now) return fail('start', FUTURE_ERROR);
	const under = changes[0]?.[0];
	if (under)
		return fail('end', `Timern överlappar ${spanLabel(under.time as Span)}. Rätta det först.`);
	return { span, changes, onTimer: true };
};

/**
 * The times a new pause opens with (issue 210): in the day's longest interval with a code, the
 * running timer's included, as `intervalPauseStart`; on a day without one, from 11:30, or up to
 * now when it is earlier. Another
 * pause in the way moves it on.
 */
export const newPauseSpan = (
	kind: PauseKind,
	minutes: number,
	{ date, entries, pauses, timer, now }: Omit<PausePlanInput, 'start' | 'end' | 'newId'>
): Span => {
	const spans = withoutRunning(entries, timer)
		.filter((e) => isIntervalEntry(e) && e.subject.kind === 'code')
		.flatMap((e) => clipToDay(e.time as Span, date) ?? []);
	if (timer && !isPaused(timer, now)) {
		const running = clipToDay({ start: timer.start + MINUTE, end: now }, date);
		if (running) spans.push(running);
	}
	const longest = spans.sort((a, b) => b.end - b.start - (a.end - a.start))[0];
	let start = longest ? intervalPauseStart(kind, longest, minutes) : atLocalTime(date, LUNCH_START);
	if (!longest) {
		const latest = floorMinute(now) - minutes * MINUTE;
		start = Math.max(atLocalTime(date, 0), Math.min(start, latest));
		for (const p of pauseSpans(entries, pauses, date)) {
			if (p.start < start + minutes * MINUTE && start < p.end) start = ceilMinute(p.end);
		}
	}
	return { start, end: start + minutes * MINUTE };
};

/** What the pause does, as the sheet says it before it is saved (issue 210). */
export const pauseEffect = ({ span, changes, onTimer }: PausePlan): string => {
	if (onTimer) return `Dras av från timern, som går vidare från ${clockOf(span.end)}.`;
	const label = (entry: Entry) => spanLabel(entry.time as Span);
	const cut = changes.flatMap(([before]) => (before ? [label(before)] : []));
	if (cut.length === 0) {
		return 'Ligger utanför arbetstiden. Inget dras av, pausen syns bara på dagen.';
	}
	if (cut.length > 1) return `Dras av från ${listed(cut)}.`;
	const parts = changes.map(([, after]) => label(after));
	return `Dras av från ${cut[0]}, som ${parts.length > 1 ? 'delas i' : 'blir'} ${listed(parts)}.`;
};
