import { beforeAll, describe, expect, test } from "bun:test";
import { installOpenCutWasm } from "@/commands/__tests__/wasm-setup";

let coreMod: typeof import("@/core");
let wasmMod: typeof import("@/wasm");
let elemUtilsMod: typeof import("@/timeline/element-utils");
let sliceMod: typeof import("@/in-out/slice");
let scenesMod: typeof import("@/timeline/scenes");

beforeAll(async () => {
	await installOpenCutWasm();
	coreMod = await import("@/core");
	wasmMod = await import("@/wasm");
	elemUtilsMod = await import("@/timeline/element-utils");
	sliceMod = await import("@/in-out/slice");
	scenesMod = await import("@/timeline/scenes");
});

const FPS_30 = { numerator: 30, denominator: 1 };
const sec = (s: number) => wasmMod.mediaTime({ ticks: Math.round(s * wasmMod.TICKS_PER_SECOND) });

function setupSaved30FpsProject() {
	coreMod.EditorCore.reset();
	const editor = coreMod.EditorCore.getInstance();
	editor.save.stop();

	const scene = scenesMod.buildDefaultScene({ name: "Main", isMain: true });
	const fixedDate = new Date("2026-01-01T00:00:00.000Z");
	scene.updatedAt = fixedDate;

	editor.project.setActiveProject({
		project: {
			metadata: {
				id: "edit15",
				name: "Range Export Purity",
				duration: 0,
				createdAt: fixedDate,
				updatedAt: fixedDate,
			},
			scenes: [scene],
			currentSceneId: scene.id,
			settings: {
				fps: FPS_30,
				canvasSize: { width: 1920, height: 1080 },
				background: { type: "color", color: "#000000" },
			},
			version: 1,
		} as unknown as import("@/project/types").TProject,
	});
	editor.scenes.setScenes({ scenes: [scene], activeSceneId: scene.id });

	const mainId = editor.scenes.getActiveScene().tracks.main.id;
	// 5-second shot at 30 fps with keyframes and beats
	const shot = elemUtilsMod.buildElementFromMedia({
		mediaId: "media-shot",
		mediaType: "video",
		name: "Shot5s",
		duration: sec(5),
		startTime: sec(0),
	});
	editor.timeline.insertElement({
		element: {
			...shot,
			sourceDuration: sec(5),
			trimStart: sec(0),
			trimEnd: sec(0),
			beats: [sec(0.5), sec(1.5), sec(2.5), sec(4.5)],
			animations: {
				opacity: {
					keys: [
						{ id: "k0", time: sec(0), value: 0.2, segmentToNext: "linear", tangentMode: "auto" },
						{ id: "k1", time: sec(5), value: 1.0, segmentToNext: "linear", tangentMode: "auto" },
					],
				},
			},
		} as never,
		placement: { mode: "explicit", trackId: mainId },
	});

	const shotElement = editor.scenes.getActiveScene().tracks.main.elements[0];

	// Detached lockstep audio matching the 5-second shot
	const detachedAudio = elemUtilsMod.buildElementFromMedia({
		mediaId: "media-shot",
		mediaType: "audio",
		name: "Shot5s Audio",
		duration: sec(5),
		startTime: sec(0),
	});
	editor.timeline.insertElement({
		element: {
			...detachedAudio,
			sourceDuration: sec(5),
			trimStart: sec(0),
			trimEnd: sec(0),
			detachedFrom: shotElement.id,
		} as never,
		placement: { mode: "auto", trackType: "audio", newTrack: true },
	});

	// Title clip so we can put an active typed title preview on it
	const title = elemUtilsMod.buildTextElement({
		raw: {
			name: "Title",
			duration: sec(5),
			params: { content: "Committed title" },
		} as never,
		startTime: sec(0),
	});
	editor.timeline.insertElement({ element: title, placement: { mode: "auto" } });

	// Bookmark at 2s (inside [1s, 3s)) and 4s (outside)
	const { ToggleBookmarkCommand } = require("@/commands/scene/toggle-bookmark") as typeof import("@/commands/scene/toggle-bookmark");
	editor.command.execute({ command: new ToggleBookmarkCommand(sec(2)) });
	editor.command.execute({ command: new ToggleBookmarkCommand(sec(4)) });

	// Mark project cleanly saved at known timestamp
	const cleanDate = new Date("2026-06-01T12:00:00.000Z");
	const currentScene = editor.scenes.getActiveScene();
	const frozenScene = { ...currentScene, updatedAt: cleanDate };
	const activeProj = editor.project.getActive();
	const frozenProj = {
		...activeProj,
		scenes: [frozenScene],
		metadata: { ...activeProj.metadata, updatedAt: cleanDate },
	};
	editor.scenes.setScenes({ scenes: [frozenScene], activeSceneId: frozenScene.id });
	editor.project.setActiveProject({ project: frozenProj });
	editor.save.clearDirty();
	editor.save.start();

	return { editor, cleanDate, shotId: shotElement.id };
}

