// The maths of one grade node (effects/definitions/studio/grade.ts), in TypeScript: the numbers the shader is handed
// (`gradeUniforms`) and a mirror of the shader itself (`gradeColor`) for the tests, the parity check against the GPU
// and a later «Export .cube». Keep the two in step: every line of GRADE_WGSL has its line here, in the same order.
//
// Signal: what the engine carries — gamma-encoded Rec.709 / sRGB, 0…1, 8 bits between passes (the float chain and
// log input transforms are the render-engine plan's E7 / E9; a node reads and writes whatever its input is, so they
// slide under it unchanged).
//
// Sources of the formulas (only formulas, our own code):
// - Lift / gamma / gain / offset: OpenColorIO GradingPrimary, GRADING_VIDEO style (src/OpenColorIO/ops/gradingprimary/
//   GradingPrimary.cpp, GradingPrimaryOpGPU.cpp), BSD-3-Clause, Copyright Contributors to the OpenColorIO Project:
//   offset = offset + lift, slope = (pw − pb) / (pw / gain + lift − pb), gamma exponent = 1 / gamma, a gain of 0 is 1.
// - Saturation: ASC CDL (luma + sat × (rgb − luma), Rec.709 luma).
// - Hue rotation in OKLab: Björn Ottosson, https://bottosson.github.io/posts/oklab/ (public domain / MIT).
// - 3D LUT: tetrahedral interpolation (as in OpenColorIO's Lut3DOpGPU.cpp, BSD-3-Clause).
// - The wheel's puck ↔ RGB: BT.709 Y'CbCr (colour/scopes/math.ts), so a push toward R moves the vectorscope toward R.
import { CB_DIV, CR_DIV, KB, KG, KR } from "@/colour/scopes/math";
import type { ParamValues } from "@/params";
import { applyHueCurves } from "./secondaries/hue";
import { curveTables, hueCurveTables, sampleRow } from "./textures";

export type RGB = [number, number, number];

/** The four wheels of the primaries and their channel suffixes. */
export const WHEEL_IDS = ["lift", "gamma", "gain", "offset"] as const;
export type WheelId = (typeof WHEEL_IDS)[number];
export const CHANNELS = ["R", "G", "B", "M"] as const;
export const wheelParam = (wheel: WheelId, channel: (typeof CHANNELS)[number]) => `${wheel}${channel}`;

/** Neutral value and range of each wheel's numbers (per channel and master). */
export const WHEEL_SPEC: Record<WheelId, { neutral: number; min: number; max: number; step: number; amount: number }> = {
	// amount: how far a puck at the wheel's edge moves the colour (in Cb / Cr)
	lift: { neutral: 0, min: -1, max: 1, step: 0.001, amount: 0.08 },
	gamma: { neutral: 1, min: 0.1, max: 4, step: 0.001, amount: 0.12 },
	gain: { neutral: 1, min: 0, max: 4, step: 0.001, amount: 0.2 },
	offset: { neutral: 0, min: -1, max: 1, step: 0.001, amount: 0.08 },
};

/** The node's single numbers: key → [default, min, max, step]. */
export const NODE_NUMBERS: Record<string, [number, number, number, number]> = {
	contrast: [1, 0, 2, 0.01],
	pivot: [0.435, 0, 1, 0.001],
	saturation: [1, 0, 2, 0.01],
	hue: [0, -180, 180, 1],
	temperature: [0, -100, 100, 1],
	tint: [0, -100, 100, 1],
	vibrance: [0, -100, 100, 1],
	shadows: [0, -100, 100, 1],
	highlights: [0, -100, 100, 1],
	mix: [100, 0, 100, 1],
	lutMix: [100, 0, 100, 1],
};

/** Every numeric key of a node with its default (the wheels' 16 and the singles). */
export const NODE_NUMBER_DEFAULTS: Record<string, number> = {
	...Object.fromEntries(WHEEL_IDS.flatMap((w) => CHANNELS.map((c) => [wheelParam(w, c), WHEEL_SPEC[w].neutral]))),
	...Object.fromEntries(Object.entries(NODE_NUMBERS).map(([k, v]) => [k, v[0]])),
};

export function nodeNumber(p: ParamValues, key: string): number {
	const fallback = NODE_NUMBER_DEFAULTS[key] ?? 0;
	const raw = p[key];
	const v = typeof raw === "number" ? raw : Number.parseFloat(String(raw ?? ""));
	return Number.isFinite(v) ? v : fallback;
}

/** OCIO-style primaries, pre-computed per channel (pivot black 0, pivot white 1), plus the white-balance gains. */
export interface PrimaryNumbers {
	/** Gains on the encoded signal (a linear-light gain g is g^(1/2.2) after a pure 2.2 power, as studio.color does). */
	wb: RGB;
	offset: RGB;
	slope: RGB;
	/** Exponents (1 / gamma). */
	gamma: RGB;
}

const PB = 0;
const PW = 1;

