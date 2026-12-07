// The secondaries of a grade node (effects/definitions/studio/grade.ts): its hue curves, its qualifier and its
// windows — their params, their defaults, when they are on, and the numbers the matte pass is handed. Plain data and
// maths only (no DOM): the unit tests, the shader's builder and the window's controls share them.
//
// The key of a node = qualifier (an HSV hue / saturation / Rec.709 luma range test with soft edges; the hue wraps) ×
// windows (circle, rectangle, gradient, pen; their union, each with its own feather and invert). The node's grade is
// mixed over its own input by that key. The qualifier keys on the node's INPUT, as colourists expect: what it picks
// does not change while the node's own correction moves the colour.
import type { ParamDefinition, ParamValues } from "@/params";
import { KB, KG, KR } from "@/colour/scopes/math";
import { COLOR_MASK_TRACK_KEY } from "./tracked-mask";

// ---- hue curves (OKLCh) ----

/** Strip rows 4–8 (textures.ts): Hue vs Hue, Hue vs Sat, Hue vs Lum, Lum vs Sat, Sat vs Sat. */
export const HUE_CURVE_KEYS = ["hueHue", "hueSat", "hueLum", "lumSat", "satSat"] as const;
export type HueCurveKey = (typeof HUE_CURVE_KEYS)[number];
/** The curves whose x is a hue: they wrap around (0 and 1 are the same hue). */
export const PERIODIC_CURVES: ReadonlySet<HueCurveKey> = new Set(["hueHue", "hueSat", "hueLum"]);
/** A hue curve's points are deltas: y = 0.5 changes nothing. An empty text is a flat curve. */
export const FLAT_CURVE = "";

// ---- qualifier ----

/** The qualifier's numbers: key → [default, min, max, step]. Hue in degrees, the rest 0…1, the blur in ‰ of the height. */
export const QUALIFIER_NUMBERS: Record<string, [number, number, number, number]> = {
	qHue: [0, 0, 360, 1],
	qHueW: [360, 0, 360, 1],
	qHueSoft: [12, 0, 90, 1],
	qSatLo: [0, 0, 1, 0.001],
	qSatHi: [1, 0, 1, 0.001],
	qSatSoft: [0.05, 0, 0.5, 0.001],
	qLumLo: [0, 0, 1, 0.001],
	qLumHi: [1, 0, 1, 0.001],
	qLumSoft: [0.05, 0, 0.5, 0.001],
	qBlur: [0, 0, 100, 1],
	qBlackClip: [0, 0, 1, 0.001],
	qWhiteClip: [1, 0, 1, 0.001],
};
export const QUALIFIER_FLAGS = ["qOn", "qInvert"] as const;

export const WINDOWS_KEY = "windows";
export const MAX_WINDOWS = 4;

/** Preview-only views of the key (never a saved param: injected by the player, view.ts). */
export const VIEW_KEY = "view";
export const VIEW_OFF = 0;
export const VIEW_MATTE = 1;
export const VIEW_HIGHLIGHT = 2;

/** Bits of the main pass's flags (P5.z) beside the base's 1 (curves), 2 (LUT), 4 (hue). */
export const FLAG_HUE_CURVES = 8;
export const FLAG_KEYED = 16;

const num = (key: string, label: string, [def, min, max, step]: [number, number, number, number]): ParamDefinition => ({
	key,
	label,
	type: "number",
	default: def,
	min,
	max,
	step,
});

const QUALIFIER_LABELS: Record<string, string> = {
	qHue: "Hue",
	qHueW: "Hue width",
	qHueSoft: "Hue softness",
	qSatLo: "Saturation low",
	qSatHi: "Saturation high",
	qSatSoft: "Saturation softness",
	qLumLo: "Luminance low",
	qLumHi: "Luminance high",
	qLumSoft: "Luminance softness",
	qBlur: "Matte blur",
	qBlackClip: "Black clip",
	qWhiteClip: "White clip",
};

/** The node's params for the secondaries (added to the node's own list in grade.ts). */
export const SECONDARY_PARAMS: ParamDefinition[] = [
	...HUE_CURVE_KEYS.map((key): ParamDefinition => ({ key, label: key, type: "text", default: FLAT_CURVE })),
	{ key: "qOn", label: "Color Mask", type: "boolean", default: false },
	{ key: "qInvert", label: "Invert", type: "boolean", default: false },
	...Object.entries(QUALIFIER_NUMBERS).map(([key, spec]) => num(key, QUALIFIER_LABELS[key] ?? key, spec)),
	{ key: COLOR_MASK_TRACK_KEY, label: "Track Color Mask", type: "text", default: "" },
	{ key: WINDOWS_KEY, label: "Windows", type: "text", default: "" },
];

