import { describe, expect, test } from "bun:test";
import { barTargets, ycbcr } from "@/colour/scopes/math";
import { buildCube, cubeToStrip } from "@/effects/luts/cube";
import { gradeColor, gradeUniforms, NODE_NUMBER_DEFAULTS, primaryNumbers, puckToRgb, type RGB, rgbToPuck, rotateHue, sampleTetrahedral } from "../math";
import { addPoint, formatPoints, IDENTITY_CURVE, isIdentityCurve, MAX_CURVE_POINTS, monotoneCurve, parsePoints } from "../spline";
import { buildCurvesStrip, curvesTextureId, decodeStripRow, pack16, sampleRow, STRIP_WIDTH, unpack16 } from "../textures";

const close = (a: number, b: number, eps: number) => Math.abs(a - b) <= eps;
const grid = (n: number) => {
	const out: RGB[] = [];
	for (let r = 0; r < n; r++) for (let g = 0; g < n; g++) for (let b = 0; b < n; b++) out.push([r / (n - 1), g / (n - 1), b / (n - 1)]);
	return out;
};

describe("primaries (OCIO GradingPrimary, video style)", () => {
	test("a default node is the identity on a 17³ grid", () => {
		for (const c of grid(17)) {
			const out = gradeColor(c, {});
			for (let i = 0; i < 3; i++) expect(close(out[i], c[i], 1e-9)).toBe(true);
		}
	});
	test("lift 0.1, gain 1.2, gamma 0.9 give the hand-computed numbers", () => {
		const n = primaryNumbers({ liftM: 0.1, gainM: 1.2, gammaM: 0.9 });
		for (let i = 0; i < 3; i++) {
			expect(close(n.offset[i], 0.1, 1e-12)).toBe(true);
			expect(close(n.slope[i], 1 / (1 / 1.2 + 0.1), 1e-12)).toBe(true);
			expect(close(n.gamma[i], 1 / 0.9, 1e-12)).toBe(true);
			expect(close(n.wb[i], 1, 1e-12)).toBe(true);
		}
	});
	test("a gain of 0 is treated as 1", () => {
		expect(primaryNumbers({ gainR: 0 }).slope[0]).toBe(1);
	});
	test("gain keeps black and scales white; lift keeps white and raises black", () => {
		expect(gradeColor([0, 0, 0], { gainM: 1.5 })[0]).toBe(0);
		expect(close(gradeColor([0.5, 0.5, 0.5], { gainM: 1.5 })[0], 0.75, 1e-9)).toBe(true);
		expect(close(gradeColor([1, 1, 1], { liftM: 0.2 })[0], 1, 1e-9)).toBe(true);
		expect(gradeColor([0, 0, 0], { liftM: 0.2 })[0]).toBeGreaterThan(0.15);
	});
	test("the shader's 32 numbers: P0 = wb + contrast, P2.w = saturation, P4.w = mix", () => {
		const u = gradeUniforms({ contrast: 1.3, saturation: 0.5, mix: 40 }, { curves: false, lut: false, lutSize: 33 });
		expect(u.length).toBe(32);
		expect(u[3]).toBe(1.3);
		expect(u[11]).toBe(0.5);
		expect(u[19]).toBe(0.4);
	});
	test("mix 50 is half way between the input and the graded colour", () => {
		const full = gradeColor([0.4, 0.4, 0.4], { gainM: 2 });
		const half = gradeColor([0.4, 0.4, 0.4], { gainM: 2, mix: 50 });
		expect(close(half[0], (0.4 + full[0]) / 2, 1e-9)).toBe(true);
	});
	test("saturation 0 is grey at Rec.709 luma", () => {
		const out = gradeColor([0.8, 0.2, 0.1], { saturation: 0 });
		const y = 0.2126 * 0.8 + 0.7152 * 0.2 + 0.0722 * 0.1;
		for (const v of out) expect(close(v, y, 1e-9)).toBe(true);
	});
	test("a hue turn keeps grey grey and a full turn changes nothing", () => {
		const g = rotateHue([0.5, 0.5, 0.5], 1.2);
		for (const v of g) expect(close(v, 0.5, 1e-6)).toBe(true);
		const c: RGB = [0.7, 0.3, 0.2];
		const back = rotateHue(c, Math.PI * 2);
		for (let i = 0; i < 3; i++) expect(close(back[i], c[i], 1e-6)).toBe(true);
	});
	test("every number of a node has a default", () => {
		expect(NODE_NUMBER_DEFAULTS.gainM).toBe(1);
		expect(NODE_NUMBER_DEFAULTS.pivot).toBe(0.435);
		expect(NODE_NUMBER_DEFAULTS.mix).toBe(100);
	});
});

