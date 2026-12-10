// One corrector node of the grading window (colour/grade): a hidden effect, one instance per node. A clip's nodes are
// its `studio.grade` effects in `element.effects` order, after its `studio.color` (the inspector's sliders); an
// adjustment layer carries them in `EffectElement.effects`. Bypass is `Effect.enabled`; undo, save, keyframes,
// copy and paste are the effects' own.
//
// A node with a qualifier or a window first makes its key (the matte pass, GRADE_MATTE_WGSL, then an optional
// blur), and its main pass mixes the grade over the node's input (`orig`) by that key (`src`).
//
// The node's maths is ONE pass in float with a ±½-code-value triangular dither before the 8-bit write, so a strong
// grade does not band (the engine is 8-bit between passes; the float chain is the render-engine plan's E7). A node
// left at its defaults makes no pass at all: an untouched node costs nothing, and old projects render as before.
// The formulas and their sources are in colour/grade/math.ts, which mirrors this shader line by line.
import { FLAG_CURVES, FLAG_HUE, FLAG_LUT, gradeUniforms, NODE_NUMBER_DEFAULTS, NODE_NUMBERS, nodeNumber, WHEEL_IDS, WHEEL_SPEC, wheelParam, CHANNELS } from "@/colour/grade/math";
import { curvesNeutral, curvesStrip, curvesTextureId, CURVE_KEYS, hueCurvesNeutral, STRIP_WIDTH } from "@/colour/grade/textures";
// stages 3–5 (hue curves, qualifier, windows): colour/grade/secondaries
import { FLAG_HUE_CURVES, FLAG_KEYED, matteUniforms, qNumber, qualifierOn, SECONDARY_GROUP_KEYS, SECONDARY_PARAMS, VIEW_OFF, viewOf } from "@/colour/grade/secondaries/params";
import { CHROMA_FULL } from "@/colour/grade/secondaries/hue";
import { parseWindows, windowsTextureId } from "@/colour/grade/secondaries/windows";
import { buildGaussianBlurPasses } from "@/effects/definitions/blur";
import { IDENTITY_CURVE } from "@/colour/grade/spline";
import { attachCustomLutPayload, customLutTextureId, LOOKS, lookTextureId, LUT_SIZE } from "@/effects/luts/looks";
import { defineShaderSource } from "@/effects/shader-sources";
import type { EffectDefinition, EffectPass, EffectPassTextureSlot, EffectRenderParams, EffectResourceIssue } from "@/effects/types";
import type { ParamDefinition, ParamValues } from "@/params";
import { registerAuxTextureProvider } from "@/services/renderer/compositor/aux-textures";
import { numberParam } from "./shader-effect";

export const GRADE_EFFECT_TYPE = "studio.grade";