export const SECONDARY_GROUP_KEYS = {
	hueCurves: [...HUE_CURVE_KEYS],
	qualifier: [...QUALIFIER_FLAGS, ...Object.keys(QUALIFIER_NUMBERS), COLOR_MASK_TRACK_KEY],
	windows: [WINDOWS_KEY],
} as const;

export function qNumber(p: ParamValues, key: string): number {
	const spec = QUALIFIER_NUMBERS[key];
	const raw = p[key];
	const v = typeof raw === "number" ? raw : Number.parseFloat(String(raw ?? ""));
	return Number.isFinite(v) ? Math.min(spec[2], Math.max(spec[1], v)) : spec[0];
}

const isOn = (v: unknown) => v === true || v === "true" || v === 1;

export const qualifierOn = (p: ParamValues): boolean => isOn(p.qOn);

/** The preview view injected into these params (0 when none). */
export function viewOf(p: ParamValues): number {
	const v = Number(p[VIEW_KEY] ?? 0);
	return v === VIEW_MATTE || v === VIEW_HIGHLIGHT ? v : VIEW_OFF;
}

// ---- the JS mirror of the matte pass (GRADE_MATTE_WGSL in grade.ts) ----

export type RGB = [number, number, number];

/** HSV hue in degrees (0…360) and saturation (0…1) of an encoded colour; Rec.709 luma. */
export function hsvl([r, g, b]: RGB): { hue: number; sat: number; lum: number } {
	const max = Math.max(r, g, b);
	const min = Math.min(r, g, b);
	const d = max - min;
	let hue = 0;
	if (d > 1e-6) {
		if (max === r) hue = ((g - b) / d) % 6;
		else if (max === g) hue = (b - r) / d + 2;
		else hue = (r - g) / d + 4;
		hue *= 60;
		if (hue < 0) hue += 360;
	}
	return { hue, sat: max > 1e-6 ? d / max : 0, lum: KR * r + KG * g + KB * b };
}

/** WGSL's smoothstep (the edges are never equal here: softness has a floor). */
export function smoothstep(e0: number, e1: number, x: number): number {
	const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)));
	return t * t * (3 - 2 * t);
}

const SOFT_FLOOR = 1e-4;

/** 1 inside lo…hi, 0 beyond the softness; an end at the edge of the scale is open. */
export function band(v: number, lo: number, hi: number, soft: number): number {
	const s = Math.max(SOFT_FLOOR, soft);
	const low = lo <= 0 ? 1 : smoothstep(lo - s, lo, v);
	const high = hi >= 1 ? 1 : 1 - smoothstep(hi, hi + s, v);
	return low * high;
}

/** 1 within half the width of the centre hue, 0 beyond the softness; wraps across 0°. A width of 360° keys every hue. */
export function hueBand(hue: number, centre: number, width: number, soft: number): number {
	if (width >= 360) return 1;
	const d = Math.abs(((((hue - centre) % 360) + 540) % 360) - 180);
	return 1 - smoothstep(width / 2, width / 2 + Math.max(SOFT_FLOOR, soft), d);
}

/** The qualifier's key of one colour (the node's input), before the windows: 1 selected, 0 not. */
export function qualifierKey(rgb: RGB, p: ParamValues): number {
	if (!qualifierOn(p)) return 1;
	const { hue, sat, lum } = hsvl(rgb);
	let k = hueBand(hue, qNumber(p, "qHue"), qNumber(p, "qHueW"), qNumber(p, "qHueSoft"));
	k *= band(sat, qNumber(p, "qSatLo"), qNumber(p, "qSatHi"), qNumber(p, "qSatSoft"));
	k *= band(lum, qNumber(p, "qLumLo"), qNumber(p, "qLumHi"), qNumber(p, "qLumSoft"));
	const black = qNumber(p, "qBlackClip");
	const white = qNumber(p, "qWhiteClip");
	k = Math.min(1, Math.max(0, (k - black) / Math.max(SOFT_FLOOR, white - black)));
	return isOn(p.qInvert) ? 1 - k : k;
}

