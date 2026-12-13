import { beforeAll, describe, expect, test } from "bun:test";
import { installOpenCutWasm } from "@/commands/__tests__/wasm-setup";
import type { FrameRate } from "opencut-wasm";
import { effectsRegistry } from "@/effects";
import { EffectLayerNode } from "../nodes/effect-layer-node";
import { RootNode } from "../nodes/root-node";
import type { CanvasRenderer } from "../canvas-renderer";
import { buildFrameDescriptor } from "../compositor/frame-descriptor";
import { resolveRenderTree } from "../resolve";

let TICKS_PER_SECOND = 120_000;

const TEST_FX_ID = "test.fx06.exposure";

beforeAll(async () => {
	await installOpenCutWasm();
	TICKS_PER_SECOND = (await import("@/wasm")).TICKS_PER_SECOND;
	if (!effectsRegistry.has(TEST_FX_ID)) {
		effectsRegistry.register({
			key: TEST_FX_ID,
			definition: {
				type: TEST_FX_ID,
				name: "FX06 Test Exposure",
				keywords: ["test"],
				params: [{ key: "exposure", label: "Exposure", type: "number", default: 0, min: -4, max: 4, step: 0.1 }],
				renderer: {
					passes: [],
					buildPasses: ({ effectParams }) => [
						{
							shader: "gaussian-blur",
							uniforms: { u_params: [Number(effectParams.exposure ?? 0)] },
						},
					],
				},
			},
		});
	}
});

function fakeRenderer(fps: FrameRate): CanvasRenderer {
	return {
		width: 1920,
		height: 1080,
		fps,
		videoCache: {} as CanvasRenderer["videoCache"],
	} as unknown as CanvasRenderer;
}

describe("FX-06: adjacent adjustment layers use strict half-open intervals", () => {
	test("adjacent layers [0, 120000) and [120000, 240000) produce 1, 1, 1 active layers at 119999, 120000, 120001 and 0 at 240000", async () => {
		const root = new RootNode({ duration: 240_000 });
		const layerA = new EffectLayerNode({
			effectType: TEST_FX_ID,
			effectParams: { exposure: 1 },
			timeOffset: 0,
			duration: 120_000,
			elementId: "adj-a",
		});
		const layerB = new EffectLayerNode({
			effectType: TEST_FX_ID,
			effectParams: { exposure: -1 },
			timeOffset: 120_000,
			duration: 120_000,
			elementId: "adj-b",
		});
		root.add(layerA).add(layerB);

		const renderer = fakeRenderer({ numerator: 30, denominator: 1 });

		const inspectAt = async (tick: number) => {
			await resolveRenderTree({ node: root, renderer, time: tick, strict: true });
			const { frame } = await buildFrameDescriptor({ node: root, renderer, strict: true });
			const sceneEffects = frame.items.filter((i) => i.type === "sceneEffect");
			return {
				count: sceneEffects.length,
				exposures: sceneEffects.map((i) =>
					i.type === "sceneEffect" ? (i.effectPassGroups[0]?.[0]?.uniforms.u_params as number[])?.[0] : null,
				),
			};
		};

		expect(await inspectAt(119_999)).toEqual({ count: 1, exposures: [1] });
		expect(await inspectAt(120_000)).toEqual({ count: 1, exposures: [-1] });
		expect(await inspectAt(120_001)).toEqual({ count: 1, exposures: [-1] });
		expect(await inspectAt(240_000)).toEqual({ count: 0, exposures: [] });
	});

	test("frame-aligned cuts across 24, 25, 30, 60 and 30000/1001 fps activate exactly one layer at the cut and zero at the end", async () => {
		const rates: Array<{ fps: FrameRate; ticksPerFrame: number }> = [
			{ fps: { numerator: 24, denominator: 1 }, ticksPerFrame: 5_000 },
			{ fps: { numerator: 25, denominator: 1 }, ticksPerFrame: 4_800 },
			{ fps: { numerator: 30, denominator: 1 }, ticksPerFrame: 4_000 },
			{ fps: { numerator: 60, denominator: 1 }, ticksPerFrame: 2_000 },
			{ fps: { numerator: 30_000, denominator: 1_001 }, ticksPerFrame: 4_004 },
		];

		for (const { fps, ticksPerFrame } of rates) {
			const cut = 30 * ticksPerFrame;
			const total = 60 * ticksPerFrame;
			const root = new RootNode({ duration: total });
			const a = new EffectLayerNode({
				effectType: TEST_FX_ID,
				effectParams: { exposure: 1 },
				timeOffset: 0,
				duration: cut,
			});
			const b = new EffectLayerNode({
				effectType: TEST_FX_ID,
				effectParams: { exposure: -1 },
				timeOffset: cut,
				duration: total - cut,
			});
			root.add(a).add(b);
			const renderer = fakeRenderer(fps);

			await resolveRenderTree({ node: root, renderer, time: cut - 1, strict: true });
			expect(a.resolved).not.toBeNull();
			expect(b.resolved).toBeNull();

			await resolveRenderTree({ node: root, renderer, time: cut, strict: true });
			expect(a.resolved).toBeNull();
			expect(b.resolved).not.toBeNull();

			await resolveRenderTree({ node: root, renderer, time: total, strict: true });
			expect(a.resolved).toBeNull();
			expect(b.resolved).toBeNull();
		}
	});

	test("intentional overlap across distinct tracks remains active for both layers inside overlap", async () => {
		const root = new RootNode({ duration: 2 * TICKS_PER_SECOND });
		const track1Layer = new EffectLayerNode({
			effectType: TEST_FX_ID,
			effectParams: { exposure: 1 },
			timeOffset: 0,
			duration: 180_000,
		});
		const track2Layer = new EffectLayerNode({
			effectType: TEST_FX_ID,
			effectParams: { exposure: -0.5 },
			timeOffset: 60_000,
			duration: 180_000,
		});
		root.add(track1Layer).add(track2Layer);
		const renderer = fakeRenderer({ numerator: 30, denominator: 1 });

		await resolveRenderTree({ node: root, renderer, time: 120_000, strict: true });
		expect(track1Layer.resolved).not.toBeNull();
		expect(track2Layer.resolved).not.toBeNull();

		await resolveRenderTree({ node: root, renderer, time: 180_000, strict: true });
		expect(track1Layer.resolved).toBeNull();
		expect(track2Layer.resolved).not.toBeNull();
	});
});