const GRADE_WGSL = /* wgsl */ `
fn curve_at(x: f32, row: i32) -> f32 {
    let pos = clamp(x, 0.0, 1.0) * ${STRIP_WIDTH - 1}.0;
    let i0 = i32(floor(pos));
    let i1 = min(i0 + 1, ${STRIP_WIDTH - 1});
    let f = pos - f32(i0);
    let a = textureLoad(aux0_tex, vec2i(i0, row), 0);
    let b = textureLoad(aux0_tex, vec2i(i1, row), 0);
    let va = (a.r * 255.0 * 256.0 + a.g * 255.0) / 65535.0;
    let vb = (b.r * 255.0 * 256.0 + b.g * 255.0) / 65535.0;
    return mix(va, vb, f);
}
fn spow3(v: vec3f, e: f32) -> vec3f { return sign(v) * pow(abs(v), vec3f(e)); }
fn rotate_hue(c: vec3f, radians: f32) -> vec3f {
    let lin = spow3(c, 2.2);
    let lms = vec3f(
        0.4122214708 * lin.r + 0.5363325363 * lin.g + 0.0514459929 * lin.b,
        0.2119034982 * lin.r + 0.6806995451 * lin.g + 0.1073969566 * lin.b,
        0.0883024619 * lin.r + 0.2817188376 * lin.g + 0.6299787005 * lin.b);
    let q = spow3(lms, 1.0 / 3.0);
    let L = 0.2104542553 * q.x + 0.7936177850 * q.y - 0.0040720468 * q.z;
    let a = 1.9779984951 * q.x - 2.4285922050 * q.y + 0.4505937099 * q.z;
    let b = 0.0259040371 * q.x + 0.7827717662 * q.y - 0.8086757660 * q.z;
    let cs = cos(radians);
    let sn = sin(radians);
    let a2 = a * cs - b * sn;
    let b2 = a * sn + b * cs;
    let l_ = L + 0.3963377774 * a2 + 0.2158037573 * b2;
    let m_ = L - 0.1055613458 * a2 - 0.0638541728 * b2;
    let s_ = L - 0.0894841775 * a2 - 1.2914855480 * b2;
    let l3 = l_ * l_ * l_;
    let m3 = m_ * m_ * m_;
    let s3 = s_ * s_ * s_;
    let res = vec3f(
        4.0767416621 * l3 - 3.3077115913 * m3 + 0.2309699292 * s3,
        -1.2684380046 * l3 + 2.6097574011 * m3 - 0.3413193965 * s3,
        -0.0041960863 * l3 - 0.7034186147 * m3 + 1.7076147010 * s3);
    return spow3(res, 1.0 / 2.2);
}
fn to_oklab(lin: vec3f) -> vec3f {
    let q = spow3(vec3f(
        0.4122214708 * lin.r + 0.5363325363 * lin.g + 0.0514459929 * lin.b,
        0.2119034982 * lin.r + 0.6806995451 * lin.g + 0.1073969566 * lin.b,
        0.0883024619 * lin.r + 0.2817188376 * lin.g + 0.6299787005 * lin.b), 1.0 / 3.0);
    return vec3f(
        0.2104542553 * q.x + 0.7936177850 * q.y - 0.0040720468 * q.z,
        1.9779984951 * q.x - 2.4285922050 * q.y + 0.4505937099 * q.z,
        0.0259040371 * q.x + 0.7827717662 * q.y - 0.8086757660 * q.z);
}
fn from_oklab(lab: vec3f) -> vec3f {
    let l_ = lab.x + 0.3963377774 * lab.y + 0.2158037573 * lab.z;
    let m_ = lab.x - 0.1055613458 * lab.y - 0.0638541728 * lab.z;
    let s_ = lab.x - 0.0894841775 * lab.y - 1.2914855480 * lab.z;
    let l3 = l_ * l_ * l_;
    let m3 = m_ * m_ * m_;
    let s3 = s_ * s_ * s_;
    return vec3f(
        4.0767416621 * l3 - 3.3077115913 * m3 + 0.2309699292 * s3,
        -1.2684380046 * l3 + 2.6097574011 * m3 - 0.3413193965 * s3,
        -0.0041960863 * l3 - 0.7034186147 * m3 + 1.7076147010 * s3);
}
// a hue-curve row: 0.5 is no change (a sample this close to it is 0.5)
fn curve_mid(x: f32, row: i32) -> f32 {
    let v = curve_at(x, row);
    return select(v, 0.5, abs(v - 0.5) < 0.0001);
}
// Hue vs Hue / Sat / Lum, Lum vs Sat, Sat vs Sat in OKLCh (colour/grade/secondaries/hue.ts mirrors it)
fn hue_curves(c: vec3f) -> vec3f {
    let lab = to_oklab(spow3(c, 2.2));
    let chroma = length(lab.yz);
    let h = fract(atan2(lab.z, lab.y) / 6.28318530718 + 1.0);
    let w = smoothstep(0.0, 0.04, chroma);
    let hh = curve_mid(h, 4);
    let hs = curve_mid(h, 5);
    let hl = curve_mid(h, 6);
    let ls = curve_mid(lab.x, 7);
    let ss = curve_mid(clamp(chroma / ${CHROMA_FULL}, 0.0, 1.0), 8);
    let h2 = (h + (hh - 0.5)) * 6.28318530718;
    let c2 = chroma * (1.0 + (2.0 * hs - 1.0) * w) * (2.0 * ls) * (2.0 * ss);
    let l2 = lab.x * (1.0 + (hl - 0.5) * w);
    return spow3(from_oklab(vec3f(l2, c2 * cos(h2), c2 * sin(h2))), 1.0 / 2.2);
}
fn lut_at(r: i32, g: i32, b: i32, size: i32) -> vec3f {
    return textureLoad(aux1_tex, vec2i(b * size + r, g), 0).rgb;
}
// tetrahedral interpolation (OpenColorIO Lut3DOpGPU.cpp, BSD-3-Clause)
fn lut_tetra(c: vec3f, sizef: f32) -> vec3f {
    let size = i32(sizef + 0.5);
    let n = sizef - 1.0;
    let p = clamp(c, vec3f(0.0), vec3f(1.0)) * n;
    let base = min(floor(p), vec3f(n - 1.0));
    let f = p - base;
    let r0 = i32(base.x);
    let g0 = i32(base.y);
    let b0 = i32(base.z);
    let c000 = lut_at(r0, g0, b0, size);
    let c111 = lut_at(r0 + 1, g0 + 1, b0 + 1, size);
    var acc = vec3f(0.0);
    if (f.x > f.y) {
        if (f.y > f.z) {
            acc = (1.0 - f.x) * c000 + (f.x - f.y) * lut_at(r0 + 1, g0, b0, size) + (f.y - f.z) * lut_at(r0 + 1, g0 + 1, b0, size) + f.z * c111;
        } else if (f.x > f.z) {
            acc = (1.0 - f.x) * c000 + (f.x - f.z) * lut_at(r0 + 1, g0, b0, size) + (f.z - f.y) * lut_at(r0 + 1, g0, b0 + 1, size) + f.y * c111;
        } else {
            acc = (1.0 - f.z) * c000 + (f.z - f.x) * lut_at(r0, g0, b0 + 1, size) + (f.x - f.y) * lut_at(r0 + 1, g0, b0 + 1, size) + f.y * c111;
        }
    } else {
        if (f.z > f.y) {
            acc = (1.0 - f.z) * c000 + (f.z - f.y) * lut_at(r0, g0, b0 + 1, size) + (f.y - f.x) * lut_at(r0, g0 + 1, b0 + 1, size) + f.x * c111;
        } else if (f.z > f.x) {
            acc = (1.0 - f.y) * c000 + (f.y - f.z) * lut_at(r0, g0 + 1, b0, size) + (f.z - f.x) * lut_at(r0, g0 + 1, b0 + 1, size) + f.x * c111;
        } else {
            acc = (1.0 - f.y) * c000 + (f.y - f.x) * lut_at(r0, g0 + 1, b0, size) + (f.x - f.z) * lut_at(r0 + 1, g0 + 1, b0, size) + f.z * c111;
        }
    }
    return acc;
}
fn effect(uv: vec2f) -> vec4f {
    let flags = u32(P5().z + 0.5);
    // keyed: the picture is the node's input (orig), the key the matte made from it (src)
    let keyed = (flags & ${FLAG_KEYED}u) != 0u;
    var picture = src(uv);
    var key = 1.0;
    if (keyed) {
        key = picture.r;
        picture = orig(uv);
    }
    // white balance, then OCIO video-style offset (+ lift), slope about black, gamma
    var c = picture.rgb * P0().xyz;
    c = c + P1().xyz;
    c = c * P2().xyz;
    c = sign(c) * pow(abs(c), P3().xyz);
    // contrast about the pivot
    c = (c - vec3f(P1().w)) * P0().w + vec3f(P1().w);
    // shadows / highlights
    let y0 = luma(clamp(c, vec3f(0.0), vec3f(1.0)));
    c = c + vec3f(P4().y * 0.35 * (1.0 - y0) * (1.0 - y0) + P4().z * 0.35 * y0 * y0);
    // master curve, then R, G, B
    if ((flags & ${FLAG_CURVES}u) != 0u) {
        c = vec3f(curve_at(c.r, 0), curve_at(c.g, 0), curve_at(c.b, 0));
        c = vec3f(curve_at(c.r, 1), curve_at(c.g, 2), curve_at(c.b, 3));
    }
    if ((flags & ${FLAG_HUE}u) != 0u) {
        c = rotate_hue(c, P3().w);
    }
    if ((flags & ${FLAG_HUE_CURVES}u) != 0u) {
        c = hue_curves(c);
    }
    // saturation (ASC CDL), vibrance
    var y = luma(c);
    c = vec3f(y) + P2().w * (c - vec3f(y));
    y = luma(c);
    let spread = clamp(max(c.r, max(c.g, c.b)) - min(c.r, min(c.g, c.b)), 0.0, 1.0);
    c = mix(vec3f(y), c, 1.0 + P4().x * (1.0 - spread));
    if ((flags & ${FLAG_LUT}u) != 0u) {
        let cc = clamp(c, vec3f(0.0), vec3f(1.0));
        c = mix(cc, lut_tetra(cc, P5().y), P5().x);
    }
    c = clamp(c, vec3f(0.0), vec3f(1.0));
    var outc = mix(picture.rgb, c, P4().w * key);
    // preview-only views of the key (never in an export: the player injects them, colour/grade/secondaries/view.ts)
    if (keyed && P5().w > 0.5) {
        if (P5().w < 1.5) {
            return vec4f(vec3f(key), picture.a);
        }
        return vec4f(mix(vec3f(0.5), outc, key), picture.a);
    }
    // triangular dither of ±½ code value before the 8-bit write (seeded per pixel and frame: the same in export)
    let px = uv * fx.resolution;
    let d = (hash12(px + vec2f(fx.frame * 7.31, 0.0)) + hash12(px.yx + vec2f(13.7, fx.frame * 3.17)) - 1.0) * (0.5 / 255.0);
    outc = clamp(outc + vec3f(d), vec3f(0.0), vec3f(1.0));
    return vec4f(outc, picture.a);
}`;

