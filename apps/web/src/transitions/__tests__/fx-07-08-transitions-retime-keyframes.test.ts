import { beforeAll, describe, expect, test } from "bun:test";
import { installOpenCutWasm } from "@/commands/__tests__/wasm-setup";
import { buildCurve } from "@/retime/curve";
import { getSourceTimeAtClipTime } from "@/retime/resolve";
import type { RetimeConfig, SceneTracks, TimelineTrack } from "@/timeline";
import type { MediaAsset } from "@/media/types";
import { VideoNode } from "@/services/renderer/nodes/video-node";
import type { ElementAnimations } from "@/animation/types";
import { mediaTime } from "@/wasm";
import { effectsRegistry, registerDefaultEffects } from "@/effects";
import { RootNode } from "@/services/renderer/nodes/root-node";
import { LayerTransitionNode } from "@/services/renderer/nodes/layer-transition-node";
import type { CanvasRenderer } from "@/services/renderer/canvas-renderer";
import { resolveRenderTree, videoSourceSeconds } from "@/services/renderer/resolve";
import { buildScene } from "@/services/renderer/scene-builder";
import { cloneIncoming, cloneOutgoing } from "../scene";
import { sideSourceTime } from "../layer";

let T = 120_000;
const sec = (n: number) => Math.round(n * T);

beforeAll(async () => {
	await installOpenCutWasm();
	registerDefaultEffects();
	T = (await import("@/wasm")).TICKS_PER_SECOND;
});

function makeCurveRetime(preset: "flashIn" | "hero" | "custom"): RetimeConfig {
	const curve = buildCurve(preset);
	return { mode: "curve", rate: 1, curve };
}

function makeVideoNode(overrides: Partial<VideoNode["params"]> = {}): VideoNode {
	return new VideoNode({
		mediaId: "m-in",
		url: "blob:m-in",
		file: new File(["x"], "in.mp4", { type: "video/mp4" }),
		timeOffset: sec(3),
		duration: sec(4),
		trimStart: sec(2),
		trimEnd: sec(4),
		transform: { position: { x: 0, y: 0 }, scaleX: 1, scaleY: 1, rotate: 0 },
		opacity: 1,
		...overrides,
	});
}

describe("FX-07: preserve source time through speed-ramped transitions", () => {
	test.each([
		["Flash In", makeCurveRetime("flashIn")],
		["Hero", makeCurveRetime("hero")],
		["Flat 1x", { mode: "constant", rate: 1 } as RetimeConfig],
	])("%s: incoming clip maps the cut to 240,000 ticks (2.000000 s) and matches original curve after the cut", (_label, retime) => {
		const incomingOriginal = makeVideoNode({ retime });
		const half = sec(0.5); // 1-second transition
		const cloned = cloneIncoming(incomingOriginal, half, null) as VideoNode;
		expect(cloned).toBeInstanceOf(VideoNode);

		// At the cut (t = 3.0 s => clipTime on cloned = 0.5 s)
		const atCutSeconds = videoSourceSeconds(cloned.params, sec(3) - cloned.params.timeOffset);
		expect(Math.abs(Math.round(atCutSeconds * T) - 240_000)).toBeLessThanOrEqual(1);

		// At cut + 0.5 s: matches original clip's authored curve exactly
		const origAtPlusHalf = videoSourceSeconds(incomingOriginal.params, sec(0.5));
		const clonedAtPlusHalf = videoSourceSeconds(cloned.params, sec(3.5) - cloned.params.timeOffset);
		expect(Math.abs(Math.round(clonedAtPlusHalf * T) - Math.round(origAtPlusHalf * T))).toBeLessThanOrEqual(1);

		if (retime.mode === "curve" && retime.curve?.preset === "flashIn") {
			// Audit acceptance value: Flash In at cut + 0.5 s = 4.111217 s
			expect(clonedAtPlusHalf).toBeCloseTo(4.111217, 4);
		}

		// Transition exit continuity: last mixed frame (t = 3.5s - 1 frame) -> next unmixed frame (t = 3.5s)
		const frameTicks = sec(1 / 30);
		const lastMixed = videoSourceSeconds(cloned.params, sec(3.5) - frameTicks - cloned.params.timeOffset);
		const firstUnmixed = videoSourceSeconds(incomingOriginal.params, sec(3.5) - incomingOriginal.params.timeOffset);
		const prevOriginal = videoSourceSeconds(incomingOriginal.params, sec(3.5) - frameTicks - incomingOriginal.params.timeOffset);
		expect(lastMixed).toBeCloseTo(prevOriginal, 5);
		expect(firstUnmixed).toBeGreaterThan(lastMixed);
	});

	test("paired adjustment-layer transition uses the same authored speed-ramp mapper", () => {
		const retime = makeCurveRetime("flashIn");
		const clip = {
			startTime: sec(3),
			duration: sec(4),
			trimStart: sec(2),
			trimEnd: sec(4),
			retime,
		};
		const window = { start: sec(2.5), end: sec(3.5), cut: sec(3) };

		const atCut = sideSourceTime({ clip, window, side: "B", time: sec(3) });
		expect(atCut).not.toBeNull();
		expect(Math.abs((atCut ?? 0) - 240_000)).toBeLessThanOrEqual(1);

		const atPlusHalf = sideSourceTime({ clip, window, side: "B", time: sec(3.499) });
		const expected =
			sec(2) + getSourceTimeAtClipTime({ clipTime: sec(0.499), retime, duration: sec(4) });
		expect(Math.abs((atPlusHalf ?? 0) - expected)).toBeLessThanOrEqual(1);
	});

	test("trims with no handles clamp cleanly (no negative seeks) and 120 fps last frame is preserved", () => {
		// Incoming with trimStart = 0 (no head handle)
		const noHead = makeVideoNode({ trimStart: 0, retime: makeCurveRetime("flashIn") });
		const clonedIn = cloneIncoming(noHead, sec(0.5), null) as VideoNode;
		const preRoll = videoSourceSeconds(clonedIn.params, 0); // 0.5 s before cut
		expect(preRoll).toBe(0);

		// 120 fps outgoing clip with trimEnd = 0 (no tail handle)
		const fps120 = makeVideoNode({
			timeOffset: 0,
			duration: sec(1),
			trimStart: 0,
			trimEnd: 0,
			sourceFps: 120,
		});
		const clonedOut = cloneOutgoing(fps120, sec(0.5)) as VideoNode;
		const frame119Ticks = Math.round((119 / 120) * T);
		const atFrame119 = videoSourceSeconds(clonedOut.params, frame119Ticks);
		expect(Math.round(atFrame119 * T)).toBe(frame119Ticks);
		// Past end holds frame 119 rather than jumping backwards to frame 118
		const pastEnd = videoSourceSeconds(clonedOut.params, sec(1.2));
		expect(Math.round(pastEnd * T)).toBe(frame119Ticks);
	});
});

