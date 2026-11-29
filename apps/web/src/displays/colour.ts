// The colour maths of a second display's picture (./program-output.tsx runs the same steps in WGSL, ./wgsl.ts).
//
// The program arrives as the compositor's frame: code values of the project's encoding (today Rec.709 primaries,
// sRGB-coded 8-bit; an HDR timeline will hand PQ / HLG / linear floats). A viewing standard says how those values
// become light; the output canvas then carries that light in its own space (srgb, or display-p3 with extended range
// for HDR) and macOS's ColorSync converts it to the display ONCE. Nothing here converts to the display's profile
// itself — that is what keeps a frame from being converted twice — and «sRGB» copies the code values untouched, so
// both screens show the same frame identically when they share a space.
//
// Sources: IEC 61966-2-1 (sRGB), ITU-R BT.1886 (EOTF, gamma 2.4), ITU-R BT.2100-2 (PQ, HLG), ITU-R BT.2408 (reference
// white 203 cd/m²), ITU-R BT.2390 (the EETF roll-off), SMPTE RP 177 (RGB → XYZ from primaries).
import type { DisplayFact, ViewingStandard } from "./types";

export type Mat3 = [number, number, number, number, number, number, number, number, number];
type Xy = [number, number];
export const PRIMARIES = {
	rec709: { r: [0.64, 0.33] as Xy, g: [0.3, 0.6] as Xy, b: [0.15, 0.06] as Xy },
	p3: { r: [0.68, 0.32] as Xy, g: [0.265, 0.69] as Xy, b: [0.15, 0.06] as Xy },
	rec2020: { r: [0.708, 0.292] as Xy, g: [0.17, 0.797] as Xy, b: [0.131, 0.046] as Xy },
};
const D65: Xy = [0.3127, 0.329];

function inv3(m: Mat3): Mat3 {
	const [a, b, c, d, e, f, g, h, i] = m;
	const A = e * i - f * h;
	const B = -(d * i - f * g);
	const C = d * h - e * g;
	const det = a * A + b * B + c * C;
	return [A / det, -(b * i - c * h) / det, (b * f - c * e) / det, B / det, (a * i - c * g) / det, -(a * f - c * d) / det, C / det, -(a * h - b * g) / det, (a * e - b * d) / det];
}
export function mul3(m: Mat3, n: Mat3): Mat3 {
	const out = new Array(9).fill(0) as Mat3;
	for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) for (let k = 0; k < 3; k++) out[r * 3 + c] += m[r * 3 + k] * n[k * 3 + c];
	return out;
}
export function apply3(m: Mat3, v: [number, number, number]): [number, number, number] {
	return [m[0] * v[0] + m[1] * v[1] + m[2] * v[2], m[3] * v[0] + m[4] * v[1] + m[5] * v[2], m[6] * v[0] + m[7] * v[1] + m[8] * v[2]];
}
/** RGB (linear) → XYZ for a set of primaries with a D65 white (SMPTE RP 177). */
export function rgbToXyz(p: { r: Xy; g: Xy; b: Xy }): Mat3 {
	const col = ([x, y]: Xy) => [x / y, 1, (1 - x - y) / y];
	const [R, G, B] = [col(p.r), col(p.g), col(p.b)];
	const m: Mat3 = [R[0], G[0], B[0], R[1], G[1], B[1], R[2], G[2], B[2]];
	const w = col(D65);
	const s = apply3(inv3(m), [w[0], w[1], w[2]]);
	return [m[0] * s[0], m[1] * s[1], m[2] * s[2], m[3] * s[0], m[4] * s[1], m[5] * s[2], m[6] * s[0], m[7] * s[1], m[8] * s[2]];
}
export function convert(from: keyof typeof PRIMARIES, to: keyof typeof PRIMARIES): Mat3 {
	return mul3(inv3(rgbToXyz(PRIMARIES[to])), rgbToXyz(PRIMARIES[from]));
}
export const IDENTITY: Mat3 = [1, 0, 0, 0, 1, 0, 0, 0, 1];

