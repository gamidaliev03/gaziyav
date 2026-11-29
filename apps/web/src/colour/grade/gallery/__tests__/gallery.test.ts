import { describe, expect, test } from "bun:test";
import { gradeColor, type RGB, sampleTetrahedral } from "@/colour/grade/math";
import { cubeToStrip, encodeCube, decodeCube, formatCube, parseCube, buildCube } from "@/effects/luts/cube";
import { bakeGrade, cdlLosses, cdlToNodeParams, formatCdl, gradeFunction, isSpatialNode, nodeToCdl, parseCdl } from "../exchange";
import { colorEffectColor, curve5 } from "../mirror";

const grid = (n: number): RGB[] => {
	const out: RGB[] = [];
	for (let r = 0; r < n; r++) for (let g = 0; g < n; g++) for (let b = 0; b < n; b++) out.push([r / (n - 1), g / (n - 1), b / (n - 1)]);
	return out;
};
const maxDiff = (a: RGB, b: RGB) => Math.max(...a.map((v, i) => Math.abs(v - b[i])));

describe(".cube out", () => {
	test("formatCube → parseCube returns the cube within 1e-5", () => {
		const src = buildCube((r, g, b) => [r * 0.9 + 0.05, g ** 1.3, Math.min(1, b * 1.1)]);
		const back = parseCube(formatCube(src, 'a "test" look'));
		expect(back.size).toBe(src.size);
		let worst = 0;
		for (let i = 0; i < src.data.length; i++) worst = Math.max(worst, Math.abs(src.data[i] - back.data[i]));
		expect(worst).toBeLessThan(1e-5);
	});
	test("the file says its size and title, red fastest", () => {
		const text = formatCube(buildCube((r, g, b) => [r, g, b], 2), "Clip 1");
		const lines = text.trim().split("\n");
		expect(lines[0]).toBe('TITLE "Clip 1"');
		expect(lines[1]).toBe("LUT_3D_SIZE 2");
		expect(lines[4]).toBe("0.000000 0.000000 0.000000");
		expect(lines[5]).toBe("1.000000 0.000000 0.000000");
		expect(lines.length).toBe(4 + 8);
	});
	test("a neutral grade bakes the identity", () => {
		const { cube, skipped, vignette } = bakeGrade({ color: {}, nodes: [{}] }, 9);
		expect(skipped).toBe(0);
		expect(vignette).toBe(false);
		let worst = 0;
		for (let b = 0, i = 0; b < 9; b++) for (let g = 0; g < 9; g++) for (let r = 0; r < 9; r++, i += 3) worst = Math.max(worst, maxDiff([cube.data[i], cube.data[i + 1], cube.data[i + 2]], [r / 8, g / 8, b / 8]));
		expect(worst).toBeLessThan(1e-6);
	});
	test("a node with a qualifier or windows is left out and counted; a vignette is said", () => {
		expect(isSpatialNode({ qOn: true })).toBe(true);
		expect(isSpatialNode({ windows: "[]" })).toBe(false);
		const out = bakeGrade({ color: { vignette: 30 }, nodes: [{ gainM: 1.2 }, { qOn: true, gainM: 3 }, { windows: '[{"type":"ellipse"}]' }] }, 5);
		expect(out.skipped).toBe(2);
		expect(out.vignette).toBe(true);
	});
	test("baked, stored as the app stores an imported LUT (8-bit 33³), and read back tetrahedrally: the grade within 4 code values (3 of them where a channel clips)", () => {
		const grade = { color: { exposure: 0.3, saturation: 15, temperature: 20 }, nodes: [{ gainR: 1.15, gammaM: 0.9, liftB: 0.03, saturation: 1.2, curveM: "0,0;0.5,0.56;1,1" }] };
		const { fn } = gradeFunction(grade);
		const stored = decodeCube(encodeCube(bakeGrade(grade).cube));
		if (!stored) throw new Error("the stored cube does not decode");
		const lut = { size: stored.size, pixels: cubeToStrip(stored) };
		let worst = 0;
		for (const c of grid(11)) worst = Math.max(worst, maxDiff(sampleTetrahedral(lut, c), fn(c)));
		expect(worst * 255).toBeLessThan(4);
	});
	test("a hue turn pushes colours out of gamut: exact on the lattice, close on average, the clip's corner rounded off", () => {
		const grade = { color: null, nodes: [{ contrast: 1.1, hue: 12 }] };
		const { fn } = gradeFunction(grade);
		const stored = decodeCube(encodeCube(bakeGrade(grade).cube));
		if (!stored) throw new Error("the stored cube does not decode");
		const lut = { size: stored.size, pixels: cubeToStrip(stored) };
		for (const c of grid(9)) expect(maxDiff(sampleTetrahedral(lut, c), fn(c)) * 255).toBeLessThanOrEqual(0.5 + 1e-6);
		const errors = grid(21).map((c) => maxDiff(sampleTetrahedral(lut, c), fn(c)) * 255);
		expect(errors.reduce((a, v) => a + v, 0) / errors.length).toBeLessThan(0.6);
		// (the worst point, where a channel clips between two lattice points, is about 18 code values: any 33³ LUT)
		// …and a node holding that LUT at full strength gives the same colours
		for (const c of grid(5)) expect(maxDiff(gradeColor(c, {}, lut), sampleTetrahedral(lut, c))).toBeLessThan(1e-9);
	});
	test("a LUT's corners come back exactly", () => {
		const cube = buildCube((r, g, b) => [1 - r, g * 0.5, b]);
		const lut = { size: cube.size, pixels: cubeToStrip(cube) };
		for (const c of grid(2)) expect(maxDiff(sampleTetrahedral(lut, c), [Math.round((1 - c[0]) * 255) / 255, Math.round(c[1] * 0.5 * 255) / 255, c[2]])).toBeLessThan(1e-9);
	});
});

