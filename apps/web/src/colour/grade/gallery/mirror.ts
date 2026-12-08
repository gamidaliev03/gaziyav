// The Color effect («Clip adjust», effects/definitions/studio/color.ts) on one colour, in TypeScript: its five passes
// (basic tone + white balance + saturation, curves, HSL, wheels, the look) in the shader's order, so a whole grade —
// the Color effect, then every node (colour/grade/math.ts `gradeColor`) — can be baked into a .cube. The vignette is
// a place in the frame, not a colour: it is not here (the caller says so). Keep in step with color.ts line by line.
import type { RGB } from "@/colour/grade/math";
import { CURVE_CHANNELS, type CurveChannel, CURVE_X, curveKey, colorComponentEnabled, colorLutTextureId, HSL_RANGES, hslKey, WHEELS, wheelKey } from "@/effects/definitions/studio/color";
import { type Cube, sampleCube } from "@/effects/luts/cube";
import { getCubeForTextureId } from "@/effects/luts/looks";
import type { ParamValues } from "@/params";

const KR = 0.2126;
const KG = 0.7152;
const KB = 0.0722;
const luma = (c: RGB) => KR * c[0] + KG * c[1] + KB * c[2];
const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);
const mix = (a: number, b: number, t: number) => a + (b - a) * t;
const fract = (v: number) => v - Math.floor(v);
const smoothstep = (e0: number, e1: number, x: number) => {
	const t = clamp01((x - e0) / (e1 - e0));
	return t * t * (3 - 2 * t);
};

function num(p: ParamValues, key: string, fallback: number): number {
	const raw = p[key];
	const v = typeof raw === "number" ? raw : Number.parseFloat(String(raw ?? ""));
	return Number.isFinite(v) ? v : fallback;
}

function basic(c0: RGB, p: ParamValues): RGB {
	const exposure = num(p, "exposure", 0);
	const contrast = 1 + num(p, "contrast", 0) / 100;
	const saturation = 1 + num(p, "saturation", 0) / 100;
	const vibrance = num(p, "vibrance", 0) / 100;
	const temperature = num(p, "temperature", 0) / 100;
	const tint = num(p, "tint", 0) / 100;
	const highlights = num(p, "highlights", 0) / 100;
	const shadows = num(p, "shadows", 0) / 100;
	const whites = num(p, "whites", 0) / 100;
	const blacks = num(p, "blacks", 0) / 100;
	const wb = [1 + temperature * 0.3, 1 - tint * 0.25, 1 - temperature * 0.3];
	let c = c0.map((v, i) => Math.max(0, Math.max(0, v) ** 2.2 * 2 ** exposure * wb[i]) ** (1 / 2.2)) as RGB;
	const y0 = luma(c.map(clamp01) as RGB);
	const lift = shadows * 0.35 * (1 - y0) ** 2 + highlights * 0.35 * y0 * y0 + whites * 0.3 * y0 ** 3 + blacks * 0.3 * (1 - y0) ** 3;
	c = c.map((v) => (v + lift - 0.5) * contrast + 0.5) as RGB;
	const y = luma(c);
	c = c.map((v) => mix(y, v, saturation)) as RGB;
	const spread = clamp01(Math.max(...c) - Math.min(...c));
	c = c.map((v) => mix(y, v, 1 + vibrance * (1 - spread))) as RGB;
	return c.map(clamp01) as RGB;
}

/** color.ts `curve5`: Catmull-Rom through five points at x = 0, ¼, ½, ¾, 1, clamped. */
export function curve5(x: number, ys: number[]): number {
	const t = clamp01(x) * 4;
	const i = Math.min(Math.floor(t), 3);
	const f = t - i;
	const p1 = ys[i];
	const p2 = ys[i + 1];
	const p0 = i === 0 ? 2 * p1 - p2 : ys[Math.max(i - 1, 0)];
	const p3 = i === 3 ? 2 * p2 - p1 : ys[Math.min(i + 2, 4)];
	const f2 = f * f;
	const f3 = f2 * f;
	const v = 0.5 * (2 * p1 + (p2 - p0) * f + (2 * p0 - 5 * p1 + 4 * p2 - p3) * f2 + (3 * p1 - p0 - 3 * p2 + p3) * f3);
	return clamp01(v);
}

function curves(c0: RGB, p: ParamValues): RGB {
	const ys = (ch: CurveChannel) => CURVE_X.map((x, i) => num(p, curveKey(ch, i), x) / 100);
	const [m, r, g, b] = CURVE_CHANNELS.map(ys);
	const c = c0.map(clamp01).map((v) => curve5(v, m)) as RGB;
	return [curve5(c[0], r), curve5(c[1], g), curve5(c[2], b)];
}

function rgb2hsv([r, g, b]: RGB): RGB {
	const max = Math.max(r, g, b);
	const min = Math.min(r, g, b);
	const d = max - min;
	const e = 1e-10;
	let h = 0;
	if (d > 0) {
		if (max === r) h = (g - b) / d;
		else if (max === g) h = 2 + (b - r) / d;
		else h = 4 + (r - g) / d;
		h = fract(h / 6);
	}
	return [h, d / (max + e), max];
}