describe("wheel puck ↔ RGB", () => {
	test("a push never changes Rec.709 luma and comes back to the same puck", () => {
		for (const [x, y] of [[0.3, -0.7], [1, 0], [0, 1], [-0.5, -0.5], [0.12, 0.9]] as Array<[number, number]>) {
			const d = puckToRgb(x, y, 0.2);
			expect(Math.abs(0.2126 * d[0] + 0.7152 * d[1] + 0.0722 * d[2])).toBeLessThan(1e-6);
			const [bx, by] = rgbToPuck(d, 0.2);
			expect(close(bx, x, 1e-9) && close(by, y, 1e-9)).toBe(true);
		}
	});
	test("the wheel's directions are the vectorscope's: a push toward a colour bar moves Cb/Cr toward it", () => {
		for (const target of barTargets(0.75)) {
			const a = (target.angle * Math.PI) / 180;
			const d = puckToRgb(Math.cos(a), Math.sin(a), 0.1);
			const { cb, cr } = ycbcr(0.5 + d[0], 0.5 + d[1], 0.5 + d[2]);
			const angle = ((Math.atan2(cr, cb) * 180) / Math.PI + 360) % 360;
			expect(Math.abs(((angle - target.angle + 540) % 360) - 180)).toBeLessThan(1e-6);
		}
	});
});

describe("free-point curves", () => {
	test("the identity returns x", () => {
		const f = monotoneCurve(parsePoints(IDENTITY_CURVE));
		for (let x = 0; x <= 1; x += 0.05) expect(close(f(x), x, 1e-12)).toBe(true);
		expect(isIdentityCurve("")).toBe(true);
		expect(isIdentityCurve("0,0;0.5,0.5;1,1")).toBe(true);
		expect(isIdentityCurve("0,0;0.5,0.6;1,1")).toBe(false);
	});
	test("the curve passes through every point and never overshoots between two", () => {
		const pts = parsePoints("0,0.05;0.2,0.1;0.45,0.7;0.6,0.72;1,0.9");
		const f = monotoneCurve(pts);
		for (const [x, y] of pts) expect(close(f(x), y, 1e-12)).toBe(true);
		for (let i = 0; i < pts.length - 1; i++) {
			const lo = Math.min(pts[i][1], pts[i + 1][1]);
			const hi = Math.max(pts[i][1], pts[i + 1][1]);
			for (let k = 1; k < 50; k++) {
				const x = pts[i][0] + ((pts[i + 1][0] - pts[i][0]) * k) / 50;
				const y = f(x);
				expect(y >= lo - 1e-12 && y <= hi + 1e-12).toBe(true);
			}
		}
	});
	test("flat beyond the ends; values clamped to 0…1", () => {
		const f = monotoneCurve(parsePoints("0.2,0.3;0.8,0.6"));
		expect(f(0)).toBe(0.3);
		expect(f(1)).toBe(0.6);
		expect(parsePoints("0,-1;1,2")).toEqual([[0, 0], [1, 1]]);
	});
	test("text round trip; more than 16 points are refused", () => {
		const pts = parsePoints("0,0;0.25,0.3;0.5,0.55;1,1");
		expect(parsePoints(formatPoints(pts))).toEqual(pts);
		let list = parsePoints(IDENTITY_CURVE);
		for (let i = 1; i < 30; i++) list = addPoint(list, [i / 31, 0.5]) ?? list;
		expect(list.length).toBe(MAX_CURVE_POINTS);
		expect(addPoint(list, [0.999, 0.5])).toBeNull();
		const many = Array.from({ length: 20 }, (_, i) => `${i / 19},${i / 19}`).join(";");
		expect(parsePoints(many).length).toBe(MAX_CURVE_POINTS);
	});
});