// ── transfer functions (sign-preserving where the extended range needs it) ──
export const srgbToLinear = (v: number) => {
	const a = Math.abs(v);
	return Math.sign(v) * (a <= 0.04045 ? a / 12.92 : ((a + 0.055) / 1.055) ** 2.4);
};
export const linearToSrgb = (v: number) => {
	const a = Math.abs(v);
	return Math.sign(v) * (a <= 0.0031308 ? a * 12.92 : 1.055 * a ** (1 / 2.4) - 0.055);
};
/** BT.1886 with a black of 0: L = V^γ (γ 2.4 broadcast, 2.6 cinema), relative to white. */
export const gammaToLinear = (v: number, gamma: number) => Math.sign(v) * Math.abs(v) ** gamma;
export const linearToGamma = (v: number, gamma: number) => Math.sign(v) * Math.abs(v) ** (1 / gamma);

const PQ = { m1: 2610 / 16384, m2: (2523 / 4096) * 128, c1: 3424 / 4096, c2: (2413 / 4096) * 32, c3: (2392 / 4096) * 32 };
/** cd/m² → the PQ signal (SMPTE ST 2084). */
export function pqEncode(nits: number): number {
	const y = Math.max(0, nits) / 10000;
	const p = y ** PQ.m1;
	return ((PQ.c1 + PQ.c2 * p) / (1 + PQ.c3 * p)) ** PQ.m2;
}
/** The PQ signal → cd/m². */
export function pqDecode(signal: number): number {
	const p = Math.max(0, signal) ** (1 / PQ.m2);
	return 10000 * (Math.max(0, p - PQ.c1) / (PQ.c2 - PQ.c3 * p)) ** (1 / PQ.m1);
}

const HLG = { a: 0.17883277, b: 0.28466892, c: 0.55991073 };
/** HLG OETF: scene light 0…1 → signal. */
export const hlgOetf = (e: number) => (e <= 1 / 12 ? Math.sqrt(3 * Math.max(0, e)) : HLG.a * Math.log(12 * e - HLG.b) + HLG.c);
export const hlgInverseOetf = (s: number) => (s <= 0.5 ? (Math.max(0, s) * Math.max(0, s)) / 3 : (Math.exp((s - HLG.c) / HLG.a) + HLG.b) / 12);
/** The HLG system gamma for a display of `peak` cd/m² (BT.2100 note 5f: 1.2 at 1 000). */
export const hlgGamma = (peak: number) => 1.2 + 0.42 * Math.log10(peak / 1000);
const Y2020 = [0.2627, 0.678, 0.0593] as const;
/** HLG signal (Rec.2020) → display light in cd/m² on a `peak` display (OETF⁻¹ then the OOTF). */
export function hlgToNits(rgb: [number, number, number], peak = 1000): [number, number, number] {
	const e = rgb.map(hlgInverseOetf) as [number, number, number];
	const ys = Y2020[0] * e[0] + Y2020[1] * e[1] + Y2020[2] * e[2];
	const k = peak * Math.max(ys, 1e-6) ** (hlgGamma(peak) - 1);
	return [k * e[0], k * e[1], k * e[2]];
}
/** Display light in cd/m² (Rec.2020) → the HLG signal on a `peak` display (the OOTF⁻¹ then the OETF). */
export function nitsToHlg(rgb: [number, number, number], peak = 1000): [number, number, number] {
	const g = hlgGamma(peak);
	const yd = Y2020[0] * rgb[0] + Y2020[1] * rgb[1] + Y2020[2] * rgb[2];
	const ys = (Math.max(yd, 1e-9) / peak) ** (1 / g);
	const k = 1 / (peak * Math.max(ys, 1e-6) ** (g - 1));
	return rgb.map((v) => hlgOetf(Math.max(0, v) * k)) as [number, number, number];
}

/**
 * ITU-R BT.2390 EETF: cd/m² mastered up to `sourcePeak` shown on a display that reaches `targetPeak`: untouched below
 * the knee, a Hermite roll-off above it, nothing clipped.
 */