describe("Color effect mirror", () => {
	test("at its defaults it changes nothing", () => {
		for (const c of grid(7)) expect(maxDiff(colorEffectColor(c, {}), c)).toBeLessThan(1e-9);
	});
	test("exposure +1 is one stop in linear light", () => {
		const [r] = colorEffectColor([0.5, 0.5, 0.5], { exposure: 1 });
		expect(r).toBeCloseTo(0.5 * 2 ** (1 / 2.2), 9);
	});
	test("its five-point curve passes through its points", () => {
		const ys = [0.05, 0.3, 0.55, 0.8, 0.95];
		for (const [i, x] of [0, 0.25, 0.5, 0.75, 1].entries()) expect(curve5(x, ys)).toBeCloseTo(ys[i], 9);
		expect(colorEffectColor([0.5, 0.5, 0.5], { curveM2: 60 })[0]).toBeCloseTo(0.6, 9);
	});
	test("a hue range pushes only its colours: grey stays grey", () => {
		expect(maxDiff(colorEffectColor([0.4, 0.4, 0.4], { hslS_red: 100, hslH_blue: 100 }), [0.4, 0.4, 0.4])).toBeLessThan(1e-6);
		const red = colorEffectColor([0.8, 0.2, 0.2], { hslS_red: -100 });
		expect(red[0] - red[1]).toBeLessThan(0.6 * 0.5);
	});
});

describe("ASC CDL", () => {
	const node = { gainR: 1.2, gainG: 0.95, gainB: 1.05, gainM: 1.1, offsetR: 0.02, offsetB: -0.01, liftM: 0.03, gammaG: 1.1, gammaM: 0.95, saturation: 1.15, temperature: 10, tint: -5 };
	test("node → CDL → .cdl → CDL → node → CDL: the same ten numbers", () => {
		const first = nodeToCdl(node, "shot_1");
		const parsed = parseCdl(formatCdl(first, "Clip & 1"))[0];
		const again = nodeToCdl(cdlToNodeParams(parsed), "shot_1");
		expect(parsed.id).toBe("shot_1");
		for (const k of ["slope", "offset", "power"] as const) for (let i = 0; i < 3; i++) expect(again[k][i]).toBeCloseTo(first[k][i], 5);
		expect(again.saturation).toBeCloseTo(first.saturation, 6);
	});
	test("the imported node grades every colour as the node it came from", () => {
		const back = cdlToNodeParams(parseCdl(formatCdl(nodeToCdl(node)))[0]);
		for (const c of grid(9)) expect(maxDiff(gradeColor(c, back), gradeColor(c, node))).toBeLessThan(2e-6);
	});
	test("CDL maths: out = (in × slope + offset) ^ power, then saturation", () => {
		const cdl = { id: "", slope: [1.2, 1, 0.9] as RGB, offset: [0.05, 0, -0.02] as RGB, power: [1, 1.2, 0.8] as RGB, saturation: 1 };
		const p = cdlToNodeParams(cdl);
		const c: RGB = [0.4, 0.5, 0.6];
		const want = c.map((v, i) => (v * cdl.slope[i] + cdl.offset[i]) ** cdl.power[i]) as RGB;
		expect(maxDiff(gradeColor(c, p), want)).toBeLessThan(1e-9);
	});
	test("reads .cc and namespaced files; an empty file is refused", () => {
		const cc = `<ColorCorrection id="A"><SOPNode><Slope>1.1 1 1</Slope><Offset>0 0 0</Offset><Power>1 1 1</Power></SOPNode><SATNode><Saturation>0.9</Saturation></SATNode></ColorCorrection>`;
		const [a] = parseCdl(cc);
		expect(a.slope[0]).toBeCloseTo(1.1, 9);
		expect(a.saturation).toBeCloseTo(0.9, 9);
		const ns = `<cdl:ColorCorrection id="B"><cdl:SOPNode><cdl:Slope>2 2 2</cdl:Slope></cdl:SOPNode></cdl:ColorCorrection>`;
		const [b] = parseCdl(ns);
		expect(b.slope).toEqual([2, 2, 2]);
		expect(b.power).toEqual([1, 1, 1]);
		expect(() => parseCdl("<xml/>")).toThrow();
	});
	test("says what a CDL cannot hold", () => {
		expect(cdlLosses({ gainR: 1.3 })).toEqual([]);
		expect(cdlLosses({ contrast: 1.2, curveM: "0,0;0.5,0.6;1,1" })).toEqual(["contrast", "curves"]);
	});
});
