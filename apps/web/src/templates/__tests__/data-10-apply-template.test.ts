import { afterEach, beforeAll, describe, expect, test } from "bun:test";
import { installOpenCutWasm } from "@/commands/__tests__/wasm-setup";
import { TracksSnapshotCommand } from "@/commands/timeline/tracks-snapshot";
import { EditorCore } from "@/core";
import { storageService } from "@/services/storage/service";
import type { SerializedProject } from "@/services/storage/types";
import type { TimelineElement } from "@/timeline";
import { applyTemplate } from "@/templates/apply-template";
import { TEMPLATES, type Template } from "@/templates/catalog";
import { mediaTime, TICKS_PER_SECOND } from "@/wasm";

const FIXTURE_ISO = "2026-01-01T00:00:00.000Z";
const sec = (n: number) => mediaTime({ ticks: Math.round(n * TICKS_PER_SECOND) });

let multiLayerTemplate: Template;

beforeAll(async () => {
	await installOpenCutWasm();
	// Pick a real catalog template that has BOTH at least one motion graphic ("mg") AND at least one text preset ("text")
	const found = TEMPLATES.find(
		(tpl) => tpl.parts.some((p) => "mg" in p) && tpl.parts.some((p) => "text" in p),
	);
	if (!found) throw new Error("No mixed motion+text template found in catalog");
	multiLayerTemplate = found;
});

afterEach(() => {
	EditorCore.getInstance().project.closeProject();
});

function setupEditorWithTwoScenes() {
	const editor = EditorCore.getInstance();
	const serialized: SerializedProject = {
		metadata: { id: "tpl-proj", name: "Template Test", duration: sec(10), createdAt: FIXTURE_ISO, updatedAt: FIXTURE_ISO },
		currentSceneId: "scene-1",
		version: 31,
		timelineModel: 1,
		settings: {
			fps: { numerator: 25, denominator: 1 },
			canvasSize: { width: 1080, height: 1920 },
			background: { type: "color", color: "#000000" },
		},
		scenes: [
			{
				id: "scene-1",
				name: "Scene 1",
				isMain: true,
				createdAt: FIXTURE_ISO,
				updatedAt: FIXTURE_ISO,
				bookmarks: [],
				tracks: {
					main: {
						id: "s1-main",
						name: "Main",
						type: "video",
						muted: false,
						hidden: false,
						elements: [
							{ id: "base-clip", type: "video", mediaId: "m1", name: "Base", startTime: sec(0), duration: sec(10), trimStart: sec(0), trimEnd: sec(0), params: {} } as never,
						],
					},
					overlay: [],
					audio: [],
				},
			},
			{
				id: "scene-2",
				name: "Scene 2",
				isMain: false,
				createdAt: FIXTURE_ISO,
				updatedAt: FIXTURE_ISO,
				bookmarks: [],
				tracks: {
					main: {
						id: "s2-main",
						name: "Main",
						type: "video",
						muted: false,
						hidden: false,
						elements: [],
					},
					overlay: [],
					audio: [],
				},
			},
		],
	} as SerializedProject;
	const project = storageService.deserializeProject({ serializedProject: serialized });
	editor.project.setActiveProject({ project });
	editor.scenes.initializeScenes({ scenes: project.scenes, currentSceneId: "scene-1" });
	editor.command.clear();
	return editor;
}

const allOverlayElements = (editor: EditorCore, sceneId: string): TimelineElement[] => {
	const scene = editor.scenes.getScenes().find((s) => s.id === sceneId)!;
	return scene.tracks.overlay.flatMap((track) => track.elements as TimelineElement[]);
};