export function eetf(nits: number, sourcePeak: number, targetPeak: number): number {
	if (targetPeak >= sourcePeak) return nits;
	const maxIn = pqEncode(sourcePeak);
	const e1 = pqEncode(nits) / maxIn;
	const maxLum = pqEncode(targetPeak) / maxIn;
	const ks = 1.5 * maxLum - 0.5;
	let e2 = e1;
	if (e1 > ks) {
		const t = (e1 - ks) / (1 - ks);
		const t2 = t * t;
		const t3 = t2 * t;
		e2 = (2 * t3 - 3 * t2 + 1) * ks + (t3 - 2 * t2 + t) * (1 - ks) + (-2 * t3 + 3 * t2) * maxLum;
	}
	return pqDecode(Math.min(e2, 1) * maxIn);
}

/** BT.2408: the HDR reference white (and where the SDR picture's white goes in an HDR container). */
export const REFERENCE_WHITE = 203;

// ── the plan the shader runs ──

export type ResolvedStandard = Exclude<ViewingStandard, "auto">;
/** What the program's frame holds (today always «sdr»: sRGB-coded Rec.709 code values). */
export type ProgramEncoding = "sdr" | "pq" | "hlg";

/** What the project's frame holds: an HDR timeline says so in its settings (none does yet: SDR). */
export function projectEncoding(settings: unknown): ProgramEncoding | null {
	const s = settings as { colour?: string; hdr?: string } | null;
	const v = s?.colour ?? s?.hdr ?? null;
	return v === "pq" || v === "hlg" ? v : null;
}

/** «Авто»: HDR for an HDR project on a display with headroom; else what the shell found for the display. */
export function resolveStandard(standard: ViewingStandard, display: Pick<DisplayFact, "hdr"> | null, project: { hdr: ProgramEncoding | null }, autoSdr: ResolvedStandard = "srgb"): ResolvedStandard {
	if (standard !== "auto") return standard;
	if (project.hdr && display && display.hdr.potential > 1.5) return project.hdr === "hlg" ? "hlg" : "pq1000";
	return autoSdr;
}

export interface OutputPlan {
	standard: ResolvedStandard;
	/** The canvas: its colour space and whether values above 1 (EDR) are shown. */
	canvas: { colorSpace: "srgb" | "display-p3"; toneMapping: "standard" | "extended" };
	/** WGSL switch: 0 sRGB (untouched), 1 gamma (`gamma`), 2 PQ, 3 HLG. */
	kind: 0 | 1 | 2 | 3;
	gamma: number;
	/** The program's code values → their primaries' light → this standard's primaries (Rec.709 → Rec.2020 for HDR). */
	toStandard: Mat3;
	/** The standard's light → the canvas's primaries (display-p3). */
	toCanvas: Mat3;
	/** cd/m² of the canvas's 1.0: the display's SDR white (203 for HDR, 100 in a reference mode). */
	canvasWhite: number;
	/** Highest canvas value (EDR headroom used), and the mastering peak the roll-off starts from. */
	headroom: number;
	sourcePeak: number;
	/** The program's own encoding (0 sdr, 1 pq, 2 hlg). */
	source: 0 | 1 | 2;
}

/**
 * The plan for one display. `headroom`: the display's EDR headroom at most (displayinfo's edrPotential; 1 = SDR); in
 * a reference mode (edrReference > 0) 1.0 is 100 cd/m², else the HDR reference white (203 cd/m²) is laid on the
 * display's own SDR white, as macOS does for HDR video.
 */
