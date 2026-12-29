/* eslint-disable @typescript-eslint/no-unsafe-type-assertion, opencut/prefer-object-params -- synthetic keyed title, real editor/command stack */
import { beforeAll, expect, test } from "bun:test";
import { installOpenCutWasm } from "@/commands/__tests__/wasm-setup";
import type { ElementAnimations, NormalizedCubicBezier } from "@/animation/types";
import type { TProject } from "@/project/types";
import type { SceneTracks, TextElement } from "@/timeline/types";
import type { MediaTime } from "@/wasm";
let core: typeof import("@/core");
let scenes: typeof import("@/timeline/scenes");
let animation: typeof import("@/animation");
let params: typeof import("@/params");
let graph: typeof import("../components/graph-editor/session");
beforeAll(async () => {
	await installOpenCutWasm();
	core = await import("@/core");
	scenes = await import("@/timeline/scenes");
	animation = await import("@/animation");
	params = await import("@/params");
	graph = await import("../components/graph-editor/session");
	const storage = await import("@/services/storage/service");
	(storage.storageService as unknown as Record<string, unknown>).saveProject = async () => {};
});
const T = (n: number) => Math.round(n * 120000) as MediaTime;
const COLOR = { key: "color", label: "Color", type: "color", default: "#ffffff" } as const;
const OPACITY = { key: "opacity", label: "Opacity", type: "number", default: 1, min: 0, max: 1, step: .01 } as const;
type Fixture = ReturnType<typeof core.EditorCore.getInstance>;
function withTitle(run: (editor: Fixture, tracks: SceneTracks, element: TextElement) => void) {
	core.EditorCore.reset();
	const editor = core.EditorCore.getInstance(); editor.save.stop();
	const a = scenes.buildDefaultScene({ name: "Graph test", isMain: true });
	let animations: ElementAnimations | undefined;
	for (const [time, color, opacity] of [[0, "#20408080", .2], [2, "#c020a0ff", .8]] as const) {
		animations = animation.upsertPathKeyframe({ animations, propertyPath: "color", time: T(time), value: color, channelLayout: params.getParamChannelLayout({ param: COLOR }), coerceValue: ({value})=>value });
		animations = animation.upsertPathKeyframe({ animations, propertyPath: "opacity", time: T(time), value: opacity, channelLayout: params.getParamChannelLayout({ param: OPACITY }), coerceValue: ({value})=>value });
	}
	const element = { id: "title", type: "text", name: "Title", startTime: T(0), duration: T(3), trimStart: T(0), trimEnd: T(0), params: { content: "Synthetic title", color: "#20408080", opacity: .2 }, animations } as TextElement;
	const tracks = { ...a.tracks, overlay: [{ id: "titles", name: "Titles", type: "text", hidden: false, elements: [element] }] } as SceneTracks;
	a.tracks = tracks;
	const project = { metadata: { id: "graph-shared", name: "Test", createdAt: new Date(0), updatedAt: new Date(0) }, scenes: [a], currentSceneId: a.id, version: 1, settings: { fps: { numerator: 30, denominator: 1 }, canvasSize: { width: 1280, height: 720 }, background: { type: "color", color: "#000000" } } } as unknown as TProject;
	editor.project.setActiveProject({project}); editor.scenes.setScenes({ scenes: [a], activeSceneId: a.id }); editor.command.clear();
	try { run(editor, tracks, element); } finally { editor.timeline.discardPreview(); editor.audio.dispose(); }
}
function stateFor(tracks: SceneTracks, element: TextElement, paths: Array<"color" | "opacity">) {
	const selectedKeyframes = paths.map(propertyPath => {
		const keyframeId = animation.getEditableScalarChannels({ animations: element.animations, propertyPath })!.channels[0].channel.keys[0].id;
		return { trackId: "titles", elementId: element.id, propertyPath, keyframeId };
	});
	const state = graph.resolveGraphEditorSelectionState({ tracks, selectedKeyframes });
	if (state.status !== "ready") throw new Error(state.message);
	return state;
}
const CURVE: NormalizedCubicBezier = [.25, .63, .75, .34];
const LINEAR: NormalizedCubicBezier = [0, 0, 1, 1];
function comparePreviewCommit(paths: Array<"color" | "opacity">, curve: NormalizedCubicBezier) {
	withTitle((editor, tracks, element) => {
		const state = stateFor(tracks, element, paths);
		// This is the exact production preview algorithm and graph release patch builder.
		const next = state.segments.reduce(
			(animations, segment) => segment.allContexts.reduce(
				(animationsForSegment, context) => graph.applyGraphEditorCurvePreview({ animations: animationsForSegment, context, cubicBezier: curve, referenceSpanValue: segment.referenceSpanValue }), animations,
			), state.element.animations,
		);
		editor.timeline.previewElements({ updates: [{ trackId: state.trackId, elementId: state.elementId, updates: { animations: next } }] });
		const live = editor.timeline.getPreviewTracks()!.overlay[0].elements[0].animations;
		expect(live).toEqual(next); expect(editor.command.depth()).toBe(0);
		const liveSample = paths.map(propertyPath => animation.resolveAnimationPathValueAtTime({ animations: live, propertyPath, localTime: T(.6), fallbackValue: propertyPath === "color" ? "#ffffff" : 1 }));
		const patches = graph.buildGraphEditorCommitPatches({ state, cubicBezier: curve });
		editor.timeline.updateKeyframeCurves({ keyframes: patches });
		const committed = editor.scenes.getActiveScene().tracks.overlay[0].elements[0].animations;
		const sample = paths.map(propertyPath => animation.resolveAnimationPathValueAtTime({ animations: committed, propertyPath, localTime: T(.6), fallbackValue: propertyPath === "color" ? "#ffffff" : 1 }));
		expect(sample).toEqual(liveSample);
		expect(committed).toEqual(next);
		expect(editor.command.depth()).toBe(1);
		editor.command.undo(); expect(editor.scenes.getActiveScene().tracks.overlay[0].elements[0].animations).toEqual(element.animations);
	});
}
test("RGBA shared easing uses its own component scale: Bezier preview = actual saved title color with opposite channel spans", () => comparePreviewCommit(["color"], CURVE));
test("mixed Color and Opacity selection preserves both preview curves on a single command", () => comparePreviewCommit(["color", "opacity"], CURVE));
test("scalar opacity remains unchanged on curve release and one Undo", () => comparePreviewCommit(["opacity"], CURVE));
test("linear preset preserves identical RGBA preview and commit", () => comparePreviewCommit(["color"], LINEAR));