describe("curves strip (16-bit in 8-bit texels)", () => {
	test("pack and unpack keep 1/65535", () => {
		for (let v = 0; v <= 1; v += 0.0137) {
			const [hi, lo] = pack16(v);
			expect(Math.abs(unpack16(hi, lo) - v)).toBeLessThanOrEqual(0.5 / 65535 + 1e-12);
		}
	});
	test("an identity strip decodes to x at its 256 columns", () => {
		const row = decodeStripRow(buildCurvesStrip([IDENTITY_CURVE]), 0);
		for (let i = 0; i < STRIP_WIDTH; i++) expect(Math.abs(row[i] - i / 255)).toBeLessThanOrEqual(1 / 65535);
		expect(Math.abs(sampleRow(row, 0.3) - 0.3)).toBeLessThanOrEqual(1 / 65535);
	});
	test("a curve through its points survives the strip", () => {
		const text = "0,0;0.25,0.4;0.75,0.8;1,1";
		const row = decodeStripRow(buildCurvesStrip([text]), 0);
		const f = monotoneCurve(parsePoints(text));
		for (const x of [0.25, 0.75, 0.1, 0.5, 0.93]) expect(Math.abs(sampleRow(row, x) - f(x))).toBeLessThan(2e-4);
		expect(Math.abs(sampleRow(row, 0.25) - 0.4)).toBeLessThan(2e-4);
	});
	test("the id changes when and only when a curve changes", () => {
		expect(curvesTextureId({})).toBeNull();
		const a = curvesTextureId({ curveM: "0,0;0.5,0.6;1,1" });
		const b = curvesTextureId({ curveM: "0,0;0.5,0.6;1,1", gainM: 2 });
		const c = curvesTextureId({ curveM: "0,0;0.5,0.61;1,1" });
		expect(a).not.toBeNull();
		expect(a).toBe(b);
		expect(a).not.toBe(c);
	});
	test("the JS mirror applies the master curve", () => {
		const out = gradeColor([0.5, 0.5, 0.5], { curveM: "0,0;0.5,0.6;1,1" });
		for (const v of out) expect(Math.abs(v - 0.6)).toBeLessThan(2e-4);
	});
});

describe("tetrahedral LUT", () => {
	const fn = (r: number, g: number, b: number): RGB => [Math.min(1, r * 0.9 + 0.05), g * g, 1 - b];
	const cube = buildCube(fn, 17);
	const lut = { size: 17, pixels: cubeToStrip(cube) };
	test("the corners are the cube's corners", () => {
		for (const c of grid(2)) {
			const out = sampleTetrahedral(lut, c);
			const want = fn(c[0], c[1], c[2]).map((v) => Math.round(v * 255) / 255);
			for (let i = 0; i < 3; i++) expect(close(out[i], want[i], 1e-9)).toBe(true);
		}
	});
	test("an identity LUT gives back the colour within one code value", () => {
		const id = { size: 33, pixels: cubeToStrip(buildCube((r, g, b) => [r, g, b], 33)) };
		for (const c of grid(9)) {
			const out = sampleTetrahedral(id, [c[0] * 0.97 + 0.01, c[1] * 0.93 + 0.02, c[2]]);
			expect(Math.abs(out[0] - (c[0] * 0.97 + 0.01))).toBeLessThanOrEqual(1 / 255);
		}
	});
});
