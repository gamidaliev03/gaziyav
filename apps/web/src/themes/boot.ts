// The theme before the first paint: a few lines inlined into <head> (app/layout.tsx) that read the look from localStorage
// «gz-theme» (a ThemeRecord: the state and the CSS the engine made of it), put it on <html> and keep it right when the
// light/dark class changes (next-themes sets it a moment later; View → Appearance changes it any time).
// A record made by another version of the engine is never shown: it may hold a look that is gone (the themed skins and
// the other plain looks removed on 27.11), or the Liquid glass 1.0.74 forced on everyone — every such profile moves to
// Minimal once (./engine.ts `stateOfRecord`). So the default Minimal is painted in its place from the first frame, in the
// variant the profile is in, and the page writes the record again with the stored accent, tint and sliders
// (./store.ts `refresh`). A record of this version with one of the two looks («minimal», «glass») is painted as it is.
// The page calls `window.__gzTheme.apply(record)` to change it at once (./store.ts).
import { DEFAULT_STATE, makeRecord, type ThemeRecord } from "./engine";
import { FAMILIES } from "./families";

export const STORAGE_KEY = "gz-theme";

declare global {
	interface Window {
		__gzTheme?: { record: ThemeRecord; apply: (record: ThemeRecord) => void };
	}
}

/**
 * Runs in the page as it is written here (stringified): no imports, no outer names. `d` is <html>, `D` the default
 * record, `K` the storage key, `F` the ids of the looks there are.
 */
function boot(d: HTMLElement, D: ThemeRecord, K: string, F: string[]) {
	let r: ThemeRecord = D;
	try {
		const s = JSON.parse(localStorage.getItem(K) || "null");
		if (s && typeof s === "object" && s.ev === D.ev && typeof s.css === "string" && s.css && s.state && F.indexOf(s.state.family) >= 0 && (s.material === "minimal" || s.material === "glass")) r = s;
	} catch {}
	const apply = (next: ThemeRecord) => {
		r = next;
		if (window.__gzTheme) window.__gzTheme.record = next;
		let s = document.getElementById("gz-theme");
		if (!s) {
			s = document.createElement("style");
			s.id = "gz-theme";
			document.head.appendChild(s);
		}
		if (s.textContent !== next.css) s.textContent = next.css;
		if (d.getAttribute("data-gz-theme") !== next.state.family) d.setAttribute("data-gz-theme", next.state.family);
		if (d.getAttribute("data-gz-material") !== next.material) d.setAttribute("data-gz-material", next.material);
		const motion = next.state.motion === "reduced" ? "reduced" : "system";
		if (d.getAttribute("data-gz-motion") !== motion) d.setAttribute("data-gz-motion", motion);
	};
	window.__gzTheme = { record: r, apply };
	apply(r);
}

/** The inline script for <head>: the default look is baked in, so a first start is already Minimal. */
export function themeBootScript(): string {
	const D = makeRecord(DEFAULT_STATE);
	return `try{(${boot.toString()})(document.documentElement,${JSON.stringify(D)},${JSON.stringify(STORAGE_KEY)},${JSON.stringify(FAMILIES.map((f) => f.id))})}catch(e){}`;
}
