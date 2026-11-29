// The textures a grade node hands the compositor (aux0 of its pass): the curves strip.
//
// 256 × 16 RGBA8, one row per curve (0 master, 1 R, 2 G, 3 B; 4–8 the hue curves: Hue vs Hue / Sat / Lum, Lum vs Sat,
// Sat vs Sat, stored as deltas — 0.5 is no change — see secondaries/hue-spline.ts).
// Each sample is the curve's value in 16 bits, packed as (high byte, low byte, 0, 255): the engine's textures are
// 8-bit, and a curve stored in 8 bits would band a smooth gradient. The shader reads the samples with textureLoad and
// a linear step between two of them (the prelude's sampler is linear and would blend the packed bytes).
// Plain arrays only (no DOM): the unit tests and the JS mirror (math.ts) decode the very bytes the GPU reads.
import { hashString } from "@/effects/luts/looks";
import type { ParamValues } from "@/params";
import { onMemoryPressure } from "@/platform/memory-pressure";
import { IDENTITY_CURVE, isIdentityCurve, monotoneCurve, parsePoints } from "./spline";
// stage 3 (hue curves): rows 4–8 of the strip
import { hueRowCurve, isFlatCurve } from "./secondaries/hue-spline";
import { HUE_CURVE_KEYS } from "./secondaries/params";

export const CURVE_KEYS = ["curveM", "curveR", "curveG", "curveB"] as const;
export type CurveKey = (typeof CURVE_KEYS)[number];
export const STRIP_WIDTH = 256;
export const STRIP_ROWS = 16;
export const CURVES_TEXTURE_PREFIX = "grade:curves:";

const curveText = (p: ParamValues, key: CurveKey): string => (typeof p[key] === "string" && (p[key] as string).trim() ? (p[key] as string) : IDENTITY_CURVE);

/** True when none of the node's curves changes anything. */
export function curvesNeutral(p: ParamValues): boolean {
	return CURVE_KEYS.every((key) => isIdentityCurve(p[key]));
}

const stringsById = new Map<string, string[]>();
const stripById = new Map<string, Uint8ClampedArray>();
onMemoryPressure(() => {
	stringsById.clear();
	stripById.clear();
});

/** True when none of the node's hue curves changes anything. */
export function hueCurvesNeutral(p: ParamValues): boolean {
	return HUE_CURVE_KEYS.every((key) => isFlatCurve(p[key]));
}

/** The id of the node's curves strip; null when every curve is the identity (no texture, no curve step). */
export function curvesTextureId(p: ParamValues): string | null {
	if (curvesNeutral(p) && hueCurvesNeutral(p)) return null;
	const strings = [...CURVE_KEYS.map((key) => curveText(p, key)), ...HUE_CURVE_KEYS.map((key) => (typeof p[key] === "string" ? (p[key] as string) : ""))];
	const id = `${CURVES_TEXTURE_PREFIX}${hashString(strings.join("|"))}`;
	if (!stringsById.has(id)) stringsById.set(id, strings);
	return id;
}

/** 0…1 → the two bytes of a 16-bit sample. */
export function pack16(v: number): [number, number] {
	const q = Math.round(Math.min(1, Math.max(0, v)) * 65535);
	return [q >> 8, q & 255];
}

export function unpack16(hi: number, lo: number): number {
	return (hi * 256 + lo) / 65535;
}

/** The strip's pixels for these curve texts (row order: CURVE_KEYS; unused rows hold the identity). */
export function buildCurvesStrip(strings: readonly string[]): Uint8ClampedArray {
	const pixels = new Uint8ClampedArray(STRIP_WIDTH * STRIP_ROWS * 4);
	for (let row = 0; row < STRIP_ROWS; row++) {
		const hueRow = row - CURVE_KEYS.length;
		const curve = hueRow >= 0 && hueRow < HUE_CURVE_KEYS.length ? hueRowCurve(hueRow, strings[row]) : monotoneCurve(parsePoints(strings[row] ?? IDENTITY_CURVE));
		for (let i = 0; i < STRIP_WIDTH; i++) {
			const [hi, lo] = pack16(curve(i / (STRIP_WIDTH - 1)));
			const at = (row * STRIP_WIDTH + i) * 4;
			pixels[at] = hi;
			pixels[at + 1] = lo;
			pixels[at + 2] = 0;
			pixels[at + 3] = 255;
		}
	}
	return pixels;
}

/** The strip for a texture id made by curvesTextureId, or null for an id it does not know. */
export function curvesStrip(id: string): { width: number; height: number; pixels: Uint8ClampedArray } | null {
	if (!id.startsWith(CURVES_TEXTURE_PREFIX)) return null;
	let pixels = stripById.get(id);
	if (!pixels) {
		const strings = stringsById.get(id);
		if (!strings) return null;
		pixels = buildCurvesStrip(strings);
		stripById.set(id, pixels);
	}
	return { width: STRIP_WIDTH, height: STRIP_ROWS, pixels };
}

/** One row of a strip, decoded to 256 floats (what the shader reads). */
export function decodeStripRow(pixels: Uint8ClampedArray, row: number): Float32Array {
	const out = new Float32Array(STRIP_WIDTH);
	for (let i = 0; i < STRIP_WIDTH; i++) {
		const at = (row * STRIP_WIDTH + i) * 4;
		out[i] = unpack16(pixels[at], pixels[at + 1]);
	}
	return out;
}

/** The value of a decoded row at x, with the shader's own linear step between two samples. */
export function sampleRow(row: Float32Array, x: number): number {
	const pos = Math.min(1, Math.max(0, x)) * (STRIP_WIDTH - 1);
	const i0 = Math.floor(pos);
	const i1 = Math.min(i0 + 1, STRIP_WIDTH - 1);
	const f = pos - i0;
	return row[i0] + (row[i1] - row[i0]) * f;
}

/** The node's four curves as decoded rows (master, R, G, B), or null when they change nothing. */
export function curveTables(p: ParamValues): Float32Array[] | null {
	if (curvesNeutral(p)) return null;
	const id = curvesTextureId(p);
	if (!id) return null;
	const strip = curvesStrip(id);
	if (!strip) return null;
	return [0, 1, 2, 3].map((row) => decodeStripRow(strip.pixels, row));
}

/** The node's five hue curves as decoded rows (strip rows 4–8), or null when they change nothing. */
export function hueCurveTables(p: ParamValues): Float32Array[] | null {
	if (hueCurvesNeutral(p)) return null;
	const id = curvesTextureId(p);
	if (!id) return null;
	const strip = curvesStrip(id);
	if (!strip) return null;
	return HUE_CURVE_KEYS.map((_, i) => decodeStripRow(strip.pixels, CURVE_KEYS.length + i));
}
