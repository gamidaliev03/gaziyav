import { describe, expect, test } from "bun:test";
import { GRADE_EFFECT_TYPE, GRADE_MATTE_SHADER, gradeEffect, isGradeNeutral } from "@/effects/definitions/studio/grade";
import { gradeColor, type RGB } from "../../math";
import { buildCurvesStrip, curvesTextureId, decodeStripRow, hueCurveTables, sampleRow, STRIP_WIDTH } from "../../textures";
import { applyHueCurves, oklchOf } from "../hue";
import { deltaCurve, formatDeltaPoints, isFlatCurve, parseDeltaPoints, pointsAroundHue } from "../hue-spline";
import { FLAG_HUE_CURVES, FLAG_KEYED, hueBand, hueSpan, matteUniforms, qualifierFromSamples, qualifierKey, VIEW_MATTE } from "../params";
import { COLOR_MASK_TRACK_KEY, cropPoint, trackedMaskPose, trackedRect } from "../tracked-mask";
import { formatWindows, type GradeWindow, windowsTexture, windowsTextureId } from "../windows";

const passes = (effectParams: Record<string, string | number | boolean>) =>
	gradeEffect.renderer.buildPasses?.({ effectParams, width: 1920, height: 1080, time: { time: 0, duration: 1, progress: 0, frame: 3 } }) ?? [];
const close = (a: number, b: number, eps: number) => Math.abs(a - b) <= eps;

const RED: RGB = [0.85, 0.15, 0.12];
const BLUE: RGB = [0.12, 0.2, 0.85];
const GREEN: RGB = [0.15, 0.75, 0.2];
const GREY: RGB = [0.5, 0.5, 0.5];

/** A Hue vs Sat curve that takes the saturation out around this hue (in turns) and leaves the rest. */
const dipAt = (h: number) => formatDeltaPoints([[(h + 0.85) % 1, 0.5], [h, 0], [(h + 0.15) % 1, 0.5]].sort((a, b) => a[0] - b[0]) as Array<[number, number]>);

describe("hue curves (OKLCh)", () => {
	test("flat curves are neutral: no strip, the identity", () => {
		expect(isFlatCurve("")).toBe(true);
		expect(isFlatCurve("0.2,0.5;0.7,0.5")).toBe(true);
		expect(curvesTextureId({ hueSat: "" })).toBe(null);
		expect(hueCurveTables({ hueSat: "0.3,0.5" })).toBe(null);
		for (const c of [RED, BLUE, GREEN, GREY]) {
			const out = gradeColor(c, { hueHue: "", hueSat: "0.4,0.5;0.6,0.5" });
			for (let i = 0; i < 3; i++) expect(close(out[i], c[i], 1e-9)).toBe(true);
		}
	});
	test("the strip's hue rows decode to 0.5 where flat and through the points elsewhere", () => {
		const strip = buildCurvesStrip(["", "", "", "", "", "0.25,0.5;0.5,0.9;0.75,0.5"]);
		const flat = decodeStripRow(strip, 4);
		for (let i = 0; i < STRIP_WIDTH; i++) expect(close(flat[i], 0.5, 1 / 65535)).toBe(true);
		const row = decodeStripRow(strip, 5);
		// (256 samples: a peak between two of them reads a hair under it)
		expect(close(sampleRow(row, 0.5), 0.9, 2e-4)).toBe(true);
		expect(close(sampleRow(row, 0.25), 0.5, 2e-4)).toBe(true);
	});
	test("a periodic curve is continuous across 0 / 1", () => {
		const curve = deltaCurve("hueSat", parseDeltaPoints("0.1,0.2;0.5,0.8;0.9,0.3"));
		expect(close(curve(0), curve(0.99999), 1e-3)).toBe(true);
		expect(close(curve(1), curve(0), 1e-9)).toBe(true);
	});
	test("Hue vs Sat at red desaturates red and leaves blue, green and grey alone", () => {
		const red = oklchOf(RED).h;
		const p = { hueSat: dipAt(red) };
		const out = gradeColor(RED, p);
		expect(oklchOf(out).C).toBeLessThan(oklchOf(RED).C * 0.1);
		for (const c of [BLUE, GREEN, GREY]) {
			const o = gradeColor(c, p);
			for (let i = 0; i < 3; i++) expect(close(o[i], c[i], 1 / 255)).toBe(true);
		}
	});
	test("Hue vs Hue turns only its hue range; greys keep their lightness under Hue vs Lum", () => {
		const blue = oklchOf(BLUE).h;
		const shift = formatDeltaPoints([[(blue + 0.85) % 1, 0.5], [blue, 0.6], [(blue + 0.15) % 1, 0.5]].sort((a, b) => a[0] - b[0]) as Array<[number, number]>);
		const turned = gradeColor(BLUE, { hueHue: shift });
		expect(close(oklchOf(turned).h, (blue + 0.1) % 1, 0.01)).toBe(true);
		const r = gradeColor(RED, { hueHue: shift });
		for (let i = 0; i < 3; i++) expect(close(r[i], RED[i], 1 / 255)).toBe(true);
		const g = gradeColor(GREY, { hueLum: "0,1;0.5,1" });
		for (let i = 0; i < 3; i++) expect(close(g[i], GREY[i], 1e-6)).toBe(true);
	});
	test("the JS mirror reads the strip rows the GPU reads", () => {
		const tables = hueCurveTables({ satSat: "0,0.5;1,0.25" });
		expect(tables?.length).toBe(5);
		const out = applyHueCurves(RED, tables as Float32Array[], sampleRow);
		expect(oklchOf(out).C).toBeLessThan(oklchOf(RED).C);
	});
	test("a pick drops three points around the hue, on the curve", () => {
		const pts = pointsAroundHue([], "hueSat", 0.02);
		expect(pts.length).toBe(3);
		expect(pts.every(([, y]) => y === 0.5)).toBe(true);
		expect(pts.some(([x]) => close(x, 0.95, 1e-6))).toBe(true);
	});
});