/** The 32 numbers of the matte pass: P0 (on, hue, width, soft), P1 (sat lo, hi, soft, invert), P2 (lum lo, hi, soft, window), P3 (black, white). */
export function matteUniforms(p: ParamValues, hasWindow: boolean): number[] {
	const q = (k: string) => qNumber(p, k);
	return [
		qualifierOn(p) ? 1 : 0, q("qHue"), q("qHueW"), Math.max(SOFT_FLOOR, q("qHueSoft")),
		q("qSatLo"), q("qSatHi"), Math.max(SOFT_FLOOR, q("qSatSoft")), isOn(p.qInvert) ? 1 : 0,
		q("qLumLo"), q("qLumHi"), Math.max(SOFT_FLOOR, q("qLumSoft")), hasWindow ? 1 : 0,
		q("qBlackClip"), q("qWhiteClip"), 0, 0,
		0, 0, 0, 0,
		0, 0, 0, 0,
		0, 0, 0, 0,
		0, 0, 0, 0,
	];
}

/** The qualifier that holds these samples (a pick on the player): ranges around them with a little room. */
export function qualifierFromSamples(samples: RGB[], p: ParamValues, mode: "set" | "add" | "remove"): ParamValues {
	if (samples.length === 0) return {};
	const s = samples.map(hsvl);
	if (mode === "remove") return removeFromRanges(s, p);
	const lumLo = Math.min(...s.map((x) => x.lum));
	const lumHi = Math.max(...s.map((x) => x.lum));
	const satLo = Math.min(...s.map((x) => x.sat));
	const satHi = Math.max(...s.map((x) => x.sat));
	const hues = hueSpan(s.filter((x) => x.sat > 0.04).map((x) => x.hue));
	const pad = 0.04;
	let next: ParamValues = {
		qOn: true,
		qLumLo: clamp01(lumLo - pad),
		qLumHi: clamp01(lumHi + pad),
		qSatLo: clamp01(satLo - pad),
		qSatHi: clamp01(satHi + pad),
		...(hues ? { qHue: hues.centre, qHueW: Math.min(360, hues.width + 16) } : { qHue: 0, qHueW: 360 }),
	};
	if (mode === "add" && qualifierOn(p)) {
		const curW = qNumber(p, "qHueW");
		const merged =
			curW >= 360 || !hues
				? { qHue: qNumber(p, "qHue"), qHueW: curW >= 360 ? 360 : curW }
				: (() => {
						const c = qNumber(p, "qHue");
						const span = hueSpan([c - curW / 2, c + curW / 2, hues.centre - hues.width / 2, hues.centre + hues.width / 2].map((h) => ((h % 360) + 360) % 360));
						return span ? { qHue: span.centre, qHueW: Math.min(360, span.width + 16) } : { qHue: c, qHueW: curW };
					})();
		next = {
			qOn: true,
			qLumLo: Math.min(qNumber(p, "qLumLo"), next.qLumLo as number),
			qLumHi: Math.max(qNumber(p, "qLumHi"), next.qLumHi as number),
			qSatLo: Math.min(qNumber(p, "qSatLo"), next.qSatLo as number),
			qSatHi: Math.max(qNumber(p, "qSatHi"), next.qSatHi as number),
			...merged,
		};
	}
	return next;
}

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);

/** The narrowest arc that holds these hues: its centre and width (degrees), or null for none. */
export function hueSpan(hues: number[]): { centre: number; width: number } | null {
	if (hues.length === 0) return null;
	const sorted = [...hues].map((h) => ((h % 360) + 360) % 360).sort((a, b) => a - b);
	// the largest gap between neighbours is what the arc leaves out
	let gapAt = sorted.length - 1;
	let gap = sorted[0] + 360 - sorted[sorted.length - 1];
	for (let i = 0; i < sorted.length - 1; i++) {
		const g = sorted[i + 1] - sorted[i];
		if (g > gap) {
			gap = g;
			gapAt = i;
		}
	}
	const start = sorted[(gapAt + 1) % sorted.length];
	const width = 360 - gap;
	return { centre: (start + width / 2) % 360, width };
}

/** Moves the nearer edge of each range past the samples (Alt on the player: «not this»). */
function removeFromRanges(s: Array<{ hue: number; sat: number; lum: number }>, p: ParamValues): ParamValues {
	const out: ParamValues = { qOn: true };
	const edge = (lo: string, hi: string, values: number[]) => {
		let l = qNumber(p, lo);
		let h = qNumber(p, hi);
		for (const v of values) {
			if (v < l || v > h) continue;
			if (v - l < h - v) l = Math.min(h, v + 0.02);
			else h = Math.max(l, v - 0.02);
		}
		out[lo] = l;
		out[hi] = h;
	};
	// the luma range is what an «Alt» click narrows (the most predictable of the three)
	edge("qLumLo", "qLumHi", s.map((x) => x.lum));
	return out;
}