describe("EDIT-15: range export slicing never mutates the live edit, previews, dirty state or history", () => {
	test("slicing [1s, 3s) inside a 5s 30fps shot emits zero mutations/saves, preserves typed title preview & selection, and spans 60 frames from source frame 30", () => {
		const { editor, cleanDate, shotId } = setupSaved30FpsProject();
		try {
			const tracksBefore = editor.scenes.getActiveScene().tracks;
			const titleTrack = tracksBefore.overlay.find((t) => t.type === "text")!;
			const titleElement = titleTrack.elements[0];
			const mainTrackId = tracksBefore.main.id;

			// Set a live selection AND a pending typed title preview
			editor.selection.setSelectedElements({
				elements: [{ trackId: mainTrackId, elementId: shotId }],
			});
			editor.timeline.previewElements({
				updates: [
					{
						trackId: titleTrack.id,
						elementId: titleElement.id,
						updates: { params: { ...titleElement.params, content: "Live unsaved typing..." } },
					},
				],
			});
			// Clear the initial dirty tick from typing so we strictly measure range planning
			editor.save.clearDirty();
			expect(editor.save.getIsDirty()).toBe(false);
			expect(editor.timeline.getTypedPreviewKey()).toContain("Live unsaved typing...");

			let timelineEvents = 0;
			let sceneEvents = 0;
			let dirtyEvents = 0;
			const offTimeline = editor.timeline.subscribe(() => {
				timelineEvents += 1;
			});
			const offScenes = editor.scenes.subscribe(() => {
				sceneEvents += 1;
			});
			const offDirty = editor.save.subscribeDirty(() => {
				dirtyEvents += 1;
			});

			const depthBefore = editor.command.depth();
			const selectionBefore = editor.selection.getSelectedElements();
			const sceneRefBefore = editor.scenes.getActiveScene();

			const range = { start: sec(1), end: sec(3) };
			const sliced = sliceMod.sliceActiveSceneToRange({ editor, range });
			const fullPlan = sliceMod.planSliceSceneToRange({
				tracks: sceneRefBefore.tracks,
				range,
				fps: FPS_30,
				bookmarks: sceneRefBefore.bookmarks,
			});

			offTimeline();
			offScenes();
			offDirty();

			// Zero live mutations, zero history steps, zero save triggers
			expect(timelineEvents).toBe(0);
			expect(sceneEvents).toBe(0);
			expect(dirtyEvents).toBe(0);
			expect(editor.command.depth()).toBe(depthBefore);
			expect(editor.save.getIsDirty()).toBe(false);
			expect(editor.scenes.getActiveScene()).toBe(sceneRefBefore);
			expect(editor.scenes.getActiveScene().updatedAt).toBe(cleanDate);
			expect(editor.project.getActive().metadata.updatedAt).toBe(cleanDate);
			expect(editor.selection.getSelectedElements()).toEqual(selectionBefore);
			expect(editor.timeline.getTypedPreviewKey()).toContain("Live unsaved typing...");

			// Verify 30 fps [1s, 3s) slice math: 60 frames (2.0s = 240,000 ticks), first visible source frame = 30 (trimStart = 1.0s = 120,000 ticks)
			const ticksPerFrame = (wasmMod.TICKS_PER_SECOND * FPS_30.denominator) / FPS_30.numerator;
			expect(sliced.main.elements).toHaveLength(1);
			const slicedVideo = sliced.main.elements[0];
			expect(slicedVideo.startTime).toBe(sec(0));
			expect(slicedVideo.duration / ticksPerFrame).toBe(60);
			expect(slicedVideo.trimStart / ticksPerFrame).toBe(30);
			expect(slicedVideo.trimEnd / ticksPerFrame).toBe(60);

			// Linked detached audio also cut to [0, 2s) with trimStart = 1s
			expect(sliced.audio[0].elements).toHaveLength(1);
			expect(sliced.audio[0].elements[0].startTime).toBe(sec(0));
			expect(sliced.audio[0].elements[0].duration / ticksPerFrame).toBe(60);
			expect(sliced.audio[0].elements[0].trimStart / ticksPerFrame).toBe(30);

			// Keyframes interpolated and clamped to [0, 2s), beat marks shifted, bookmark at 2s shifted to 1s
			expect(slicedVideo.beats).toEqual([sec(0.5), sec(1.5)]);
			expect(fullPlan.bookmarks).toHaveLength(1);
			expect(fullPlan.bookmarks[0].time).toBe(sec(1));
		} finally {
			editor.save.stop();
		}
	});

	test("forced exception on the second split leaves live project, preview, selection, dirty state and updatedAt completely untouched", () => {
		const { editor, cleanDate } = setupSaved30FpsProject();
		try {
			const tracksBefore = editor.scenes.getActiveScene().tracks;
			const titleTrack = tracksBefore.overlay.find((t) => t.type === "text")!;
			const titleElement = titleTrack.elements[0];
			editor.timeline.previewElements({
				updates: [
					{
						trackId: titleTrack.id,
						elementId: titleElement.id,
						updates: { params: { ...titleElement.params, content: "Still typing..." } },
					},
				],
			});
			editor.save.clearDirty();

			const snapshotJsonBefore = JSON.stringify(editor.scenes.getActiveScene());
			let idCalls = 0;
			const failingIdFactory = () => {
				idCalls += 1;
				// Throw during the second split boundary!
				if (idCalls >= 4) {
					throw new Error("Simulated failure on second split");
				}
				return `split-id-${idCalls}`;
			};

			expect(() =>
				sliceMod.sliceActiveSceneToRange({
					editor,
					range: { start: sec(1), end: sec(3) },
					newId: failingIdFactory,
				}),
			).toThrow("Simulated failure on second split");

			expect(JSON.stringify(editor.scenes.getActiveScene())).toBe(snapshotJsonBefore);
			expect(editor.save.getIsDirty()).toBe(false);
			expect(editor.project.getActive().metadata.updatedAt).toBe(cleanDate);
			expect(editor.timeline.getTypedPreviewKey()).toContain("Still typing...");
		} finally {
			editor.save.stop();
		}
	});
});