describe("FX-08: anchor transform, opacity, and effect keyframes to authored clip time", () => {
	function makeFakeRenderer(frameCanvas?: OffscreenCanvas): CanvasRenderer {
		const canvas = frameCanvas ?? ({ width: 100, height: 100 } as unknown as OffscreenCanvas);
		return {
			width: 1920,
			height: 1080,
			fps: { numerator: 30, denominator: 1 },
			videoCache: {
				getFrameAt: async () => ({ canvas, timestamp: 0, duration: 1 / 30 }),
				shownFrame: () => ({ canvas, timestamp: 0, duration: 1 / 30 }),
			},
		} as unknown as CanvasRenderer;
	}

	test("keyframed X (0 -> 200 over first second), opacity, and effect key at +0.25 s stay anchored to authored cut time across dissolve lengths", async () => {
		const fxType = "test.fx08.anchored";
		const registeredHere = !effectsRegistry.has(fxType);
		if (registeredHere) {
			effectsRegistry.register({
				key: fxType,
				definition: {
					type: fxType,
					name: "FX08 Anchored",
					keywords: ["test"],
					params: [{ key: "amount", label: "Amount", type: "number", default: 0, min: 0, max: 100, step: 1 }],
					renderer: {
						passes: [],
						buildPasses: ({ effectParams }) => [
							{ shader: "gaussian-blur", uniforms: { u_params: [Number(effectParams.amount ?? 0)] } },
						],
					},
				},
			});
		}
		try {

		const animations: ElementAnimations = {
			"transform.positionX": {
				keys: [
					{ id: "k1", time: mediaTime({ ticks: 0 }), value: 0, segmentToNext: "linear", tangentMode: "auto" },
					{ id: "k2", time: mediaTime({ ticks: sec(1) }), value: 200, segmentToNext: "linear", tangentMode: "auto" },
				],
			},
			opacity: {
				keys: [
					{ id: "o1", time: mediaTime({ ticks: 0 }), value: 0.2, segmentToNext: "linear", tangentMode: "auto" },
					{ id: "o2", time: mediaTime({ ticks: sec(1) }), value: 1.0, segmentToNext: "linear", tangentMode: "auto" },
				],
			},
			"effects.fx1.params.amount": {
				keys: [
					{ id: "e1", time: mediaTime({ ticks: 0 }), value: 0, segmentToNext: "linear", tangentMode: "auto" },
					{ id: "e2", time: mediaTime({ ticks: sec(0.25) }), value: 100, segmentToNext: "linear", tangentMode: "auto" },
				],
			},
		};

		const baseVideo = makeVideoNode({
			timeOffset: sec(3),
			duration: sec(4),
			trimStart: sec(2),
			animations,
			effects: [{ id: "fx1", type: fxType, enabled: true, params: { amount: 0 } }],
		});
		const renderer = makeFakeRenderer();

		for (const dissolveSeconds of [0.5, 1.0, 2.0]) {
			const cloned = cloneIncoming(baseVideo, sec(dissolveSeconds / 2), null) as VideoNode;
			const root = new RootNode({ duration: sec(10) });
			root.add(cloned);

			// Pre-roll holds opening keyframe (X = 0, opacity = 0.2, effect = 0)
			await resolveRenderTree({ node: root, renderer, time: sec(3 - dissolveSeconds / 4) });
			expect(cloned.resolved?.transform.position.x).toBeCloseTo(0, 4);
			expect(cloned.resolved?.opacity).toBeCloseTo(0.2, 4);
			expect((cloned.resolved?.effectPasses[0]?.[0]?.uniforms.u_params as number[])?.[0]).toBeCloseTo(0, 4);

			// At cut (t = 3.0 s): X = 0
			await resolveRenderTree({ node: root, renderer, time: sec(3) });
			expect(cloned.resolved?.transform.position.x).toBeCloseTo(0, 4);
			expect(cloned.resolved?.opacity).toBeCloseTo(0.2, 4);

			// Effect keyed at +0.25 s stays at +0.25 s regardless of dissolve length
			await resolveRenderTree({ node: root, renderer, time: sec(3.25) });
			expect((cloned.resolved?.effectPasses[0]?.[0]?.uniforms.u_params as number[])?.[0]).toBeCloseTo(100, 4);

			// At cut + 0.5 s: X = 100, opacity = 0.6
			await resolveRenderTree({ node: root, renderer, time: sec(3.5) });
			expect(cloned.resolved?.transform.position.x).toBeCloseTo(100, 4);
			expect(cloned.resolved?.opacity).toBeCloseTo(0.6, 4);

			// At cut + 1.0 s: X = 200, opacity = 1.0
			await resolveRenderTree({ node: root, renderer, time: sec(4) });
			expect(cloned.resolved?.transform.position.x).toBeCloseTo(200, 4);
			expect(cloned.resolved?.opacity).toBeCloseTo(1.0, 4);
		}
		} finally {
			if (registeredHere) effectsRegistry.unregister(fxType);
		}
	});

	test("nested adjustment-layer transition preserves authored keyframes on extended incoming clips", async () => {
		const animations: ElementAnimations = {
			"transform.positionX": {
				keys: [
					{ id: "k1", time: mediaTime({ ticks: 0 }), value: 0, segmentToNext: "linear", tangentMode: "auto" },
					{ id: "k2", time: mediaTime({ ticks: sec(1) }), value: 200, segmentToNext: "linear", tangentMode: "auto" },
				],
			},
		};
		const clipA = {
			id: "a",
			type: "video",
			name: "a",
			mediaId: "mA",
			startTime: 0,
			duration: sec(3),
			trimStart: 0,
			trimEnd: sec(2),
			params: {},
		};
		const clipB = {
			id: "b",
			type: "video",
			name: "b",
			mediaId: "mB",
			startTime: sec(3),
			duration: sec(3),
			trimStart: sec(1),
			trimEnd: sec(1),
			params: {},
			animations,
		};
		const fxLayer = {
			id: "fx1",
			type: "effect",
			name: "Dissolve",
			effectType: "studio.color",
			startTime: sec(2.5),
			duration: sec(1),
			trimStart: 0,
			trimEnd: 0,
			params: {},
			transition: { id: "tr1", type: "studio.transition.dissolve", params: {} },
		};
		const tracks = {
			main: { id: "main", type: "video", name: "Main", elements: [clipA, clipB], muted: false, hidden: false },
			overlay: [{ id: "fx", type: "effect", name: "FX", elements: [fxLayer], hidden: false }],
			audio: [],
		} as unknown as SceneTracks;
		const assets: MediaAsset[] = [
			{ id: "mA", name: "a", type: "video", file: new File(["a"], "a.mp4"), url: "blob:a", duration: 10 },
			{ id: "mB", name: "b", type: "video", file: new File(["b"], "b.mp4"), url: "blob:b", duration: 10 },
		] as unknown as MediaAsset[];

		const root = buildScene({
			tracks,
			mediaAssets: assets,
			duration: sec(6),
			canvasSize: { width: 1920, height: 1080 },
			background: { type: "color", color: "#000000" },
			isPreview: true,
		});
		const ltNode = root.children.find((n) => n instanceof LayerTransitionNode) as LayerTransitionNode;
		expect(ltNode).toBeDefined();

		const renderer = makeFakeRenderer();
		// At cut (3.0 s), side B's incoming VideoNode must resolve X = 0 (not shifted by 0.5 s!)
		await resolveRenderTree({ node: root, renderer, time: sec(3) });
		const sideB = ltNode.sides?.[1];
		const bNode = sideB?.children.find((n) => n instanceof VideoNode) as VideoNode;
		expect(bNode.resolved?.transform.position.x).toBeCloseTo(0, 4);

		// At cut + 0.25 s, X = 50
		await resolveRenderTree({ node: root, renderer, time: sec(3.25) });
		expect(bNode.resolved?.transform.position.x).toBeCloseTo(50, 4);
	});
});
