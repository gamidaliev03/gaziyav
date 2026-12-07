import { beforeAll, describe, expect, test } from "bun:test";
import { installOpenCutWasm } from "@/commands/__tests__/wasm-setup";

// A grade node's reset (right-click the node in the grading window → «Reset») must take the node's animation with
// it: the node's numbers are read through its keys, so a reset that leaves the keys keeps the old values alive on
// the timeline and the node stays animated.

let core: typeof import("@/core");
let elements: typeof import("@/timeline/element-utils");
let gradeEdit: typeof import("@/colour/grade/edit");
let keys: typeof import("@/colour/grade/gallery/keys");
let grade: typeof import("@/effects/definitions/studio/grade");
const S = 120000;

beforeAll(async () => {
	await installOpenCutWasm();
	core = await import("@/core");
	elements = await import("@/timeline/element-utils");
	gradeEdit = await import("@/colour/grade/edit");
	keys = await import("@/colour/grade/gallery/keys");
	grade = await import("@/effects/definitions/studio/grade");
});

describe("a grade node's reset", () => {
	function setup() {
		const { EditorCore } = core;
		EditorCore.reset();
		const editor = EditorCore.getInstance();
		editor.save.stop();
		const { buildDefaultScene } = require("@/timeline/scenes") as typeof import("@/timeline/scenes");
		const scene = buildDefaultScene({ name: "Main", isMain: true });
		editor.project.setActiveProject({
			project: {
				metadata: { id: "s1", name: "S1", createdAt: new Date(0), updatedAt: new Date(0) },
				scenes: [scene],
				currentSceneId: scene.id,
				settings: { fps: { numerator: 30, denominator: 1 }, canvasSize: { width: 1080, height: 1920 }, background: { type: "color", color: "#000000" } },
				version: 1,
			} as unknown as import("@/project/types").TProject,
		});
		editor.scenes.setScenes({ scenes: [scene], activeSceneId: scene.id });
		const trackId = editor.scenes.getActiveScene().tracks.main.id;
		const built = elements.buildElementFromMedia({ mediaId: "m", mediaType: "video", name: "C", duration: (8 * S) as never, startTime: 0 as never });
		editor.timeline.insertElement({ element: { ...built, sourceDuration: 8 * S } as never, placement: { mode: "explicit", trackId } as never });
		const main = () => editor.scenes.getActiveScene().tracks.main;
		const clip = main().elements[0];
		const nodeA = { id: "node-a", type: grade.GRADE_EFFECT_TYPE, params: { gainM: 2, mix: 100 }, enabled: true };
		const nodeB = { id: "node-b", type: grade.GRADE_EFFECT_TYPE, params: { gainM: 1, mix: 100 }, enabled: true };
		editor.timeline.updateTracks(
			gradeEdit.withEffects(editor.scenes.getActiveScene().tracks, { kind: "clip", trackId, element: clip, effect: null }, (effects) => [...effects, nodeA, nodeB]),
		);
		return { editor, trackId, main, clip };
	}

	const animations = (element: unknown): Record<string, unknown> =>
		((element as { animations?: Record<string, unknown> }).animations ?? {}) as Record<string, unknown>;

	test("the reset gives the defaults back and takes the node's own keys with it", () => {
		const { editor, trackId, main, clip } = setup();
		editor.timeline.upsertKeyframes({
			keyframes: [
				{ trackId, elementId: clip.id, propertyPath: "effects.node-a.params.gainM", time: 0 as never, value: 3 },
				{ trackId, elementId: clip.id, propertyPath: "effects.node-a.params.gainM", time: (4 * S) as never, value: 5 },
				{ trackId, elementId: clip.id, propertyPath: "effects.node-b.params.gainM", time: 0 as never, value: 2 },
			],
		});
		expect(Object.keys(animations(main().elements[0]))).toContain("effects.node-a.params.gainM");

		const target = { kind: "clip" as const, trackId, element: main().elements[0], effect: null };
		gradeEdit.resetNode(target, "node-a");

		const element = main().elements[0];
		// the node's own keys are gone; the other node keeps its
		expect(Object.keys(animations(element))).not.toContain("effects.node-a.params.gainM");
		expect(Object.keys(animations(element))).toContain("effects.node-b.params.gainM");
		// the node is at its defaults, and it reads as the defaults at the playhead
		const gainDefault = grade.gradeEffect.params.find((p) => p.key === "gainM")?.default as number;
		const node = (element as { effects?: Array<{ id: string; params: Record<string, number> }> }).effects?.find((e) => e.id === "node-a");
		expect(node?.params.gainM).toBe(gainDefault);
		expect(keys.keyedNodeParams(target, "node-a")?.gainM).toBe(gainDefault);
		expect(keys.isNodeAnimated(target, "node-a")).toBe(false);
		expect(keys.isNodeAnimated(target, "node-b")).toBe(true);
	});

	test("one ⌘Z brings the node's keys back", () => {
		const { editor, trackId, main, clip } = setup();
		editor.timeline.upsertKeyframes({
			keyframes: [{ trackId, elementId: clip.id, propertyPath: "effects.node-a.params.gainM", time: 0 as never, value: 3 }],
		});
		const target = { kind: "clip" as const, trackId, element: main().elements[0], effect: null };
		const depth = editor.command.depth();
		gradeEdit.resetNode(target, "node-a");
		expect(editor.command.depth()).toBe(depth + 1);
		editor.command.undo();
		expect(Object.keys(animations(main().elements[0]))).toContain("effects.node-a.params.gainM");
	});
});