export function primaryNumbers(p: ParamValues): PrimaryNumbers {
	const t = nodeNumber(p, "temperature") / 100;
	const n = nodeNumber(p, "tint") / 100;
	const wbLinear: RGB = [1 + t * 0.3, 1 - n * 0.25, 1 - t * 0.3];
	const wb = wbLinear.map((g) => Math.max(0, g) ** (1 / 2.2)) as RGB;
	const ch = (wheel: WheelId, i: number) => nodeNumber(p, wheelParam(wheel, CHANNELS[i]));
	const offset = [0, 1, 2].map((i) => ch("offset", i) + nodeNumber(p, "offsetM") + ch("lift", i) + nodeNumber(p, "liftM")) as RGB;
	const slope = [0, 1, 2].map((i) => {
		const g = ch("gain", i) * nodeNumber(p, "gainM");
		const gain = g === 0 ? 1 : g;
		const lift = ch("lift", i) + nodeNumber(p, "liftM");
		// (a lift of −1 at full gain divides by zero: the slope is held at 20 — the picture is gone long before)
		const denominator = Math.max(PW / gain + lift - PB, (PW - PB) / 20);
		return (PW - PB) / denominator;
	}) as RGB;
	const gamma = [0, 1, 2].map((i) => 1 / Math.max(0.01, ch("gamma", i) * nodeNumber(p, "gammaM"))) as RGB;
	return { wb, offset, slope, gamma };
}

/** Bits of the shader's flags (P5.z). */
export const FLAG_CURVES = 1;
export const FLAG_LUT = 2;
export const FLAG_HUE = 4;

const luma = (c: RGB) => KR * c[0] + KG * c[1] + KB * c[2];
const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);
const mixN = (a: number, b: number, t: number) => a + (b - a) * t;

// ---- OKLab (Björn Ottosson) on linear light; the signal is decoded with the pure 2.2 power the engine uses ----
const spow = (v: number, e: number) => Math.sign(v) * Math.abs(v) ** e;
export function linearToOklab([r, g, b]: RGB): RGB {
	const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
	const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
	const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
	return [
		0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
		1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
		0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
	];
}
export function oklabToLinear([L, a, b]: RGB): RGB {
	const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
	const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
	const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
	return [
		4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
		-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
		-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
	];
}
/** Hue turned by `radians` at the same OKLab lightness and chroma. */
export function rotateHue(c: RGB, radians: number): RGB {
	const lin = c.map((v) => spow(v, 2.2)) as RGB;
	const [L, a, b] = linearToOklab(lin);
	const cs = Math.cos(radians);
	const sn = Math.sin(radians);
	const out = oklabToLinear([L, a * cs - b * sn, a * sn + b * cs]);
	return out.map((v) => spow(v, 1 / 2.2)) as RGB;
}

// ---- tetrahedral 3D LUT on the engine's strip (x = b × size + r, y = g; 8-bit RGBA) ----
export interface LutStrip {
	size: number;
	pixels: Uint8ClampedArray;
}
function lutAt(lut: LutStrip, r: number, g: number, b: number): RGB {
	const s = lut.size;
	const i = (g * s * s + b * s + r) * 4;
	return [lut.pixels[i] / 255, lut.pixels[i + 1] / 255, lut.pixels[i + 2] / 255];
}
export function sampleTetrahedral(lut: LutStrip, c: RGB): RGB {
	const n = lut.size - 1;
	const p = c.map((v) => clamp01(v) * n) as RGB;
	const base = p.map((v) => Math.min(Math.floor(v), n - 1)) as RGB;
	const [fr, fg, fb] = p.map((v, k) => v - base[k]);
	const [r0, g0, b0] = base;
	const C = (dr: number, dg: number, db: number) => lutAt(lut, r0 + dr, g0 + dg, b0 + db);
	const c000 = C(0, 0, 0);
	const c111 = C(1, 1, 1);
	let w: [number, RGB][];
	if (fr > fg) {
		if (fg > fb) w = [[1 - fr, c000], [fr - fg, C(1, 0, 0)], [fg - fb, C(1, 1, 0)], [fb, c111]];
		else if (fr > fb) w = [[1 - fr, c000], [fr - fb, C(1, 0, 0)], [fb - fg, C(1, 0, 1)], [fg, c111]];
		else w = [[1 - fb, c000], [fb - fr, C(0, 0, 1)], [fr - fg, C(1, 0, 1)], [fg, c111]];
	} else if (fb > fg) w = [[1 - fb, c000], [fb - fg, C(0, 0, 1)], [fg - fr, C(0, 1, 1)], [fr, c111]];
	else if (fb > fr) w = [[1 - fg, c000], [fg - fb, C(0, 1, 0)], [fb - fr, C(0, 1, 1)], [fr, c111]];
	else w = [[1 - fg, c000], [fg - fr, C(0, 1, 0)], [fr - fb, C(1, 1, 0)], [fb, c111]];
	const out: RGB = [0, 0, 0];
	for (const [k, v] of w) for (let j = 0; j < 3; j++) out[j] += k * v[j];
	return out;
}

