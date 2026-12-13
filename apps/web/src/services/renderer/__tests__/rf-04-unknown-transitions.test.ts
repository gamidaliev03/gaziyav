import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { mediaTime } from "@/wasm";
import { registerDefaultEffects } from "@/effects/definitions";
import { PreviewRenderIssuesNotice } from "@/preview/components/render-issues-notice";
import type { CanvasRenderer } from "@/services/renderer/canvas-renderer";
import { buildFrameDescriptor } from "@/services/renderer/compositor/frame-descriptor";
import { IncompleteRenderError, type RenderIssue } from "@/services/renderer/compositor/types";
import { TransitionNode } from "@/services/renderer/nodes/transition-node";
import { PreviewFrameScheduler } from "@/services/renderer/preview-scheduler";
import { resolveRenderTree } from "@/services/renderer/resolve";
import { buildScene } from "@/services/renderer/scene-builder";
import type { MediaAsset } from "@/media/types";
import type { SceneTracks } from "@/timeline/types";
import type { LayerTransition, TimelineTransition } from "@/transitions/types";

const CLIP_DURATION = mediaTime({ ticks: 120_000 });
const CUT_TIME = 120_000;
const TOTAL_DURATION = mediaTime({ ticks: 240_000 });

function makeMedia(id: string): MediaAsset {
	return {
		id,
		name: `${id}.mp4`,
		type: "video",
		file: new File([new Uint8Array([0, 0, 0, 1])], `${id}.mp4`, { type: "video/mp4" }),
		url: `blob:${id}`,
		width: 64,
		height: 64,
		duration: 4,
		fps: 30,
	} as unknown as MediaAsset;
}

function makeRenderer(): CanvasRenderer {
	return {
		width: 64,
		height: 64,
		fps: { numerator: 30, denominator: 1 },
		videoCache: {
			getFrameAt: async () => ({ canvas: { width: 64, height: 64 }, timestamp: 0, duration: 1 / 30 }),
			shownFrame: () => null,
		},
	} as unknown as CanvasRenderer;
}

function makeTwoClipTracks({
	trackTransitions = [],
	overlayElements = [],
	hideClipB = false,
	hideMainTrack = false,
}: {
	trackTransitions?: TimelineTransition[];
	overlayElements?: Array<Record<string, unknown>>;
	hideClipB?: boolean;
	hideMainTrack?: boolean;
} = {}): SceneTracks {
	return {
		main: {
			id: "main-track",
			name: "Main",
			type: "video",
			muted: false,
			hidden: hideMainTrack,
			isMain: true,
			elements: [
				{
					id: "clip-a",
					type: "video",
					name: "A",
					mediaId: "media-a",
					startTime: mediaTime({ ticks: 0 }),
					duration: CLIP_DURATION,
					trimStart: mediaTime({ ticks: 0 }),
					trimEnd: mediaTime({ ticks: 0 }),
					params: {},
					effects: [],
				},
				{
					id: "clip-b",
					type: "video",
					name: "B",
					mediaId: "media-b",
					startTime: mediaTime({ ticks: CUT_TIME }),
					duration: CLIP_DURATION,
					trimStart: mediaTime({ ticks: 0 }),
					trimEnd: mediaTime({ ticks: 0 }),
					hidden: hideClipB,
					params: {},
					effects: [],
				},
			],
			transitions: trackTransitions,
		},
		overlay: overlayElements.map((el, idx) => ({
			id: `overlay-${idx}`,
			name: `Overlay ${idx}`,
			type: "video",
			muted: false,
			hidden: Boolean(el.__trackHidden),
			elements: [el],
		})),
		audio: [],
	} as unknown as SceneTracks;
}