export const GRADE_MATTE_SHADER = "studio.grade.matte";
// The node's key from its input: HSV hue / saturation / Rec.709 luma ranges with soft edges (the hue wraps), black and
// white clip, invert — times the windows' texture (aux0). colour/grade/secondaries/params.ts qualifierKey mirrors it.
const GRADE_MATTE_WGSL = /* wgsl */ `
fn band(v: f32, lo: f32, hi: f32, s: f32) -> f32 {
    var k = 1.0;
    if (lo > 0.0) { k = k * smoothstep(lo - s, lo, v); }
    if (hi < 1.0) { k = k * (1.0 - smoothstep(hi, hi + s, v)); }
    return k;
}
fn effect(uv: vec2f) -> vec4f {
    let c = clamp(src(uv).rgb, vec3f(0.0), vec3f(1.0));
    var k = 1.0;
    if (P0().x > 0.5) {
        let mx = max(c.r, max(c.g, c.b));
        let mn = min(c.r, min(c.g, c.b));
        let d = mx - mn;
        var hue = 0.0;
        if (d > 0.000001) {
            if (mx == c.r) {
                hue = (c.g - c.b) / d;
                if (hue < 0.0) { hue = hue + 6.0; }
            } else if (mx == c.g) {
                hue = (c.b - c.r) / d + 2.0;
            } else {
                hue = (c.r - c.g) / d + 4.0;
            }
            hue = hue * 60.0;
        }
        let sat = select(0.0, d / mx, mx > 0.000001);
        if (P0().z < 360.0) {
            let dd = abs((((hue - P0().y) % 360.0) + 540.0) % 360.0 - 180.0);
            k = 1.0 - smoothstep(P0().z * 0.5, P0().z * 0.5 + P0().w, dd);
        }
        k = k * band(sat, P1().x, P1().y, P1().z) * band(luma(c), P2().x, P2().y, P2().z);
        k = clamp((k - P3().x) / max(0.0001, P3().y - P3().x), 0.0, 1.0);
        if (P1().w > 0.5) { k = 1.0 - k; }
    }
    if (P2().w > 0.5) { k = k * aux0(uv).r; }
    return vec4f(k, k, k, 1.0);
}`;

