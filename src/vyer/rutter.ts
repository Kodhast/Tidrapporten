// The app's views live in the address after `#`, so Pages serves index.html for every view
// without a rewrite and the service worker needs no navigation rules.
import { changeView } from '@kodhast/web-ui-react';
import { useEffect, useRef, useState } from 'react';
import { isoWeekOf, mondayOf } from '../domain/tid.ts';
import type { Id, IsoDate, IsoWeek } from '../domain/types.ts';

export type Route =
	| { view: 'idag' }
	| { view: 'kom-igang' } // the start at first use (issue 64)
	| { view: 'om' } // Om Tidrapporten (issue 66)
	| { view: 'installningar' }
	| { view: 'uppdrag'; id: Id | null } // null: a new assignment
	| { view: 'mottagare'; assignmentId: Id; id: Id | null } // null: a new receiver
	| { view: 'franvaro' }
	| { view: 'sjukskrivningar' } // every sick leave (issue 195)
	| { view: 'paminnelser' } // the reminders and this device's notifications (issue 22)
	| { view: 'arbetsgivare'; id: Id | null } // null: a new employer
	| { view: 'kund'; id: Id | null } // null: a new customer
	| { view: 'dag'; date: IsoDate }
	| { view: 'sjuk'; id: Id | null; date?: IsoDate } // a sick leave (ADR 0025); null: a new one, from the date
	| { view: 'vecka'; week: IsoWeek | null } // null: the current week
	| { view: 'underlag'; week: IsoWeek } // the basis for a week, for printing (issue 25)
	| { view: 'rapportera'; receiverId: Id; from: IsoDate } // the guide for a period (ADR 0024)
	| { view: 'sammanfattning'; week: IsoWeek } // every receiver's transcript of a week (issue 141)
	| {
			view: 'rapport';
			week: IsoWeek;
			assignmentId: Id;
			receiverId: Id;
			/** The transcript (mockup "Avskrift") rather than the report's suggestion. */
			transcript: boolean;
	  };

const ID = '([A-Za-z0-9-]+)';

/** A real calendar day, not 2026-02-30. */
const isValidDate = (date: string): boolean => {
	const day = new Date(`${date}T12:00:00Z`);
	return !Number.isNaN(day.getTime()) && day.toISOString().slice(0, 10) === date;
};

/** A real ISO week, not week 54. */
const isValidWeek = (week: IsoWeek): boolean => isoWeekOf(mondayOf(week)) === week;

const WEEK = '(\\d{4})-W(\\d{2})';

