/** The Rate stretch tool in the timeline's tool menu: a striped piece (the retime bar) with an arrow on each side — a 14 px line icon like the rest of the bar. */
export function RateStretchIcon({ className }: { className?: string }) {
	return (
		<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
			<rect x="7.5" y="6" width="9" height="12" rx="1.2" />
			<path d="M9 14.8 13.2 8.2M11 17.2l4.2-6.6" />
			<path d="M5.2 12H1.8m2-2.2L1.6 12l2.2 2.2" />
			<path d="M18.8 12h3.4m-2-2.2 2.2 2.2-2.2 2.2" />
		</svg>
	);
}
