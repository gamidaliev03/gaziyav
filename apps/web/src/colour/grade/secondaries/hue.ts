// The hue curves on one colour, as the shader computes them (GRADE_WGSL `hue_curves` in grade.ts), in OKLCh
// (Björn Ottosson's OKLab, https://bottosson.github.io/posts/oklab/, public domain / MIT; the signal decoded with the
// engine's pure 2.2 power, as the node's hue rotation does):
//   h, C, L of the colour → hue += (HueHue(h) − ½) turns · C ×= lerp(1, 2·HueSat(h), w) · 2·LumSat(L) · 2·SatSat(C/0.32)
//   · L ×= 1 + (HueLum(h) − ½) · w, where w = smoothstep(0, 0.04, C): greys have no hue and keep their lightness.
// All five look-ups come from the colour as it entered, then the changes are applied together.
import { linearToOklab, oklabToLinear } from "../math";
import { smoothstep, type RGB } from "./params";
import { NEUTRAL_SNAP } from "./hue-spline";

/** OKLCh chroma that counts as fully saturated for Sat vs Sat (about the sRGB gamut's edge). */
export const CHROMA_FULL = 0.32;

const spow = (v: number, e: number) => Math.sign(v) * Math.abs(v) ** e;

/** OKLab lightness, chroma and hue (in turns, 0…1) of an encoded colour. */
export function oklchOf(c: RGB): { L: number; C: number; h: number } {
	const [L, a, b] = linearToOklab(c.map((v) => spow(v, 2.2)) as RGB);
	const h = Math.atan2(b, a) / (2 * Math.PI);
	return { L, C: Math.hypot(a, b), h: h < 0 ? h + 1 : h };
}

/** An encoded colour of this OKLCh (for the hue strip under the curves). */
export function rgbOfOklch(L: number, C: number, h: number): RGB {
	const a = C * Math.cos(h * 2 * Math.PI);
	const b = C * Math.sin(h * 2 * Math.PI);
	return oklabToLinear([L, a, b]).map((v) => Math.min(1, Math.max(0, spow(v, 1 / 2.2)))) as RGB;
}

const snap = (v: number) => (Math.abs(v - 0.5) < NEUTRAL_SNAP ? 0.5 : v);

/** `rows` = the five decoded strip rows (4…8); `sample(row, x)` = the shader's look-up with its linear step. */
export function applyHueCurves(c: RGB, rows: Float32Array[], sample: (row: Float32Array, x: number) => number): RGB {
	const lin = c.map((v) => spow(v, 2.2)) as RGB;
	const [L, a, b] = linearToOklab(lin);
	const C = Math.hypot(a, b);
	const t = Math.atan2(b, a) / (2 * Math.PI);
	const h = t < 0 ? t + 1 : t;
	const w = smoothstep(0, 0.04, C);
	const hh = snap(sample(rows[0], h));
	const hs = snap(sample(rows[1], h));
	const hl = snap(sample(rows[2], h));
	const ls = snap(sample(rows[3], L));
	const ss = snap(sample(rows[4], Math.min(1, Math.max(0, C / CHROMA_FULL))));
	const h2 = (h + (hh - 0.5)) * 2 * Math.PI;
	const C2 = C * (1 + (2 * hs - 1) * w) * (2 * ls) * (2 * ss);
	const L2 = L * (1 + (hl - 0.5) * w);
	const out = oklabToLinear([L2, C2 * Math.cos(h2), C2 * Math.sin(h2)]);
	return out.map((v) => spow(v, 1 / 2.2)) as RGB;
}
