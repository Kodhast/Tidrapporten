// The flex against the employment (ADR 0021, skill tidsregler): the flex of the employer's
// assignments, less the part of the employment's norm the assignments do not cover.
import type { DayTime } from './flex.ts';
import type { FreeDays } from './helgdagar.ts';
import { normMinutes } from './norm.ts';
import { periodsNorm } from './perioder.ts';
import { periodDates } from './rapportperiod.ts';
import { dateOf, daysOfWeek, weeksBetween } from './tid.ts';
import type {
	Assignment,
	Employer,
	IsoDate,
	IsoWeek,
	Minutes,
	Report,
	UtcMillis
} from './types.ts';

/** One of the employer's assignments with its counted time and weekly flex (flex.ts). */
export interface CountedAssignment {
	assignment: Assignment;
	days: ReadonlyMap<IsoDate, DayTime>;
	byWeek: ReadonlyMap<IsoWeek, Minutes>;
}

export interface EmploymentFlexInput {
	employer: Employer;
	/** The employer's assignments, archived ones too: their weeks still count. */
	assignments: readonly CountedAssignment[];
	/** The closed reports to the employer's receiver (`flexReports`, ADR 0024). */
	periodReports?: readonly Report[];
	freeDays: FreeDays;
	now: UtcMillis;
}

export interface EmploymentFlex {
	balance: Minutes;
	byWeek: Map<IsoWeek, Minutes>;
}

/**
 * A day's norm as far as it has gone: a past day its whole norm, today its norm up to the actual
 * time (as an open week counts it, flex.ts), a day ahead nothing.
 */
const normSoFar = (norm: Minutes, actual: Minutes, date: IsoDate, today: IsoDate): Minutes =>
	date < today ? norm : date === today ? Math.min(norm, actual) : 0;

/** A day of the employment: its norm so far that no assignment covers, and the part they cover. */
interface EmploymentDay {
	week: IsoWeek;
	uncovered: Minutes;
	covered: Minutes;
}

/**
 * Takes the time that a closed period reports beyond the assignments' norm off the uncovered norm
 * of its days, first day first, down to zero. That time is already off the assignments' flex as
 * reported, so the norm it fills would count twice. It is taken over the period as a whole, since
 * ten hours one day and six the next fill two days. Uncovered norm below zero is left as it is,
 * and days that have not come yet, or lie outside the employment, count in neither.
 */
const coverReported = (days: Map<IsoDate, EmploymentDay>, report: Report): void => {
	const dates = periodDates(report.from, report.to);
	let beyond = dates.reduce((sum, date, i) => {
		const day = days.get(date);
		if (!day) return sum;
		const reported = report.lines.reduce((s, line) => s + (line.minutesPerDay[i] ?? 0), 0);
		return sum + reported - day.covered;
	}, 0);
	for (const date of dates) {
		const day = days.get(date);
		if (!day || beyond <= 0) continue;
		const filled = Math.min(Math.max(0, day.uncovered), beyond);
		day.uncovered -= filled;
		beyond -= filled;
	}
};

/**
 * The employment's balance: its opening balance plus, for each week from its first period, the
 * assignments' week flex less the norm they leave uncovered. Uncovered norm on a day is the
 * employment's norm so far less the assignments' norm so far; it is negative when the assignments
 * ask for more than the employment, which then shows as plus. In a period sent to the employer the
 * uncovered norm is less what was reported beyond the assignments' norm (`coverReported`). The
 * assignments' flex counts for whole weeks, also the first and the last, so the opening balance is
 * the one at the start of the first week. Null for an employer without periods, whose assignments
 * count on their own as before.
 */
export const employmentFlex = (input: EmploymentFlexInput): EmploymentFlex | null => {
	const { employer, assignments, freeDays, now } = input;
	const first = [...employer.terms].sort((a, b) => a.from.localeCompare(b.from))[0];
	if (!first) return null;
	const periods = { terms: employer.terms, endDate: employer.endDate };
	const today = dateOf(now);
	const last = employer.endDate !== null && employer.endDate < today ? employer.endDate : today;
	const byWeek = new Map<IsoWeek, Minutes>();
	const days = new Map<IsoDate, EmploymentDay>();
	let balance = employer.openingFlex;
	if (first.from > last) return { balance, byWeek };
	for (const week of weeksBetween(first.from, last)) {
		for (const date of daysOfWeek(week)) {
			if (date < first.from || date > last) continue;
			let actual = 0;
			let covered = 0;
			for (const a of assignments) {
				const dayActual = a.days.get(date)?.actual ?? 0;
				actual += dayActual;
				covered += normSoFar(normMinutes(a.assignment, date, freeDays), dayActual, date, today);
			}
			const norm = normSoFar(periodsNorm(periods, date, freeDays), actual, date, today);
			days.set(date, { week, uncovered: norm - covered, covered });
		}
		byWeek.set(
			week,
			assignments.reduce((sum, a) => sum + (a.byWeek.get(week) ?? 0), 0)
		);
	}
	for (const report of input.periodReports ?? []) coverReported(days, report);
	for (const { week, uncovered } of days.values()) {
		byWeek.set(week, byWeek.get(week)! - uncovered);
	}
	for (const flex of byWeek.values()) balance += flex;
	return { balance, byWeek };
};