function hsv2rgb([h, s, v]: RGB): RGB {
	const k = [1, 2 / 3, 1 / 3];
	return k.map((o) => {
		const q = Math.abs(fract(h + o) * 6 - 3);
		return v * mix(1, clamp01(q - 1), s);
	}) as RGB;
}

const HSL_CENTRES = [0, 30, 60, 120, 180, 230, 275, 320];

function hsl(c0: RGB, p: ParamValues): RGB {
	const hsv = rgb2hsv(c0.map(clamp01) as RGB);
	let dh = 0;
	let ds = 0;
	let dl = 0;
	HSL_RANGES.forEach((range, i) => {
		const d = Math.abs(fract(hsv[0] - HSL_CENTRES[i] / 360 + 0.5) - 0.5) * 360;
		const w = Math.max(0, 1 - d / 45);
		dh += (num(p, hslKey("h", range.id), 0) / 100) * w;
		ds += (num(p, hslKey("s", range.id), 0) / 100) * w;
		dl += (num(p, hslKey("l", range.id), 0) / 100) * w;
	});
	const chroma = smoothstep(0, 0.25, hsv[1]);
	const h = fract(hsv[0] + (dh * chroma * 30) / 360);
	const s = clamp01(hsv[1] * (1 + ds * chroma));
	const rgb = hsv2rgb([h, s, hsv[2]]);
	return rgb.map((v) => clamp01(v * (1 + dl * 0.5 * chroma))) as RGB;
}

function wheelPush(x: number, y: number): RGB {
	const length = Math.hypot(x, y);
	if (length < 0.00001) return [0, 0, 0];
	const a = Math.atan2(y, x);
	const r = Math.min(1, length) * 0.5;
	return [Math.cos(a) * r, Math.cos(a - 2.094) * r, Math.cos(a + 2.094) * r];
}

function wheels(c: RGB, p: ParamValues): RGB {
	const part = (id: string) => ({
		push: wheelPush(num(p, wheelKey(id, "x"), 0), num(p, wheelKey(id, "y"), 0)),
		level: num(p, wheelKey(id, "level"), 0) / 200,
	});
	const [s, m, h] = WHEELS.map((w) => part(w.id));
	const y = luma(c);
	const ws = Math.max(0, 1 - y * 2);
	const wh = Math.max(0, y * 2 - 1);
	const wm = 1 - ws - wh;
	return c.map((v0, i) => {
		const v = v0 + (s.push[i] + s.level) * ws + (h.push[i] + h.level) * wh;
		const gamma = 2 ** (-(m.push[i] + m.level) * 2);
		return clamp01(v + (Math.max(0, v) ** gamma - v) * wm);
	}) as RGB;
}

const neutralKeys = (p: ParamValues, keys: string[], defaults: (key: string) => number) => keys.every((key) => Math.abs(num(p, key, defaults(key)) - defaults(key)) < 1e-6);

/**
 * The Color effect's settings on one colour, as its passes compute it (in float: the GPU writes 8 bits between them).
 * `look`: the look's cube, when the caller has it (else it is fetched by its texture id).
 */
export function colorEffectColor(input: RGB, p: ParamValues, look: Cube | null | undefined = undefined): RGB {
	let c = input;
	if (colorComponentEnabled(p, "adjustment")) {
		c = basic(input, p);
		const curveKeys = CURVE_CHANNELS.flatMap((ch) => CURVE_X.map((_, i) => curveKey(ch, i)));
		if (!neutralKeys(p, curveKeys, (key) => CURVE_X[Number(key.slice(-1))])) c = curves(c, p);
		const hslKeys = (["h", "s", "l"] as const).flatMap((axis) => HSL_RANGES.map((r) => hslKey(axis, r.id)));
		if (!neutralKeys(p, hslKeys, () => 0)) c = hsl(c, p);
		const wheelKeys = WHEELS.flatMap((w) => [wheelKey(w.id, "x"), wheelKey(w.id, "y"), wheelKey(w.id, "level")]);
		if (!neutralKeys(p, wheelKeys, () => 0)) c = wheels(c, p);
	}
	const id = colorLutTextureId(p);
	const cube = look === undefined ? (id ? getCubeForTextureId(id) : null) : look;
	if (id && cube) {
		const k = num(p, "lookIntensity", 100) / 100;
		const cc = c.map(clamp01) as RGB;
		const looked = sampleCube(cube, cc[0], cc[1], cc[2]);
		c = cc.map((v, i) => clamp01(mix(v, looked[i], k))) as RGB;
	}
	return c;
}

/** True when the Color effect has a vignette (a place in the frame: no LUT can hold it). */
export function hasVignette(p: ParamValues): boolean {
	return colorComponentEnabled(p, "adjustment") && num(p, "vignette", 0) > 0;
}