/** The view for `location.hash`; anything unknown is the start page. */
export const parseRoute = (hash: string): Route => {
	const path = hash.replace(/^#/, '');
	if (path === '/installningar') return { view: 'installningar' };
	if (path === '/kom-igang') return { view: 'kom-igang' };
	if (path === '/om') return { view: 'om' };
	if (path === '/installningar/franvaro') return { view: 'franvaro' };
	if (path === '/installningar/sjukskrivningar') return { view: 'sjukskrivningar' };
	if (path === '/installningar/paminnelser') return { view: 'paminnelser' };
	const day = /^\/dag\/(\d{4}-\d{2}-\d{2})$/.exec(path);
	if (day && isValidDate(day[1]!)) return { view: 'dag', date: day[1]! };
	const sick = /^\/sjuk\/ny\/(\d{4}-\d{2}-\d{2})$/.exec(path);
	if (sick && isValidDate(sick[1]!)) return { view: 'sjuk', id: null, date: sick[1]! };
	if (path === '/vecka') return { view: 'vecka', week: null };
	let m = new RegExp(`^/vecka/${WEEK}/sammanfattning$`).exec(path);
	if (m && isValidWeek(`${m[1]}-W${m[2]}`)) {
		return { view: 'sammanfattning', week: `${m[1]}-W${m[2]}` };
	}
	m = new RegExp(`^/vecka/${WEEK}(?:/${ID}/${ID}(/avskrift)?)?$`).exec(path);
	if (m && isValidWeek(`${m[1]}-W${m[2]}`)) {
		const week = `${m[1]}-W${m[2]}`;
		if (!m[3]) return { view: 'vecka', week };
		return {
			view: 'rapport',
			week,
			assignmentId: m[3],
			receiverId: m[4]!,
			transcript: m[5] !== undefined
		};
	}
	m = new RegExp(`^/sjuk/${ID}$`).exec(path);
	if (m) return { view: 'sjuk', id: m[1] === 'ny' ? null : m[1]! };
	m = new RegExp(`^/rapportera/${ID}/(\\d{4}-\\d{2}-\\d{2})$`).exec(path);
	if (m && isValidDate(m[2]!)) return { view: 'rapportera', receiverId: m[1]!, from: m[2]! };
	m = new RegExp(`^/underlag/${WEEK}$`).exec(path);
	if (m && isValidWeek(`${m[1]}-W${m[2]}`)) return { view: 'underlag', week: `${m[1]}-W${m[2]}` };
	m = new RegExp(`^/installningar/(arbetsgivare|kund)/${ID}$`).exec(path);
	if (m) return { view: m[1] as 'arbetsgivare' | 'kund', id: m[2] === 'ny' ? null : m[2]! };
	m = new RegExp(`^/installningar/uppdrag/${ID}$`).exec(path);
	if (m) return { view: 'uppdrag', id: m[1] === 'ny' ? null : m[1]! };
	m = new RegExp(`^/installningar/uppdrag/${ID}/mottagare/${ID}$`).exec(path);
	if (m) return { view: 'mottagare', assignmentId: m[1]!, id: m[2] === 'ny' ? null : m[2]! };
	return { view: 'idag' };
};

/** The address of a view, for links. */
export const href = (route: Route): string => {
	switch (route.view) {
		case 'idag':
			return '#/';
		case 'installningar':
			return '#/installningar';
		case 'kom-igang':
			return '#/kom-igang';
		case 'om':
			return '#/om';
		case 'franvaro':
			return '#/installningar/franvaro';
		case 'sjukskrivningar':
			return '#/installningar/sjukskrivningar';
		case 'paminnelser':
			return '#/installningar/paminnelser';
		case 'uppdrag':
			return `#/installningar/uppdrag/${route.id ?? 'ny'}`;
		case 'arbetsgivare':
		case 'kund':
			return `#/installningar/${route.view}/${route.id ?? 'ny'}`;
		case 'dag':
			return `#/dag/${route.date}`;
		case 'sjuk':
			return `#/sjuk/${route.id ?? 'ny'}${route.id === null && route.date ? `/${route.date}` : ''}`;
		case 'vecka':
			return route.week ? `#/vecka/${route.week}` : '#/vecka';
		case 'underlag':
			return `#/underlag/${route.week}`;
		case 'rapportera':
			return `#/rapportera/${route.receiverId}/${route.from}`;
		case 'sammanfattning':
			return `#/vecka/${route.week}/sammanfattning`;
		case 'rapport':
			return `#/vecka/${route.week}/${route.assignmentId}/${route.receiverId}${route.transcript ? '/avskrift' : ''}`;
		case 'mottagare':
			return `#/installningar/uppdrag/${route.assignmentId}/mottagare/${route.id ?? 'ny'}`;
	}
};

/** Replaces the address without a new history entry, e.g. a new item's own address after save. */
export const replaceRoute = (route: Route) => location.replace(href(route));

/** Idag and Veckan are the tabs; Inställningar and Om are opened from them and slide in over them. */
const isTab = (route: Route) => route.view === 'idag' || route.view === 'vecka';
const isSettingsLevel = (route: Route) => route.view === 'installningar' || route.view === 'om';

/** The view transition type for a change from one view to another, or null for a plain change. */
export const transitionType = (from: Route, to: Route): 'kh-forward' | 'kh-back' | null => {
	if (isTab(from) && isSettingsLevel(to)) return 'kh-forward';
	if (isSettingsLevel(from) && isTab(to)) return 'kh-back';
	return null;
};

/** The route of the entry before this one when it is a page of the app, otherwise null. */
const previousRoute = (): Route | null => {
	const nav = (
		window as {
			navigation?: {
				currentEntry: NavigationHistoryEntry | null;
				entries(): NavigationHistoryEntry[];
			};
		}
	).navigation;
	if (!nav?.currentEntry) return null;
	const url = nav.entries()[nav.currentEntry.index - 1]?.url;
	if (!url) return null;
	const previous = new URL(url);
	if (previous.origin !== location.origin || previous.pathname !== location.pathname) return null;
	return parseRoute(previous.hash);
};

/**
 * The back arrow of a view under another: back in the history when the previous entry is that view,
 * otherwise to it without a new history entry. A link would push the parent again, and the parent's
 * own back arrow would then return here: a loop.
 */
export const goBackTo = (parent: Route) => {
	const previous = previousRoute();
	if (previous && href(previous) === href(parent)) history.back();
	else location.replace(href(parent));
};

/** The back arrow of Inställningar and Om: back in the history to the tab they were opened from, otherwise Idag without a new entry. */
export const goBackOrHome = () => {
	const previous = previousRoute();
	if (previous && isTab(previous)) history.back();
	else location.replace(href({ view: 'idag' }));
};

/**
 * The back arrow of a view that opens from several others (a sick leave: from Idag, a day, the
 * basis for a week or the list in Inställningar): back to the one it was opened from, otherwise Idag without a new entry.
 */
export const goBackToOpener = (openers: readonly Route['view'][]) => {
	const previous = previousRoute();
	if (previous && openers.includes(previous.view)) history.back();
	else location.replace(href({ view: 'idag' }));
};

/** The current view, following the address. */
export const useRoute = (): Route => {
	const [route, setRoute] = useState(() => parseRoute(location.hash));
	const current = useRef(route);
	useEffect(() => {
		const update = () => {
			const next = parseRoute(location.hash);
			const type = transitionType(current.current, next);
			current.current = next;
			if (type) changeView(type, () => setRoute(next));
			else setRoute(next);
		};
		window.addEventListener('hashchange', update);
		return () => window.removeEventListener('hashchange', update);
	}, []);
	return route;
};