const SHADERS = [
	{ id: GRADE_EFFECT_TYPE, wgsl: GRADE_WGSL },
	{ id: GRADE_MATTE_SHADER, wgsl: GRADE_MATTE_WGSL },
];
for (const shader of SHADERS) defineShaderSource(shader);

// the curves strip of a node reaches the compositor as an aux texture
registerAuxTextureProvider((id) => {
	const strip = curvesStrip(id);
	if (!strip) return null;
	return {
		kind: "rendered",
		id,
		contentHash: id,
		width: strip.width,
		height: strip.height,
		draw: (ctx) => ctx.putImageData(new ImageData(strip.pixels as Uint8ClampedArray<ArrayBuffer>, strip.width, strip.height), 0, 0),
	};
});

export const GRADE_LUT_OPTIONS = [
	{ value: "none", label: "None" },
	...LOOKS.map((look) => ({ value: look.id, label: look.name })),
	{ value: "custom", label: "Imported LUT" },
];

/** The node's LUT texture id (a look's or the imported one's), or null. */
export function gradeLutTextureId(p: ParamValues): string | null {
	const lut = typeof p.lut === "string" ? p.lut : "none";
	if (lut === "none") return null;
	if (lut === "custom") return typeof p.lutData === "string" && p.lutData ? customLutTextureId(p.lutData) : null;
	return lookTextureId(lut);
}

