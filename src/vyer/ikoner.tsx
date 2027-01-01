// The app's icons as inline SVG (Material Symbols' shapes, as in the mockup), coloured by the
// text around them.

/** `className` lets the header give it `kh-header__icon`. */
export const ClockIcon = ({ className }: { className?: string }) => (
	<svg className={className} viewBox="0 0 24 24" aria-hidden="true">
		<path d="M11.99 2C6.47 2 2 6.48 2 12s4.47 10 9.99 10C17.52 22 22 17.52 22 12S17.52 2 11.99 2zM12 20c-4.42 0-8-3.58-8-8s3.58-8 8-8 8 3.58 8 8-3.58 8-8 8zm.5-13H11v6l5.25 3.15.75-1.23-4.5-2.67z" />
	</svg>
);

export const DropdownIcon = () => (
	<svg className="kh-icon" viewBox="0 0 24 24" aria-hidden="true">
		<path d="M16.59 8.59 12 13.17 7.41 8.59 6 10l6 6 6-6z" />
	</svg>
);

export const OfflineIcon = () => (
	<svg viewBox="0 0 24 24" aria-hidden="true">
		<path d="M19.35 10.04A7.49 7.49 0 0 0 12 4c-1.48 0-2.85.43-4.01 1.17l1.46 1.46A5.497 5.497 0 0 1 17.5 10.5v.5H19c1.66 0 3 1.34 3 3 0 1.13-.64 2.11-1.56 2.62l1.45 1.45C23.16 18.16 24 16.68 24 15c0-2.64-2.05-4.78-4.65-4.96zM3 5.27l2.75 2.74C2.56 8.15 0 10.77 0 14c0 3.31 2.69 6 6 6h11.73l2 2L21 20.73 4.27 4 3 5.27zM7.73 10l8 8H6c-2.21 0-4-1.79-4-4s1.79-4 4-4h1.73z" />
	</svg>
);

export const WarningIcon = () => (
	<svg viewBox="0 0 24 24" aria-hidden="true">
		<path d="M1 21h22L12 2 1 21zm12-3h-2v-2h2v2zm0-4h-2v-4h2v4z" />
	</svg>
);

export const InfoIcon = () => (
	<svg viewBox="0 0 24 24" aria-hidden="true">
		<path d="M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zm1 15h-2v-6h2v6zm0-8h-2V7h2v2z" />
	</svg>
);

/** The arrow after the code chip's text, which says the chip opens a choice. */
export const ExpandIcon = () => (
	<svg viewBox="0 0 24 24" aria-hidden="true">
		<path d="M16.59 8.59 12 13.17 7.41 8.59 6 10l6 6 6-6z" />
	</svg>
);

export const PlayIcon = () => (
	<svg viewBox="0 0 24 24" aria-hidden="true">
		<path d="M8 5v14l11-7z" />
	</svg>
);

export const StopIcon = () => (
	<svg viewBox="0 0 24 24" aria-hidden="true">
		<path d="M6 6h12v12H6z" />
	</svg>
);

export const WorkIcon = () => (
	<svg viewBox="0 0 24 24" aria-hidden="true">
		<path d="M20 6h-4V4c0-1.11-.89-2-2-2h-4c-1.11 0-2 .89-2 2v2H4c-1.11 0-1.99.89-1.99 2L2 19c0 1.11.89 2 2 2h16c1.11 0 2-.89 2-2V8c0-1.11-.89-2-2-2zm-6 0h-4V4h4v2z" />
	</svg>
);

/** The week tab and the week picker's label. */
export const CalendarIcon = () => (
	<svg viewBox="0 0 24 24" aria-hidden="true">
		<path d="M19 4h-1V2h-2v2H8V2H6v2H5c-1.11 0-1.99.9-1.99 2L3 20a2 2 0 0 0 2 2h14c1.1 0 2-.9 2-2V6c0-1.1-.9-2-2-2zm0 16H5V9h14v11zM7 11h5v5H7z" />
	</svg>
);

/** A sent report, locked. */
export const LockIcon = () => (
	<svg viewBox="0 0 24 24" aria-hidden="true">
		<path d="M18 8h-1V6c0-2.76-2.24-5-5-5S7 3.24 7 6v2H6c-1.1 0-2 .9-2 2v10c0 1.1.9 2 2 2h12c1.1 0 2-.9 2-2V10c0-1.1-.9-2-2-2zM9 6c0-1.66 1.34-3 3-3s3 1.34 3 3v2H9V6zm9 14H6V10h12v10zm-6-3c1.1 0 2-.9 2-2s-.9-2-2-2-2 .9-2 2 .9 2 2 2z" />
	</svg>
);

/** All is as it should be. */
export const CheckIcon = () => (
	<svg viewBox="0 0 24 24" aria-hidden="true">
		<path d="M9 16.17 4.83 12l-1.42 1.41L9 19 21 7l-1.41-1.41z" />
	</svg>
);

/** Lunch on the running timer (issue 95). */
export const LunchIcon = () => (
	<svg viewBox="0 0 24 24" aria-hidden="true">
		<path d="M11 9H9V2H7v7H5V2H3v7c0 2.12 1.66 3.84 3.75 3.97V22h2.5v-9.03C11.34 12.84 13 11.12 13 9V2h-2v7zm5-3v8h2.5v8H21V2c-2.76 0-5 2.24-5 4z" />
	</svg>
);

/** An errand on the running timer (issue 95). */
export const ErrandIcon = () => (
	<svg viewBox="0 0 24 24" aria-hidden="true">
		<path d="M18 6h-2c0-2.21-1.79-4-4-4S8 3.79 8 6H6c-1.1 0-2 .9-2 2v12c0 1.1.9 2 2 2h12c1.1 0 2-.9 2-2V8c0-1.1-.9-2-2-2zm-6-2c1.1 0 2 .9 2 2h-4c0-1.1.9-2 2-2zm6 16H6V8h2v2c0 .55.45 1 1 1s1-.45 1-1V8h4v2c0 .55.45 1 1 1s1-.45 1-1V8h2v12z" />
	</svg>
);

/** The timer in a pause (issue 95); `kh-icon` sizes it in a row (issue 104). */
export const PauseIcon = ({ className }: { className?: string }) => (
	<svg className={className} viewBox="0 0 24 24" aria-hidden="true">
		<path d="M6 19h4V5H6v14zm8-14v14h4V5h-4z" />
	</svg>
);

/** Copies a row of the week's summary (issue 141). */
export const CopyIcon = () => (
	<svg viewBox="0 0 24 24" aria-hidden="true">
		<path d="M16 1H4c-1.1 0-2 .9-2 2v14h2V3h12V1zm3 4H8c-1.1 0-2 .9-2 2v14c0 1.1.9 2 2 2h11c1.1 0 2-.9 2-2V7c0-1.1-.9-2-2-2zm0 16H8V7h11v14z" />
	</svg>
);