describe("qualifier", () => {
	const keyOn = { qOn: true, qHue: 0, qHueW: 40, qHueSoft: 10, qSatLo: 0.3, qSatHi: 1, qSatSoft: 0.05, qLumLo: 0, qLumHi: 1, qLumSoft: 0.05 };
	test("1 inside, 0 outside, a ramp over the softness, wraps across 0°", () => {
		expect(qualifierKey(RED, keyOn)).toBe(1);
		expect(qualifierKey(BLUE, keyOn)).toBe(0);
		expect(qualifierKey(GREY, keyOn)).toBe(0);
		expect(hueBand(355, 0, 40, 10)).toBe(1);
		expect(hueBand(25, 0, 40, 10)).toBeGreaterThan(0);
		expect(hueBand(25, 0, 40, 10)).toBeLessThan(1);
		expect(hueBand(31, 0, 40, 10)).toBe(0);
	});
	test("off keys everything; invert flips it", () => {
		expect(qualifierKey(BLUE, {})).toBe(1);
		expect(qualifierKey(RED, { ...keyOn, qInvert: true })).toBe(0);
		expect(qualifierKey(BLUE, { ...keyOn, qInvert: true })).toBe(1);
	});
	test("a pick keys what was picked and not a far colour", () => {
		const p = qualifierFromSamples([RED, [0.8, 0.18, 0.1]], {}, "set");
		expect(qualifierKey(RED, p)).toBe(1);
		expect(qualifierKey(BLUE, p)).toBe(0);
		expect(hueSpan([350, 10])?.width).toBe(20);
	});
	test("the matte pass's numbers", () => {
		const u = matteUniforms(keyOn, true);
		expect(u.length).toBe(32);
		expect(u.slice(0, 3)).toEqual([1, 0, 40]);
		expect(u[11]).toBe(1);
	});
});

describe("node passes with secondaries", () => {
	test("a qualifier or a window alone changes nothing: no pass", () => {
		expect(isGradeNeutral({ qOn: true })).toBe(true);
		expect(passes({ qOn: true })).toEqual([]);
	});
	test("a keyed node: the matte first, its blur, the main pass last with the keyed flag", () => {
		const list = passes({ qOn: true, qBlur: 10, gainM: 1.4 });
		expect(list[0].shader).toBe(GRADE_MATTE_SHADER);
		expect(list[list.length - 1].shader).toBe(GRADE_EFFECT_TYPE);
		expect(list.length).toBeGreaterThan(2);
		const u = list[list.length - 1].uniforms.u_params as number[];
		expect(u[22] & FLAG_KEYED).toBe(FLAG_KEYED);
		for (const pass of list) {
			if (Array.isArray(pass.uniforms.u_params)) expect((pass.uniforms.u_params as number[]).length).toBeLessThanOrEqual(32);
			expect((pass.textures ?? []).length).toBeLessThanOrEqual(2);
		}
	});
	test("an unkeyed node is still one pass; hue curves set their flag", () => {
		const list = passes({ hueSat: "0.2,0.5;0.3,0.1;0.4,0.5" });
		expect(list.length).toBe(1);
		const u = list[0].uniforms.u_params as number[];
		expect(u[22] & FLAG_HUE_CURVES).toBe(FLAG_HUE_CURVES);
		expect(u[22] & 1).toBe(0);
		expect(list[0].textures?.[0]?.startsWith("grade:curves:")).toBe(true);
	});
	test("the matte view makes passes even on a neutral grade, and is the view number in P5.w", () => {
		const list = passes({ qOn: true, view: VIEW_MATTE });
		expect(list.length).toBe(2);
		expect((list[1].uniforms.u_params as number[])[23]).toBe(VIEW_MATTE);
	});
});

