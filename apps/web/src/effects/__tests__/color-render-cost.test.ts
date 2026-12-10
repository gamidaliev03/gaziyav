import { beforeAll, expect, test } from "bun:test";
import { installOpenCutWasm } from "@/commands/__tests__/wasm-setup";
import { getParamChannelLayout, type ParamValues } from "@/params";
import type { FrameItemDescriptor, TextureUploadDescriptor } from "@/services/renderer/compositor/types";

let effects: typeof import("@/effects");
let color: typeof import("@/effects/definitions/studio/color");
let animation: typeof import("@/animation");
let textures: typeof import("@/services/renderer/compositor/aux-textures");

beforeAll(async () => {
	await installOpenCutWasm();
	[effects, color, animation, textures] = await Promise.all([
		import("@/effects"),
		import("@/effects/definitions/studio/color"),
		import("@/animation"),
		import("@/services/renderer/compositor/aux-textures"),
	]);
});

function passes(effectParams: ParamValues, width = 1920, frame = 0) {
	return effects.resolveEffectPasses({
		definition: color.colorEffect, effectParams, width, height: 1080,
		time: { time: frame / 30, duration: 4, progress: frame / 120, frame },
	});
}

test("a LUT-only layer draws only the LUT pass and reuses its uniforms at different frame times and sizes", () => {
	const legacyParams = { look: "clean", lookIntensity: 73 };
	expect(passes({})).toEqual([]);
	const first = passes(legacyParams);
	expect(first).toHaveLength(1);
	expect(first[0]).toMatchObject({
		shader: "studio.color.look",
		uniforms: { u_params: [0, 0.73, 33, 1] },
		textures: ["lut:look:clean"],
	});
	expect(passes(legacyParams, 3840, 80)).toBe(first);
	expect(passes({ ...legacyParams, exposure: 0.2 }).map((pass) => pass.shader)).toEqual(["studio.color", "studio.color.look"]);
});

test("color edits and keyframes still produce exact passes while keys on other effects reuse the input", () => {
	const params = { look: "clean", exposure: 0 };
	const exposure = color.colorEffect.params.find((param) => param.key === "exposure")!;
	const propertyPath = animation.buildEffectParamPath({ effectId: "color", paramKey: exposure.key });
	const animations = animation.upsertPathKeyframe({
		animations: undefined, propertyPath, time: 0 as never, value: 0.4,
		channelLayout: getParamChannelLayout({ param: exposure }),
		coerceValue: ({ value }) => value,
	});
	const resolve = (effectId: string) => animation.resolveEffectParamsAtTime({ effectId, params, animations, localTime: 0 });
	expect(resolve("another-color")).toBe(params);
	expect(resolve("color")).toEqual({ ...params, exposure: 0.4 });
	expect((passes(resolve("color"))[0].uniforms.u_params as number[])[0]).toBe(0.4);
	expect(params.exposure).toBe(0);
});

test("repeated frames use the same imported LUT descriptor and its full-resolution strip", async () => {
	const { buildCube, encodeCube } = await import("@/effects/luts/cube");
	const { getLutStrip } = await import("@/effects/luts/looks");
	const data = encodeCube(buildCube((r, g, b) => [r * 0.8, g, b]));
	const params = { look: "custom", lutData: data };
	const pass = passes(params)[0];
	const id = pass.textures?.[0];
	expect(typeof id).toBe("string");
	if (typeof id !== "string") throw new Error("Expected LUT texture id");
	expect(id).toStartWith("lut:custom:");
	const render = () => {
		const items: FrameItemDescriptor[] = [{ type: "sceneEffect", effectPassGroups: [passes(params)] }];
		const uploads = new Map<string, TextureUploadDescriptor>();
		textures.collectAuxTextures({ items, textures: uploads });
		return uploads.get(id);
	};
	const first = render();
	expect(first).toMatchObject({ width: 1089, height: 33, contentHash: id });
	expect(render()).toBe(first);
	expect(getLutStrip(id)?.pixels.length).toBe(33 ** 3 * 4);
});