describe("RF-04: unknown active transitions rejected in strict mode and diagnosed in preview", () => {
	test("Project -> buildScene -> strict rejects unknown active track transition, while preview warns without blacking out the cut", async () => {
		registerDefaultEffects();
		const media = [makeMedia("media-a"), makeMedia("media-b")];
		const tracks = makeTwoClipTracks({
			trackTransitions: [
				{
					id: "tr-missing-1",
					fromElementId: "clip-a",
					toElementId: "clip-b",
					type: "missing.transition.type",
					duration: 60_000,
					params: {},
				},
			],
		});

		const scene = buildScene({
			tracks,
			mediaAssets: media,
			duration: TOTAL_DURATION,
			canvasSize: { width: 64, height: 64 },
			background: { type: "color", color: "#000000" },
			isPreview: false,
		});

		// Diagnostic TransitionNode is preserved instead of silently dropped
		expect(scene.children.filter((c) => c instanceof TransitionNode).length).toBe(1);

		const renderer = makeRenderer();

		// Strict export at the cut rejects with typed missing-transition IncompleteRenderError
		let strictErr: unknown = null;
		try {
			await resolveRenderTree({ node: scene, renderer, time: CUT_TIME, strict: true });
		} catch (e) {
			strictErr = e;
		}
		expect(strictErr).toBeInstanceOf(IncompleteRenderError);
		expect((strictErr as IncompleteRenderError).issues).toMatchObject([
			{
				kind: "missing-transition",
				effectType: "missing.transition.type",
				effectId: "tr-missing-1",
				clipId: "clip-a",
			},
		]);

		// Outside the transition window, strict renders cleanly
		const outside = await resolveRenderTree({ node: scene, renderer, time: 0, strict: true });
		expect(outside.issues).toEqual([]);

		// Preview mode at the cut surfaces the issue AND keeps rendering the underlying clip (no blackout!)
		const previewScene = buildScene({
			tracks,
			mediaAssets: media,
			duration: TOTAL_DURATION,
			canvasSize: { width: 64, height: 64 },
			background: { type: "color", color: "#000000" },
			isPreview: true,
		});
		const previewResolved = await resolveRenderTree({
			node: previewScene,
			renderer,
			time: CUT_TIME,
			strict: false,
		});
		expect(previewResolved.issues).toMatchObject([
			{
				kind: "missing-transition",
				effectType: "missing.transition.type",
				effectId: "tr-missing-1",
				clipId: "clip-a",
			},
		]);
		const previewBuilt = await buildFrameDescriptor({ node: previewScene, renderer, strict: false });
		// Underlying clip B must still be rendered as a layer at the cut (not excluded!)
		const videoLayers = previewBuilt.frame.items.filter(
			(item) => item.type === "layer" && item.textureId.endsWith(":source"),
		);
		expect(videoLayers.length).toBe(1);

		// End-to-end preview notice check via PreviewFrameScheduler
		let surfacedIssues: RenderIssue[] = [];
		const fakePreviewRenderer = {
			lastFrameLate: null,
			lastFrameIssues: [] as RenderIssue[],
			lastFrameMissingLayers: [] as RenderIssue[],
			isCompositorBlocked: () => false,
			showsOwnFrame: () => true,
			async render({ node, time }: { node: any; time: number }) {
				const res = await resolveRenderTree({ node, renderer, time, strict: false });
				this.lastFrameIssues = res.issues;
				return true;
			},
		};
		const scheduler = new PreviewFrameScheduler({
			getRenderer: () => fakePreviewRenderer as any,
			getSnapshot: () => ({
				scene: previewScene,
				time: CUT_TIME,
				frame: 30,
				playing: false,
				scrubbing: false,
			}),
			onCompositorAvailable: () => () => {},
			onPresented: (_snap, { issues }) => {
				surfacedIssues = [...issues];
			},
		});
		scheduler.tickNow();
		await new Promise((r) => setTimeout(r, 15));
		scheduler.dispose();

		expect(surfacedIssues.length).toBe(1);
		expect(surfacedIssues[0].kind).toBe("missing-transition");
		const html = renderToStaticMarkup(PreviewRenderIssuesNotice({ issues: surfacedIssues }));
		expect(html).toContain('data-issue-kind="missing-transition"');
		expect(html).toContain("missing.transition.type");
	});

	test("unknown active adjustment-layer transition (standalone and nested under valid pair transition) rejects strict and warns preview without blackout", async () => {
		registerDefaultEffects();
		const media = [makeMedia("media-a"), makeMedia("media-b")];
		const unknownLayerTransition: LayerTransition = {
			id: "layer-tr-missing",
			type: "missing.layer.transition",
			params: {},
		};
		const tracks = makeTwoClipTracks({
			overlayElements: [
				{
					id: "adj-layer-unknown",
					type: "effect",
					name: "Unknown Transition Layer",
					effectType: "",
					startTime: mediaTime({ ticks: CUT_TIME - 30_000 }),
					duration: mediaTime({ ticks: 60_000 }),
					trimStart: mediaTime({ ticks: 0 }),
					trimEnd: mediaTime({ ticks: 0 }),
					params: {},
					transition: unknownLayerTransition,
				},
			],
		});

		const scene = buildScene({
			tracks,
			mediaAssets: media,
			duration: TOTAL_DURATION,
			canvasSize: { width: 64, height: 64 },
			background: { type: "color", color: "#000000" },
			isPreview: false,
		});
		const renderer = makeRenderer();

		// Strict rejects unknown layer transition
		let strictErr: unknown = null;
		try {
			await resolveRenderTree({ node: scene, renderer, time: CUT_TIME, strict: true });
		} catch (e) {
			strictErr = e;
		}
		expect(strictErr).toBeInstanceOf(IncompleteRenderError);
		expect((strictErr as IncompleteRenderError).issues).toMatchObject([
			{
				kind: "missing-transition",
				effectType: "missing.layer.transition",
				effectId: "layer-tr-missing",
				clipId: "adj-layer-unknown",
			},
		]);

		// Preview warns AND keeps live composite visible
		const previewRes = await resolveRenderTree({ node: scene, renderer, time: CUT_TIME, strict: false });
		expect(previewRes.issues[0]).toMatchObject({
			kind: "missing-transition",
			effectType: "missing.layer.transition",
			effectId: "layer-tr-missing",
			clipId: "adj-layer-unknown",
		});
		const previewBuilt = await buildFrameDescriptor({ node: scene, renderer, strict: false });
		expect(
			previewBuilt.frame.items.some((item) => item.type === "layer" && item.textureId.endsWith(":source")),
		).toBe(true);

		// Nested case: valid paired adjustment-layer transition above an unknown adjustment-layer transition
		const nestedTracks = makeTwoClipTracks({
			overlayElements: [
				{
					id: "adj-top-valid-pair",
					type: "effect",
					name: "Valid Dissolve Layer",
					effectType: "",
					startTime: mediaTime({ ticks: CUT_TIME - 30_000 }),
					duration: mediaTime({ ticks: 60_000 }),
					trimStart: mediaTime({ ticks: 0 }),
					trimEnd: mediaTime({ ticks: 0 }),
					params: {},
					transition: { id: "tr-valid-pair", type: "studio.transition.dissolve", params: {} },
				},
				{
					id: "adj-below-unknown",
					type: "effect",
					name: "Nested Unknown Layer Transition",
					effectType: "",
					startTime: mediaTime({ ticks: CUT_TIME - 40_000 }),
					duration: mediaTime({ ticks: 80_000 }),
					trimStart: mediaTime({ ticks: 0 }),
					trimEnd: mediaTime({ ticks: 0 }),
					params: {},
					transition: unknownLayerTransition,
				},
			],
		});
		const nestedScene = buildScene({
			tracks: nestedTracks,
			mediaAssets: media,
			duration: TOTAL_DURATION,
			canvasSize: { width: 64, height: 64 },
			background: { type: "color", color: "#000000" },
			isPreview: false,
		});
		let nestedErr: unknown = null;
		try {
			await resolveRenderTree({ node: nestedScene, renderer, time: CUT_TIME, strict: true });
		} catch (e) {
			nestedErr = e;
		}
		expect(nestedErr).toBeInstanceOf(IncompleteRenderError);
		expect((nestedErr as IncompleteRenderError).issues[0]).toMatchObject({
			kind: "missing-transition",
			effectType: "missing.layer.transition",
		});
	});

	test("controls: disabled/hidden/removed unknown transitions allow normal cuts, and valid transitions remain unaffected", async () => {
		registerDefaultEffects();
		const media = [makeMedia("media-a"), makeMedia("media-b")];
		const renderer = makeRenderer();

		// 1. Explicitly disabled unknown track transition
		const disabledTrackScene = buildScene({
			tracks: makeTwoClipTracks({
				trackTransitions: [
					{
						id: "tr-disabled",
						fromElementId: "clip-a",
						toElementId: "clip-b",
						type: "missing.transition.type",
						duration: 60_000,
						params: {},
						enabled: false,
					},
				],
			}),
			mediaAssets: media,
			duration: TOTAL_DURATION,
			canvasSize: { width: 64, height: 64 },
			background: { type: "color", color: "#000000" },
		});
		expect(disabledTrackScene.children.filter((c) => c instanceof TransitionNode).length).toBe(0);
		expect((await resolveRenderTree({ node: disabledTrackScene, renderer, time: CUT_TIME, strict: true })).issues).toEqual([]);

		// 2. Hidden clip adjacent to unknown transition
		const hiddenClipScene = buildScene({
			tracks: makeTwoClipTracks({
				hideClipB: true,
				trackTransitions: [
					{
						id: "tr-hidden-clip",
						fromElementId: "clip-a",
						toElementId: "clip-b",
						type: "missing.transition.type",
						duration: 60_000,
						params: {},
					},
				],
			}),
			mediaAssets: media,
			duration: TOTAL_DURATION,
			canvasSize: { width: 64, height: 64 },
			background: { type: "color", color: "#000000" },
		});
		expect((await resolveRenderTree({ node: hiddenClipScene, renderer, time: CUT_TIME, strict: true })).issues).toEqual([]);

		// 3. Disabled unknown adjustment-layer transition
		const disabledLayerScene = buildScene({
			tracks: makeTwoClipTracks({
				overlayElements: [
					{
						id: "adj-disabled",
						type: "effect",
						name: "Disabled Unknown Transition",
						effectType: "",
						startTime: mediaTime({ ticks: CUT_TIME - 30_000 }),
						duration: mediaTime({ ticks: 60_000 }),
						trimStart: mediaTime({ ticks: 0 }),
						trimEnd: mediaTime({ ticks: 0 }),
						params: {},
						transition: { id: "tr-layer-disabled", type: "missing.layer.transition", params: {}, enabled: false },
					},
				],
			}),
			mediaAssets: media,
			duration: TOTAL_DURATION,
			canvasSize: { width: 64, height: 64 },
			background: { type: "color", color: "#000000" },
		});
		expect((await resolveRenderTree({ node: disabledLayerScene, renderer, time: CUT_TIME, strict: true })).issues).toEqual([]);

		// 4. Hidden adjustment-layer element with unknown transition
		const hiddenLayerScene = buildScene({
			tracks: makeTwoClipTracks({
				overlayElements: [
					{
						id: "adj-hidden",
						type: "effect",
						name: "Hidden Unknown Transition",
						effectType: "",
						hidden: true,
						startTime: mediaTime({ ticks: CUT_TIME - 30_000 }),
						duration: mediaTime({ ticks: 60_000 }),
						trimStart: mediaTime({ ticks: 0 }),
						trimEnd: mediaTime({ ticks: 0 }),
						params: {},
						transition: { id: "tr-layer-hidden", type: "missing.layer.transition", params: {} },
					},
				],
			}),
			mediaAssets: media,
			duration: TOTAL_DURATION,
			canvasSize: { width: 64, height: 64 },
			background: { type: "color", color: "#000000" },
		});
		expect((await resolveRenderTree({ node: hiddenLayerScene, renderer, time: CUT_TIME, strict: true })).issues).toEqual([]);

		// 5. Valid registered transition still emits real TransitionNode and transition frame item
		const validScene = buildScene({
			tracks: makeTwoClipTracks({
				trackTransitions: [
					{
						id: "tr-valid",
						fromElementId: "clip-a",
						toElementId: "clip-b",
						type: "studio.transition.dissolve",
						duration: 60_000,
						params: {},
					},
				],
			}),
			mediaAssets: media,
			duration: TOTAL_DURATION,
			canvasSize: { width: 64, height: 64 },
			background: { type: "color", color: "#000000" },
		});
		expect((await resolveRenderTree({ node: validScene, renderer, time: CUT_TIME, strict: true })).issues).toEqual([]);
		const validBuilt = await buildFrameDescriptor({ node: validScene, renderer, strict: true });
		expect(validBuilt.frame.items.some((item) => item.type === "transition")).toBe(true);
	});
});
