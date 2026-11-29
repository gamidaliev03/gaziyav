// The second display's output pass: the program's frame → its viewing standard → the canvas (./colour.ts is the same
// maths in TypeScript; __tests__/colour.test.ts holds the numbers). One full-screen triangle drawn into the picture's
// rectangle (the viewport), black around it.
import type { Mat3, OutputPlan } from "./colour";

export const OUTPUT_WGSL = /* wgsl */ `
struct U {
	toStandard: mat3x3f,
	toCanvas: mat3x3f,
	kind: u32,
	source: u32,
	lutOn: u32,
	falseColor: u32,
	gamma: f32,
	canvasWhite: f32,
	headroom: f32,
	sourcePeak: f32,
	zebra: f32,
	lutSize: f32,
	pad0: f32,
	pad1: f32,
	lutMin: vec4f,
	lutMax: vec4f,
};
@group(0) @binding(0) var<uniform> u: U;
@group(0) @binding(1) var src: texture_2d<f32>;
@group(0) @binding(2) var samp: sampler;
@group(0) @binding(3) var lut: texture_3d<f32>;
@group(0) @binding(4) var lutSamp: sampler;

struct VOut { @builtin(position) pos: vec4f, @location(0) uv: vec2f };

@vertex fn vs(@builtin(vertex_index) i: u32) -> VOut {
	var p = array<vec2f, 3>(vec2f(-1.0, -1.0), vec2f(3.0, -1.0), vec2f(-1.0, 3.0));
	var o: VOut;
	o.pos = vec4f(p[i], 0.0, 1.0);
	o.uv = vec2f((p[i].x + 1.0) * 0.5, 1.0 - (p[i].y + 1.0) * 0.5);
	return o;
}

fn toSrgb(v: vec3f) -> vec3f {
	let a = abs(v);
	let lo = a * 12.92;
	let hi = 1.055 * pow(a, vec3f(1.0 / 2.4)) - 0.055;
	return sign(v) * select(hi, lo, a <= vec3f(0.0031308));
}
fn gammaLin(v: vec3f, g: f32) -> vec3f { return sign(v) * pow(abs(v), vec3f(g)); }

const M1 = 0.1593017578125;
const M2 = 78.84375;
const C1 = 0.8359375;
const C2 = 18.8515625;
const C3 = 18.6875;
fn pqEnc1(n: f32) -> f32 { let p = pow(max(n, 0.0) / 10000.0, M1); return pow((C1 + C2 * p) / (1.0 + C3 * p), M2); }
fn pqDec1(s: f32) -> f32 { let p = pow(max(s, 0.0), 1.0 / M2); return 10000.0 * pow(max(p - C1, 0.0) / (C2 - C3 * p), 1.0 / M1); }
fn pqEnc(n: vec3f) -> vec3f { return vec3f(pqEnc1(n.x), pqEnc1(n.y), pqEnc1(n.z)); }
fn pqDec(s: vec3f) -> vec3f { return vec3f(pqDec1(s.x), pqDec1(s.y), pqDec1(s.z)); }

const HA = 0.17883277;
const HB = 0.28466892;
const HC = 0.55991073;
fn hlgOetf1(e: f32) -> f32 { if (e <= 1.0 / 12.0) { return sqrt(3.0 * max(e, 0.0)); } return HA * log(12.0 * e - HB) + HC; }
fn hlgInv1(s: f32) -> f32 { if (s <= 0.5) { return max(s, 0.0) * max(s, 0.0) / 3.0; } return (exp((s - HC) / HA) + HB) / 12.0; }
fn hlgGamma(peak: f32) -> f32 { return 1.2 + 0.42 * log(peak / 1000.0) / log(10.0); }
fn hlgToNits(s: vec3f, peak: f32) -> vec3f {
	let e = vec3f(hlgInv1(s.x), hlgInv1(s.y), hlgInv1(s.z));
	let ys = dot(e, vec3f(0.2627, 0.678, 0.0593));
	return peak * pow(max(ys, 1e-6), hlgGamma(peak) - 1.0) * e;
}
fn nitsToHlg(n: vec3f, peak: f32) -> vec3f {
	let g = hlgGamma(peak);
	let yd = dot(n, vec3f(0.2627, 0.678, 0.0593));
	let ys = pow(max(yd, 1e-9) / peak, 1.0 / g);
	let e = max(n, vec3f(0.0)) / (peak * pow(max(ys, 1e-6), g - 1.0));
	return vec3f(hlgOetf1(e.x), hlgOetf1(e.y), hlgOetf1(e.z));
}

// ITU-R BT.2390 EETF (in PQ, normalised to the mastering peak)
fn eetf1(n: f32, srcPeak: f32, dstPeak: f32) -> f32 {
	if (dstPeak >= srcPeak) { return n; }
	let maxIn = pqEnc1(srcPeak);
	let e1 = pqEnc1(n) / maxIn;
	let maxLum = pqEnc1(dstPeak) / maxIn;
	let ks = 1.5 * maxLum - 0.5;
	var e2 = e1;
	if (e1 > ks) {
		let t = (e1 - ks) / (1.0 - ks);
		let t2 = t * t;
		let t3 = t2 * t;
		e2 = (2.0 * t3 - 3.0 * t2 + 1.0) * ks + (t3 - 2.0 * t2 + t) * (1.0 - ks) + (-2.0 * t3 + 3.0 * t2) * maxLum;
	}
	return pqDec1(min(e2, 1.0) * maxIn);
}

fn applyLut(s: vec3f) -> vec3f {
	if (u.lutOn == 0u) { return s; }
	let n = u.lutSize;
	let t = clamp((s - u.lutMin.xyz) / max(u.lutMax.xyz - u.lutMin.xyz, vec3f(1e-6)), vec3f(0.0), vec3f(1.0));
	let at = t * ((n - 1.0) / n) + vec3f(0.5 / n);
	return textureSampleLevel(lut, lutSamp, at, 0.0).rgb;
}

fn falseColour(y: f32, grey: vec3f) -> vec3f {
	let p = y * 100.0;
	if (p < 2.5) { return vec3f(0.5, 0.0, 0.6); }
	if (p < 4.0) { return vec3f(0.0, 0.2, 1.0); }
	if (p >= 38.0 && p < 42.0) { return vec3f(0.2, 0.85, 0.2); }
	if (p >= 52.0 && p < 56.0) { return vec3f(1.0, 0.55, 0.75); }
	if (p >= 97.0 && p < 99.0) { return vec3f(1.0, 0.95, 0.0); }
	if (p >= 99.0) { return vec3f(1.0, 0.0, 0.0); }
	return grey;
}

@fragment fn fs(in: VOut) -> @location(0) vec4f {
	var c = textureSampleLevel(src, samp, in.uv, 0.0).rgb;
	// false colour and zebras read the program's signal (SDR code values), before any standard
	let y = dot(c, vec3f(0.2126, 0.7152, 0.0722));
	if (u.falseColor == 1u && u.source == 0u) { c = falseColour(y, vec3f(y)); }
	var out: vec3f;
	if (u.kind == 0u) {
		out = applyLut(c);
	} else if (u.kind == 1u) {
		let s = applyLut(c);
		out = toSrgb(u.toCanvas * gammaLin(s, u.gamma));
	} else {
		var nits: vec3f;
		if (u.source == 1u) { nits = pqDec(c); }
		else if (u.source == 2u) { nits = hlgToNits(c, u.sourcePeak); }
		else { nits = u.toStandard * (gammaLin(c, 2.4) * 203.0); }
		if (u.lutOn == 1u) {
			if (u.kind == 2u) { nits = pqDec(applyLut(pqEnc(nits))); }
			else { nits = hlgToNits(applyLut(nitsToHlg(nits, u.sourcePeak)), u.sourcePeak); }
		}
		let peakNits = u.headroom * u.canvasWhite;
		let mapped = vec3f(eetf1(nits.x, u.sourcePeak, peakNits), eetf1(nits.y, u.sourcePeak, peakNits), eetf1(nits.z, u.sourcePeak, peakNits));
		out = toSrgb((u.toCanvas * mapped) / u.canvasWhite);
	}
	if (u.zebra > 0.0 && y * 100.0 >= u.zebra) {
		let stripe = fract((in.pos.x + in.pos.y) / 12.0) < 0.5;
		out = select(out * 0.35, vec3f(1.0), stripe);
	}
	return vec4f(out, 1.0);
}
`;