describe("windows", () => {
	const circle: GradeWindow = {
		id: "w1",
		type: "ellipse",
		params: { feather: 20, inverted: false, strokeColor: "#fff", strokeWidth: 0, strokeAlign: "center", centerX: 0, centerY: 0, width: 0.5, height: 0.5, rotation: 0, scale: 1 },
	};
	test("the id changes when the windows do; an off window is no window", () => {
		const a = windowsTextureId({ windows: formatWindows([circle]) });
		const b = windowsTextureId({ windows: formatWindows([{ ...circle, params: { ...circle.params, centerX: 0.1 } }]) });
		expect(a?.startsWith("grade:win:")).toBe(true);
		expect(a).not.toBe(b);
		expect(windowsTextureId({ windows: formatWindows([{ ...circle, off: true }]) })).toBe(null);
		expect(windowsTextureId({ windows: "not json" })).toBe(null);
	});
	test("a texture per layer, redrawn when the layer's quad moves", () => {
		const id = windowsTextureId({ windows: formatWindows([circle]) }) as string;
		const quad = { centerX: 500, centerY: 400, width: 800, height: 450, rotationDegrees: 0, flipX: false, flipY: false };
		const one = windowsTexture(id, { quad, canvas: { width: 1920, height: 1080 }, owner: "clipA" });
		const moved = windowsTexture(id, { quad: { ...quad, centerX: 600 }, canvas: { width: 1920, height: 1080 }, owner: "clipA" });
		const other = windowsTexture(id, { quad, canvas: { width: 1920, height: 1080 }, owner: "clipB" });
		expect(one?.id).toBe(`${id}@clipA`);
		expect(other?.id).toBe(`${id}@clipB`);
		expect(one?.kind === "rendered" && moved?.kind === "rendered" && one.contentHash !== moved.contentHash).toBe(true);
	});
	test("a windowed node keys through the matte pass with the window texture on aux0", () => {
		const list = passes({ windows: formatWindows([circle]), saturation: 0 });
		expect(list.length).toBe(2);
		expect(list[0].textures?.[0]?.startsWith("grade:win:")).toBe(true);
		expect((list[0].uniforms.u_params as number[])[11]).toBe(1);
	});
});

const track = {
	mediaId: "foreground",
	tracker: { id: "track-color", name: "Color Mask", kind: "object" as const, smoothing: 0, frame: [1280, 720] as [number, number], samples: [[0, 0.1, 0.25, 0.2, 0.2, 0], [2, 0.5, 0.25, 0.2, 0.2, 0]] },
};

test("color mask follows source time with crop, and has a stable GPU texture slot", () => {
	const params = { qOn: true, [COLOR_MASK_TRACK_KEY]: JSON.stringify(track) };
	const id = windowsTextureId(params) as string;
	const quad = { centerX: 320, centerY: 180, width: 640, height: 360, rotationDegrees: 0, flipX: false, flipY: false };
	const rect = { x: 0.1, y: 0.05, width: 0.8, height: 0.9, rotation: 15 };
	const frame = { width: 1280, height: 720, crop: rect, mediaId: "foreground", seconds: 0 };
	const poseEarly = trackedMaskPose(track, frame);
	const poseLate = trackedMaskPose(track, { ...frame, seconds: 2 });
	expect(poseLate?.at.x).toBeGreaterThan(poseEarly?.at.x ?? 0);
	expect(trackedMaskPose(track, { ...frame, mediaId: "background" })).toBeNull();
	const point = { x: 0.3, y: 0.4 };
	const unchanged = cropPoint(cropPoint(point, rect, frame), rect, frame, true);
	expect(unchanged.x).toBeCloseTo(point.x, 8);
	expect(unchanged.y).toBeCloseTo(point.y, 8);
	const base = { quad, canvas: { width: 640, height: 360 }, owner: "clip" };
	const a = windowsTexture(id, { ...base, maskSource: frame });
	const b = windowsTexture(id, { ...base, maskSource: { ...frame, seconds: 2 } });
	expect(a?.id).toBe(b?.id);
	expect(a && "contentHash" in a ? a.contentHash : null).not.toBe(b && "contentHash" in b ? b.contentHash : null);
	expect(windowsTextureId({ ...params, qOn: false })).toBeNull();
});

test("the tracking rectangle maps a mirrored source back to the clip", () => {
	const rect = trackedRect({ x: 20, y: 10 }, { x: 60, y: 50 }, { cx: 50, cy: 50, width: -100, height: 100, rotation: 0 }, undefined, { width: 1000, height: 1000 });
	expect(rect?.[0]).toBeCloseTo(0.4);
	expect(rect?.[1]).toBeCloseTo(0.1);
	expect(rect?.[2]).toBeCloseTo(0.4);
	expect(rect?.[3]).toBeCloseTo(0.4);
});