describe("DATA-10: commit all template layers as one isolated atomic command", () => {
	test("successful application adds one undo entry; undo removes only template layers and redo restores identical IDs and timing", async () => {
		const editor = setupEditorWithTwoScenes();
		const res = await applyTemplate(multiLayerTemplate, { editor, fontLoader: async () => {} });
		expect(res.applied).toBe(true);
		if (!res.applied) return;
		expect(res.inserted.length).toBeGreaterThanOrEqual(2);
		expect(editor.command.depth()).toBe(1);

		const afterElements = allOverlayElements(editor, "scene-1").map((e) => ({
			id: e.id,
			startTime: e.startTime,
			duration: e.duration,
			type: e.type,
		}));
		expect(afterElements.length).toBe(res.inserted.length);

		// Single undo removes ALL template layers and keeps base clip intact
		editor.command.undo();
		expect(allOverlayElements(editor, "scene-1")).toHaveLength(0);
		expect(editor.scenes.getActiveScene().tracks.main.elements.map((e) => e.id)).toEqual(["base-clip"]);

		// Single redo restores identical IDs and timing
		editor.command.redo();
		const redoneElements = allOverlayElements(editor, "scene-1").map((e) => ({
			id: e.id,
			startTime: e.startTime,
			duration: e.duration,
			type: e.type,
		}));
		expect(redoneElements).toEqual(afterElements);
	});

	test("manual edit during delayed font setup cancels cleanly without stranding motion layers or corrupting undo", async () => {
		const editor = setupEditorWithTwoScenes();
		const fontGate = Promise.withResolvers<void>();
		const fontEntered = Promise.withResolvers<void>();

		const pending = applyTemplate(multiLayerTemplate, {
			editor,
			fontLoader: async () => {
				fontEntered.resolve();
				await fontGate.promise;
			},
		});
		await fontEntered.promise;

		// While font is still loading, zero partial layers should have been mutated onto the timeline!
		expect(allOverlayElements(editor, "scene-1")).toHaveLength(0);
		expect(editor.command.depth()).toBe(0);

		// Make a manual edit (split/trim base clip) before releasing the font
		const before = editor.scenes.getActiveScene().tracks;
		const manualAfter = {
			...before,
			main: {
				...before.main,
				elements: [
					{ ...before.main.elements[0], duration: sec(5) },
					{ ...before.main.elements[0], id: "manual-cut-2", startTime: sec(5), duration: sec(5) },
				],
			},
		};
		editor.command.execute({ command: new TracksSnapshotCommand({ before, after: manualAfter, sceneId: "scene-1" }) });
		expect(editor.command.depth()).toBe(1);

		fontGate.resolve();
		const res = await pending;
		expect(res).toEqual({ applied: false, reason: "conflict" });

		// Manual cut is completely preserved, zero template layers exist, and Undo undoes ONLY the manual cut
		expect(allOverlayElements(editor, "scene-1")).toHaveLength(0);
		expect(editor.scenes.getActiveScene().tracks.main.elements.map((e) => e.id)).toEqual(["base-clip", "manual-cut-2"]);
		expect(editor.command.depth()).toBe(1);
		editor.command.undo();
		expect(editor.scenes.getActiveScene().tracks.main.elements.map((e) => e.id)).toEqual(["base-clip"]);
	});

	test("scene change during delayed font setup leaves zero template layers in either scene", async () => {
		const editor = setupEditorWithTwoScenes();
		const fontGate = Promise.withResolvers<void>();
		const fontEntered = Promise.withResolvers<void>();

		const pending = applyTemplate(multiLayerTemplate, {
			editor,
			fontLoader: async () => {
				fontEntered.resolve();
				await fontGate.promise;
			},
		});
		await fontEntered.promise;

		await editor.scenes.switchToScene({ sceneId: "scene-2" });
		fontGate.resolve();
		const res = await pending;
		expect(res).toEqual({ applied: false, reason: "conflict" });
		expect(allOverlayElements(editor, "scene-1")).toHaveLength(0);
		expect(allOverlayElements(editor, "scene-2")).toHaveLength(0);
		expect(editor.command.depth()).toBe(0);
	});

	test("second template activation supersedes first cleanly; rejected font and denied placement leave zero partial layers", async () => {
		const editor = setupEditorWithTwoScenes();
		const firstGate = Promise.withResolvers<void>();
		const firstEntered = Promise.withResolvers<void>();

		const first = applyTemplate(multiLayerTemplate, {
			editor,
			fontLoader: async () => {
				firstEntered.resolve();
				await firstGate.promise;
			},
		});
		await firstEntered.promise;

		// Second activation runs immediately and commits cleanly
		const second = await applyTemplate(multiLayerTemplate, { editor, fontLoader: async () => {} });
		expect(second.applied).toBe(true);
		const secondCount = allOverlayElements(editor, "scene-1").length;
		expect(editor.command.depth()).toBe(1);

		// First finishes its font -> superseded/conflict, zero extra layers or undo entries
		firstGate.resolve();
		expect(await first).toEqual({ applied: false, reason: "conflict" });
		expect(allOverlayElements(editor, "scene-1")).toHaveLength(secondCount);
		expect(editor.command.depth()).toBe(1);

		// Undo back to clean state
		editor.command.undo();
		expect(allOverlayElements(editor, "scene-1")).toHaveLength(0);

		// Rejected font leaves zero partial layers and zero history entries
		const fontErrRes = await applyTemplate(multiLayerTemplate, {
			editor,
			fontLoader: async () => {
				throw new Error("font load failed");
			},
		});
		expect(fontErrRes).toEqual({ applied: false, reason: "build-failed" });
		expect(allOverlayElements(editor, "scene-1")).toHaveLength(0);
		expect(editor.command.depth()).toBe(0);

		// Denied placement on 2nd layer leaves zero partial layers and zero history entries
		let calls = 0;
		const deniedRes = await applyTemplate(multiLayerTemplate, {
			editor,
			fontLoader: async () => {},
			resolvePlacement: (args) => {
				calls++;
				if (calls === 2) return null;
				const trackType = "elementType" in args && args.elementType === "text" ? "text" : "graphic";
				return { kind: "newTrack", trackType, insertIndex: 0, insertPosition: "above" };
			},
		});
		expect(deniedRes).toEqual({ applied: false, reason: "placement-denied" });
		expect(allOverlayElements(editor, "scene-1")).toHaveLength(0);
		expect(editor.command.depth()).toBe(0);
	});
});
