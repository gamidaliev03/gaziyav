import { describe, expect, test } from "bun:test";
import { COLOR_EFFECT_TYPE, colorEffect } from "@/effects/definitions/studio/color";
import { CHROMA_KEY_EFFECT_TYPE, clipEffectRows, lookName, withoutAdjustmentParams, withoutFilterParams } from "../clip-effect-list";

const defaults = Object.fromEntries(colorEffect.params.map((param) => [param.key, param.default]));
const color = (params: Record<string, string | number | boolean>) => ({ id: "c1", type: COLOR_EFFECT_TYPE, enabled: true, params: { ...defaults, ...params } });
const glow = { id: "g1", type: "pro.fx.bloom", params: {}, enabled: true };
const chroma = { id: "k1", type: CHROMA_KEY_EFFECT_TYPE, params: {}, enabled: true };

describe("Applied effects list", () => {
	test("lists catalog effects, chroma key and colour adjustments in stack order", () => {
		const rows = clipEffectRows([glow, chroma, color({ exposure: 0.5 })]);
		expect(rows.map((row) => [row.kind, row.effect.id])).toEqual([["effect", "g1"], ["effect", "k1"], ["adjustment", "c1"]]);
	});

	test("a look on the colour effect is a filter row, named as in the Filters panel; an imported LUT by its file", () => {
		expect(clipEffectRows([color({ look: "clean" })])).toEqual([{ kind: "filter", effect: expect.objectContaining({ id: "c1" }), name: "Clean" }]);
		expect(lookName({ look: "custom", lutName: "Teal" })).toBe("Teal");
		expect(lookName({ look: "custom" })).toBe("Imported LUT");
	});

	test("a composite colour effect lists its adjustment and filter separately", () => {
		const graded = color({ look: "custom", lutData: "data", lutName: "LUT", lookIntensity: 40, vignette: 30, exposure: 0.5 });
		expect(clipEffectRows([graded, glow]).map((row) => row.kind)).toEqual(["adjustment", "filter", "effect"]);
		const withoutFilter = withoutFilterParams(graded.params);
		expect(withoutFilter).toMatchObject({ look: "none", lookIntensity: 100, exposure: 0.5, vignette: 30 });
		expect(withoutFilter).not.toHaveProperty("lutData");
		expect(withoutFilter).not.toHaveProperty("lutName");
		expect(withoutAdjustmentParams(graded.params)).toMatchObject({ look: "custom", lutData: "data", lutName: "LUT", lookIntensity: 40, exposure: 0, vignette: 0 });
	});
});
