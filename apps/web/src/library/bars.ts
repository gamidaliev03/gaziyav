// A sound's small wave as the Audio lists draw it: 48 loudness bars (RMS), 0–255, base64 — 64 characters. One piece of
// maths for every place that makes them: the catalogs at build time (scripts/media-catalog.ts, scripts/extra-audio-peaks.ts),
// the server for a file that came down later (library/server/peaks.ts) and the page for a sound found on the web.
export const BARS = 48;

/** 48 bars of mono samples (any rate). Silence gives 48 zeros, never NaN. */
export function barsOf(pcm: Float32Array): string {
	const bars = new Array<number>(BARS).fill(0);
	const step = Math.max(1, Math.floor(pcm.length / BARS));
	for (let b = 0; b < BARS; b++) {
		let sum = 0;
		const end = Math.min(pcm.length, (b + 1) * step);
		for (let i = b * step; i < end; i++) sum += pcm[i] * pcm[i];
		bars[b] = Math.sqrt(sum / step);
	}
	const max = Math.max(1e-6, ...bars);
	let bytes = "";
	for (const v of bars) bytes += String.fromCharCode(Math.max(0, Math.min(255, Math.round((v / max) * 255))));
	return btoa(bytes);
}

/** The bars as heights 0…1 (an unreadable string gives none). */
export function barHeights(peaks: string): number[] {
	try {
		return Array.from(atob(peaks), (c) => c.charCodeAt(0) / 255);
	} catch {
		return [];
	}
}

/** A string that is 48 bars and nothing else (what the kept file and a page's own bars must be). */
export function isBars(value: unknown): value is string {
	return typeof value === "string" && value.length === 64 && /^[A-Za-z0-9+/]{64}$/.test(value);
}
