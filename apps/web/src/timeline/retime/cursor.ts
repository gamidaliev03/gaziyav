// What the Rate stretch tool looks like under the hand: over the edge of a clip it can stretch — a striped piece with an
// arrow on each side (the retime bar's stripes, amber as the trim cursors' ripple), and that clip's edge bars in the same
// amber while the pointer is on it. The same pointer on the whole page while an edge or the bar's end is dragged.
const AMBER = "#ffc53d";

export const RATE_STRETCH_CURSOR = `url("data:image/svg+xml,${encodeURIComponent(
	`<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24"><g stroke="#111" stroke-width="1" stroke-linejoin="round"><rect fill="${AMBER}" x="8" y="6.5" width="8" height="11" rx="1"/><path fill="none" d="M9 14.5l4.5-7M10.5 17l5-7.5"/><path fill="#fff" d="M6 8.5 1.5 12 6 15.5z"/><path fill="#fff" d="M18 8.5 22.5 12 18 15.5z"/></g></svg>`,
)}") 12 12, ew-resize`;

/** `html[data-rate-stretch]`: the tool is on. `html[data-rate-drag]`: a stretch is in the hand. `[data-retimable]`: a clip with a speed. */
export const RATE_STRETCH_CSS = [
	`html[data-rate-stretch] [data-retimable] .tl-trim{cursor:${RATE_STRETCH_CURSOR} !important}`,
	`html[data-rate-stretch] [data-retimable]:hover .tl-trim-bar{opacity:1;background:${AMBER}}`,
	`html[data-rate-drag],html[data-rate-drag] *{cursor:${RATE_STRETCH_CURSOR} !important}`,
].join("\n");