export function outputPlan(standard: ResolvedStandard, display: Pick<DisplayFact, "hdr"> | null, encoding: ProgramEncoding = "sdr"): OutputPlan {
	const source = encoding === "pq" ? 1 : encoding === "hlg" ? 2 : 0;
	const p3 = convert("rec709", "p3");
	if (standard === "srgb") return { standard, canvas: { colorSpace: "srgb", toneMapping: "standard" }, kind: 0, gamma: 2.2, toStandard: IDENTITY, toCanvas: IDENTITY, canvasWhite: 100, headroom: 1, sourcePeak: 100, source };
	if (standard === "rec709" || standard === "p3d65") {
		return { standard, canvas: { colorSpace: "display-p3", toneMapping: "standard" }, kind: 1, gamma: standard === "rec709" ? 2.4 : 2.6, toStandard: IDENTITY, toCanvas: p3, canvasWhite: 100, headroom: 1, sourcePeak: 100, source };
	}
	const potential = Math.max(1, display?.hdr.potential ?? 1);
	const reference = display?.hdr.reference ?? 0;
	const canvasWhite = reference > 0 ? 100 : REFERENCE_WHITE;
	const peak = 1000;
	const headroom = Math.max(1, Math.min(reference > 0 ? reference : potential, peak / canvasWhite));
	return {
		standard,
		canvas: { colorSpace: "display-p3", toneMapping: potential > 1.01 ? "extended" : "standard" },
		kind: standard === "pq1000" ? 2 : 3,
		gamma: 2.4,
		toStandard: convert("rec709", "rec2020"),
		toCanvas: convert("rec2020", "p3"),
		canvasWhite,
		headroom,
		sourcePeak: peak,
		source,
	};
}

/**
 * The whole chain for one pixel, as the shader runs it (tests check the shader's numbers against this): program code
 * values → the standard's signal (`lut` applied there when given) → light → canvas values.
 */
export function shade(rgb: [number, number, number], plan: OutputPlan, lut?: (s: [number, number, number]) => [number, number, number]): [number, number, number] {
	const L = lut ?? ((s) => s);
	if (plan.kind === 0) {
		const s = L(rgb);
		return [s[0], s[1], s[2]];
	}
	if (plan.kind === 1) {
		const s = L(rgb);
		const light = apply3(plan.toCanvas, s.map((v) => gammaToLinear(v, plan.gamma)) as [number, number, number]);
		return light.map(linearToSrgb) as [number, number, number];
	}
	// HDR: the program in cd/m² (Rec.2020)
	let nits: [number, number, number];
	if (plan.source === 1) nits = rgb.map(pqDecode) as [number, number, number];
	else if (plan.source === 2) nits = hlgToNits(rgb, plan.sourcePeak);
	else nits = apply3(plan.toStandard, rgb.map((v) => gammaToLinear(v, 2.4) * REFERENCE_WHITE) as [number, number, number]);
	// the standard's signal, the LUT, back to light
	if (plan.kind === 2) {
		const s = L(nits.map(pqEncode) as [number, number, number]);
		nits = s.map(pqDecode) as [number, number, number];
	} else {
		const s = L(nitsToHlg(nits, plan.sourcePeak));
		nits = hlgToNits(s, plan.sourcePeak);
	}
	const target = plan.headroom * plan.canvasWhite;
	const mapped = nits.map((v) => eetf(v, plan.sourcePeak, target)) as [number, number, number];
	const light = apply3(plan.toCanvas, mapped).map((v) => v / plan.canvasWhite) as [number, number, number];
	return light.map(linearToSrgb) as [number, number, number];
}

/** Rec.709 luma of code values (the signal), 0…1: what false colour and zebras read. */
export const luma709 = (rgb: [number, number, number]) => 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2];

/**
 * False colour (the ARRI convention, in % of signal): purple under 2.5 (crushed), blue to 4, grey, green 38–42
 * (18 % grey), grey, pink 52–56 (one stop over: skin), grey, yellow 97–99, red from 99 (clipping).
 */
export const FALSE_COLOUR: Array<{ from: number; to: number; rgb: [number, number, number] | null }> = [
	{ from: 0, to: 2.5, rgb: [0.5, 0, 0.6] },
	{ from: 2.5, to: 4, rgb: [0, 0.2, 1] },
	{ from: 4, to: 38, rgb: null },
	{ from: 38, to: 42, rgb: [0.2, 0.85, 0.2] },
	{ from: 42, to: 52, rgb: null },
	{ from: 52, to: 56, rgb: [1, 0.55, 0.75] },
	{ from: 56, to: 97, rgb: null },
	{ from: 97, to: 99, rgb: [1, 0.95, 0] },
	{ from: 99, to: 101, rgb: [1, 0, 0] },
];
