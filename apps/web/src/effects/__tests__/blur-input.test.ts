import { beforeAll, expect, test } from "bun:test";
import type { ParamValue } from "@/params";
import { installOpenCutWasm } from "@/commands/__tests__/wasm-setup";

beforeAll(async () => { await installOpenCutWasm(); });

test("legacy and AI blur settings never send non-finite or out-of-domain gaussian uniforms", async () => {
	const { blurEffectDefinition } = await import("@/effects/definitions/blur");
	const { resolveEffectPasses } = await import("@/effects");
	const resolve = (intensity: ParamValue) => resolveEffectPasses({
		definition: blurEffectDefinition, effectParams: { intensity }, width: 1920, height: 1080,
	});
	const defaults = resolve(15);
	expect(defaults).toHaveLength(2);
	for (const invalid of ["not numeric", "Infinity", Number.NaN, Number.POSITIVE_INFINITY] as const) {
		const passes = resolve(invalid);
		expect(passes, String(invalid)).toEqual(defaults);
		for (const pass of passes) {
			expect(Object.values(pass.uniforms).flat().every(n => Number.isFinite(Math.fround(n)))).toBe(true);
		}
	}
	expect(resolve(Number.MAX_VALUE)).toEqual(resolve(100));
	expect(resolve(-100)).toEqual(resolve(0));
	expect(resolve("35.5")).toEqual(resolve(35.5));
});
