import { describe, expect, test } from "bun:test";
import { clipEffectRows } from "@/effects/clip-effect-list";
import { GRADE_EFFECT_TYPE, gradeEffect, isGradeNeutral, resetGrade } from "@/effects/definitions/studio/grade";
import { studioEffectDefinitions } from "@/effects/definitions/studio";

const passes = (effectParams: Record<string, string | number | boolean>) =>
	gradeEffect.renderer.buildPasses?.({ effectParams, width: 1920, height: 1080, time: { time: 0, duration: 1, progress: 0, frame: 7 } }) ?? [];

describe("studio.grade passes", () => {
	test("is registered and hidden", () => {
		expect(studioEffectDefinitions.some((d) => d.type === GRADE_EFFECT_TYPE && d.hidden)).toBe(true);
	});
	test("a default node makes no pass", () => {
		expect(isGradeNeutral({})).toBe(true);
		expect(passes({})).toEqual([]);
		expect(passes({ curveM: "0,0;1,1", lut: "none", mix: 100 })).toEqual([]);
		// a mix of 0 shows the input: nothing to do either
		expect(passes({ gainM: 2, mix: 0 })).toEqual([]);
	});
	test("one pass, at most 32 numbers and 2 textures, the frame for the dither", () => {
		const [p, ...rest] = passes({ gainM: 1.3, curveR: "0,0;0.5,0.6;1,1", lut: "clean" });
		expect(rest.length).toBe(0);
		expect(p.shader).toBe(GRADE_EFFECT_TYPE);
		expect((p.uniforms.u_params as number[]).length).toBeLessThanOrEqual(32);
		expect(p.uniforms.u_frame).toBe(7);
		expect((p.textures ?? []).length).toBeLessThanOrEqual(2);
		expect(p.textures?.[0].startsWith("grade:curves:")).toBe(true);
	});
	test("a LUT without curves keeps the LUT on aux1", () => {
		const [p] = passes({ lut: "clean" });
		expect(p.textures?.[0]).toBe("grade:none");
		expect(p.textures?.[1]).toBe("lut:look:clean");
	});
	test("reset gives back a neutral node and keeps its label", () => {
		const reset = resetGrade({ gainM: 3, label: "Skin" });
		expect(isGradeNeutral(reset)).toBe(true);
		expect(reset.label).toBe("Skin");
	});
	test("grade nodes are not listed in the clip's Effects list", () => {
		const rows = clipEffectRows([{ id: "n1", type: GRADE_EFFECT_TYPE, params: { gainM: 2 }, enabled: true }]);
		expect(rows.length).toBe(0);
	});
});