/**
 * Validates required custom LUT data on an active Grade node before pass generation can
 * collapse an invalid custom LUT into zero passes (RF-02).
 * Mix at 0 (intentionally bypassed node) and `lut !== "custom"` are valid.
 */
export function validateGradeResources(p: ParamValues): EffectResourceIssue[] {
	if (nodeNumber(p, "mix") <= 0) return [];
	const lut = typeof p.lut === "string" ? p.lut : "none";
	if (lut !== "custom") return [];
	const lutName = typeof p.lutName === "string" && p.lutName.trim() ? ` «${p.lutName.trim()}»` : "";
	if (typeof p.lutData !== "string" || p.lutData.trim().length === 0) {
		return [
			{
				resource: "custom-lut",
				reason: "missing-lut-data",
				message: `Custom LUT${lutName} in Grade is missing its LUT data. Re-import the .cube file or set LUT to None.`,
			},
		];
	}
	if (customLutTextureId(p.lutData) === null) {
		return [
			{
				resource: "custom-lut",
				reason: "corrupt-lut-data",
				message: `Custom LUT${lutName} in Grade has damaged or invalid LUT data. Re-import the .cube file or set LUT to None.`,
			},
		];
	}
	return [];
}

const LABELS: Record<string, string> = {
	contrast: "Contrast",
	pivot: "Pivot",
	saturation: "Saturation",
	hue: "Hue",
	temperature: "Temperature",
	tint: "Tint",
	vibrance: "Vibrance",
	shadows: "Shadows",
	highlights: "Highlights",
	mix: "Mix",
	lutMix: "LUT strength",
};

const params: ParamDefinition[] = [
	...WHEEL_IDS.flatMap((w) => CHANNELS.map((c) => numberParam(wheelParam(w, c), `${w} ${c}`, WHEEL_SPEC[w].neutral, WHEEL_SPEC[w].min, WHEEL_SPEC[w].max, WHEEL_SPEC[w].step))),
	...Object.entries(NODE_NUMBERS).map(([key, [def, min, max, step]]) => numberParam(key, LABELS[key] ?? key, def, min, max, step)),
	...CURVE_KEYS.map((key): ParamDefinition => ({ key, label: key, type: "text", default: IDENTITY_CURVE })),
	{ key: "lut", label: "LUTs", type: "select", default: "none", options: GRADE_LUT_OPTIONS },
	...SECONDARY_PARAMS,
];

/** The settings of each group of a node, for its own reset. */
export const GRADE_GROUP_KEYS = {
	primaries: [...WHEEL_IDS.flatMap((w) => CHANNELS.map((c) => wheelParam(w, c))), ...Object.keys(NODE_NUMBERS).filter((k) => k !== "lutMix")],
	curves: [...CURVE_KEYS],
	lut: ["lut", "lutData", "lutName", "lutMix"],
	...SECONDARY_GROUP_KEYS,
} as const;
export type GradeGroup = keyof typeof GRADE_GROUP_KEYS;

const DEFAULTS: ParamValues = Object.fromEntries(params.map((p) => [p.key, p.default]));

/** The groups that change colour (the qualifier and the windows only say where). */
const COLOUR_GROUPS: GradeGroup[] = ["primaries", "curves", "hueCurves", "lut"];