/** The 32 numbers of the node's main pass (P0…P7 of GRADE_WGSL). */
export function gradeUniforms(p: ParamValues, { curves, lut, lutSize }: { curves: boolean; lut: boolean; lutSize: number }): number[] {
	const { wb, offset, slope, gamma } = primaryNumbers(p);
	const hue = (nodeNumber(p, "hue") * Math.PI) / 180;
	const flags = (curves ? FLAG_CURVES : 0) | (lut ? FLAG_LUT : 0) | (Math.abs(hue) > 1e-6 ? FLAG_HUE : 0);
	return [
		...wb, nodeNumber(p, "contrast"),
		...offset, nodeNumber(p, "pivot"),
		...slope, nodeNumber(p, "saturation"),
		...gamma, hue,
		nodeNumber(p, "vibrance") / 100, nodeNumber(p, "shadows") / 100, nodeNumber(p, "highlights") / 100, nodeNumber(p, "mix") / 100,
		nodeNumber(p, "lutMix") / 100, lutSize, flags, 0,
		0, 0, 0, 0,
		0, 0, 0, 0,
	];
}

/**
 * The node on one colour, as the shader computes it (without the dither): white balance → offset (+ lift) → slope →
 * gamma → contrast about the pivot → shadows / highlights → master curve, then R, G, B curves → hue (OKLab) → hue curves →
 * saturation and vibrance → LUT → clamp → mix with the input.
 */
export function gradeColor(input: RGB, p: ParamValues, lut: LutStrip | null = null): RGB {
	const { wb, offset, slope, gamma } = primaryNumbers(p);
	let c: RGB = [input[0] * wb[0], input[1] * wb[1], input[2] * wb[2]];
	c = c.map((v, i) => v + offset[i]) as RGB;
	c = c.map((v, i) => (v - PB) * slope[i] + PB) as RGB;
	c = c.map((v, i) => Math.sign(v - PB) * (Math.abs(v - PB) / (PW - PB)) ** gamma[i] * (PW - PB) + PB) as RGB;
	const contrast = nodeNumber(p, "contrast");
	const pivot = nodeNumber(p, "pivot");
	c = c.map((v) => (v - pivot) * contrast + pivot) as RGB;
	const y0 = luma(c.map(clamp01) as RGB);
	const sh = nodeNumber(p, "shadows") / 100;
	const hi = nodeNumber(p, "highlights") / 100;
	c = c.map((v) => v + sh * 0.35 * (1 - y0) * (1 - y0) + hi * 0.35 * y0 * y0) as RGB;
	const tables = curveTables(p);
	if (tables) {
		c = c.map((v) => sampleRow(tables[0], v)) as RGB;
		c = [sampleRow(tables[1], c[0]), sampleRow(tables[2], c[1]), sampleRow(tables[3], c[2])];
	}
	const hue = (nodeNumber(p, "hue") * Math.PI) / 180;
	if (Math.abs(hue) > 1e-6) c = rotateHue(c, hue);
	// stage 3: the hue curves (OKLCh), secondaries/hue.ts
	const hueRows = hueCurveTables(p);
	if (hueRows) c = applyHueCurves(c, hueRows, sampleRow);
	const sat = nodeNumber(p, "saturation");
	let y = luma(c);
	c = c.map((v) => y + sat * (v - y)) as RGB;
	const vib = nodeNumber(p, "vibrance") / 100;
	y = luma(c);
	const spread = clamp01(Math.max(...c) - Math.min(...c));
	c = c.map((v) => mixN(y, v, 1 + vib * (1 - spread))) as RGB;
	if (lut) {
		const looked = sampleTetrahedral(lut, c);
		const k = nodeNumber(p, "lutMix") / 100;
		c = c.map((v, i) => mixN(clamp01(v), looked[i], k)) as RGB;
	}
	c = c.map(clamp01) as RGB;
	const m = nodeNumber(p, "mix") / 100;
	return [mixN(input[0], c[0], m), mixN(input[1], c[1], m), mixN(input[2], c[2], m)];
}

/**
 * The wheel's puck (x right, y up, radius ≤ 1) as an RGB push with no change of Rec.709 luma: x is Cb, y is Cr, as
 * the vectorscope draws them, times `amount`.
 */
export function puckToRgb(x: number, y: number, amount: number): RGB {
	const dB = x * amount * CB_DIV;
	const dR = y * amount * CR_DIV;
	const dG = -(KR * dR + KB * dB) / KG;
	return [dR, dG, dB];
}

/** The puck that shows an RGB push (its luma part is not on the wheel: that is the master's). */
export function rgbToPuck(d: RGB, amount: number): [number, number] {
	const y = luma(d);
	return [(d[2] - y) / CB_DIV / amount, (d[0] - y) / CR_DIV / amount];
}