/** The uniform buffer's size and contents for a plan (WGSL layout: each mat3x3f column is 16 bytes). */
export const UNIFORM_BYTES = 48 * 2 + 16 * 3 + 32;

function writeMat(f: Float32Array, at: number, m: Mat3) {
	for (let c = 0; c < 3; c++) {
		f[at + c * 4] = m[c];
		f[at + c * 4 + 1] = m[3 + c];
		f[at + c * 4 + 2] = m[6 + c];
		f[at + c * 4 + 3] = 0;
	}
}

export function uniformData(plan: OutputPlan, extra: { lutOn: boolean; lutSize: number; lutMin: number[]; lutMax: number[]; falseColor: boolean; zebra: number }): ArrayBuffer {
	const buf = new ArrayBuffer(UNIFORM_BYTES);
	const f = new Float32Array(buf);
	const u = new Uint32Array(buf);
	writeMat(f, 0, plan.toStandard);
	writeMat(f, 12, plan.toCanvas);
	u[24] = plan.kind;
	u[25] = plan.source;
	u[26] = extra.lutOn ? 1 : 0;
	u[27] = extra.falseColor ? 1 : 0;
	f[28] = plan.gamma;
	f[29] = plan.canvasWhite;
	f[30] = plan.headroom;
	f[31] = plan.sourcePeak;
	f[32] = extra.zebra;
	f[33] = extra.lutSize;
	f.set([...extra.lutMin.slice(0, 3), 0], 36);
	f.set([...extra.lutMax.slice(0, 3), 0], 40);
	return buf;
}