export function isGradeGroupNeutral(group: GradeGroup, p: ParamValues): boolean {
	if (group === "curves") return curvesNeutral(p);
	if (group === "hueCurves") return hueCurvesNeutral(p);
	if (group === "qualifier") return !qualifierOn(p);
	if (group === "windows") return parseWindows(p).length === 0;
	if (group === "lut") return gradeLutTextureId(p) === null;
	return GRADE_GROUP_KEYS.primaries.every((key) => Math.abs(nodeNumber(p, key) - NODE_NUMBER_DEFAULTS[key]) < 1e-6);
}

/**
 * True when the node changes nothing (no pass is made). A mix of 0 shows the input as it is: neutral too. A qualifier
 * or a window alone changes nothing either (they say where a correction goes, not what it is).
 */
export function isGradeNeutral(p: ParamValues): boolean {
	if (nodeNumber(p, "mix") <= 0) return true;
	return COLOUR_GROUPS.every((group) => isGradeGroupNeutral(group, p));
}

export function resetGradeGroup(group: GradeGroup, p: ParamValues): ParamValues {
	const next: ParamValues = { ...p };
	for (const key of GRADE_GROUP_KEYS[group]) {
		if (key in DEFAULTS) next[key] = DEFAULTS[key];
		else delete next[key];
	}
	if (group === "primaries") next.mix = DEFAULTS.mix;
	return next;
}

/** A node's params back to the defaults (its label is kept). */
export function resetGrade(p: ParamValues): ParamValues {
	return { ...DEFAULTS, ...(typeof p.label === "string" ? { label: p.label } : {}) };
}

/**
 * Explicit unbound optional slot for aux0 when the node has a LUT on aux1 but neutral curves
 * (the shader skips aux0 when FLAG_CURVES is clear; `null` maps to Rust `None`, distinct from
 * a missing required texture id).
 */
const UNBOUND_AUX_TEXTURE: null = null;

function buildPasses(ctx: EffectRenderParams): EffectPass[] {
	const p = ctx.effectParams;
	const windows = windowsTextureId(p);
	const keyed = qualifierOn(p) || windows !== null;
	const view = keyed ? viewOf(p) : VIEW_OFF;
	if (isGradeNeutral(p) && view === VIEW_OFF) return [];
	const curves = curvesTextureId(p);
	const lut = gradeLutTextureId(p);
	const textures: EffectPassTextureSlot[] = lut ? [curves ?? UNBOUND_AUX_TEXTURE, lut] : curves ? [curves] : [];
	const time = { u_time: ctx.time?.time ?? 0, u_progress: ctx.time?.progress ?? 0, u_frame: ctx.time?.frame ?? 0 };
	const u = gradeUniforms(p, { curves: !curvesNeutral(p), lut: lut !== null, lutSize: LUT_SIZE });
	// P5.z: the flags; P5.w: the preview view of the key
	u[22] = u[22] | (hueCurvesNeutral(p) ? 0 : FLAG_HUE_CURVES) | (keyed ? FLAG_KEYED : 0);
	u[23] = view;
	const main: EffectPass = { shader: GRADE_EFFECT_TYPE, uniforms: { ...time, u_params: u }, ...(textures.length > 0 ? { textures } : {}) };
	if (lut && p.lut === "custom" && typeof p.lutData === "string" && p.lutData.length > 0) {
		attachCustomLutPayload(main, lut, p.lutData);
	}
	if (!keyed) return [main];
	const matte: EffectPass = { shader: GRADE_MATTE_SHADER, uniforms: { ...time, u_params: matteUniforms(p, windows !== null) }, ...(windows ? { textures: [windows] } : {}) };
	// the matte blur: ‰ of the picture's height
	const sigma = (qNumber(p, "qBlur") / 1000) * ctx.height;
	return [matte, ...buildGaussianBlurPasses({ sigmaX: sigma, sigmaY: sigma }), main];
}

export const gradeEffect: EffectDefinition = {
	type: GRADE_EFFECT_TYPE,
	name: "Grade node",
	keywords: ["grade", "grading", "lift", "gamma", "gain", "offset", "curves", "цветокоррекция"],
	category: "Color",
	hidden: true,
	params,
	shaders: SHADERS,
	validateResources: validateGradeResources,
	renderer: { passes: [], buildPasses },
};
