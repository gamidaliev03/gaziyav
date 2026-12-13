import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { installOpenCutWasm } from "@/commands/__tests__/wasm-setup";

let coreMod: typeof import("@/core");
let elementsMod: typeof import("@/timeline/element-utils");
let wasmMod: typeof import("@/wasm");
let invMod: typeof import("@/timeline/invariants");
let gapsMod: typeof import("@/timeline/gaps");
let fitMod: typeof import("@/timeline/placement/fit-film");
let lockMod: typeof import("@/timeline/track-lock");

beforeAll(async () => {
	await installOpenCutWasm();
	coreMod = await import("@/core");
	elementsMod = await import("@/timeline/element-utils");
	wasmMod = await import("@/wasm");
	invMod = await import("@/timeline/invariants");
	gapsMod = await import("@/timeline/gaps");
	fitMod = await import("@/timeline/placement/fit-film");
	lockMod = await import("@/timeline/track-lock");
	const storage = await import("@/services/storage/service");
	(storage.storageService as unknown as Record<string, unknown>).saveProject = async () => {};
});

const FPS_25 = { numerator: 25, denominator: 1 };
const scope = globalThis as typeof globalThis & {
	__gaziyavInvariants?: boolean;
	__gaziyavInvariantViolations?: unknown[];
};

afterAll(() => {
	delete scope.__gaziyavInvariants;
	delete scope.__gaziyavInvariantViolations;
});

function frameTicks(frames: number): import("@/wasm").MediaTime {
	return wasmMod.mediaTime({
		ticks: Math.round((frames * wasmMod.TICKS_PER_SECOND * FPS_25.denominator) / FPS_25.numerator),
	});
}

function setup25FpsEditor() {
	coreMod.EditorCore.reset();
	scope.__gaziyavInvariants = true;
	scope.__gaziyavInvariantViolations = [];
	const editor = coreMod.EditorCore.getInstance();
	editor.save.stop();
	const { buildDefaultScene } = require("@/timeline/scenes") as typeof import("@/timeline/scenes");
	const scene = buildDefaultScene({ name: "Main", isMain: true });
	editor.project.setActiveProject({
		project: {
			metadata: { id: "edit06", name: "edit06", createdAt: new Date(0), updatedAt: new Date(0) },
			scenes: [scene],
			currentSceneId: scene.id,
			settings: {
				fps: FPS_25,
				canvasSize: { width: 1920, height: 1080 },
				background: { type: "color", color: "#000000" },
			},
			version: 1,
		} as unknown as import("@/project/types").TProject,
	});
	editor.scenes.setScenes({ scenes: [scene], activeSceneId: scene.id });
	(editor.media as unknown as { getAssets: () => unknown[] }).getAssets = () => [];
	return editor;
}

describe("EDIT-06: magnetic Lift at the end of the film and edit-drills reference cut", () => {
	test("two 25-frame clips at 25 fps: Lift [25,50) keeps 50 frames with a 25-frame gap; Extract ends at frame 25; whole-row & partial-tail Lift work with exact Undo/Redo", () => {
		const editor = setup25FpsEditor();
		const mainId = editor.scenes.getActiveScene().tracks.main.id;

		for (const [name, startF, lenF] of [
			["A", 0, 25],
			["B", 25, 25],
		] as const) {
			const el = elementsMod.buildElementFromMedia({
				mediaId: `m-${name}`,
				mediaType: "video",
				name,
				duration: frameTicks(lenF),
				startTime: frameTicks(startF),
			});
			editor.timeline.insertElement({
				element: {
					...el,
					sourceDuration: frameTicks(100),
					trimStart: frameTicks(0),
					trimEnd: frameTicks(100 - lenF),
				} as never,
				placement: { mode: "explicit", trackId: mainId },
			});
		}

		// Add fitted song + bookmark
		const song = elementsMod.buildElementFromMedia({
			mediaId: "m-song",
			mediaType: "audio",
			name: "song",
			duration: frameTicks(50),
			startTime: frameTicks(0),
		});
		editor.timeline.insertElement({
			element: {
				...song,
				sourceDuration: frameTicks(200),
				trimStart: frameTicks(0),
				trimEnd: frameTicks(150),
				params: { ...song.params, fitFilm: true, fadeOut: 0.5 },
			} as never,
			placement: { mode: "auto", trackType: "audio", newTrack: true },
		});
		const { ToggleBookmarkCommand } = require("@/commands/scene/toggle-bookmark") as typeof import("@/commands/scene/toggle-bookmark");
		editor.command.execute({ command: new ToggleBookmarkCommand(frameTicks(20)) });
		editor.command.isRippleEnabled = true;

		const k0 = invMod.timelineStateKey(editor.scenes.getActiveScene());
		const f0 = JSON.stringify([...fitMod.snapshotFitted(editor.scenes.getActiveScene().tracks)]);

		// 1. Lift [25, 50): preserves 50 frames with a 25-frame gap clip at [25, 50)
		expect(
			gapsMod.liftOrExtractRange({
				editor,
				range: { start: frameTicks(25), end: frameTicks(50) },
				closeGap: false,
			}),
		).toBe(true);

		const mainAfterLift = editor.scenes.getActiveScene().tracks.main.elements;
		expect(mainAfterLift).toHaveLength(2);
		expect(mainAfterLift[0].startTime).toBe(frameTicks(0));
		expect(mainAfterLift[0].duration).toBe(frameTicks(25));
		expect(gapsMod.isGapClip(mainAfterLift[1])).toBe(true);
		expect(gapsMod.isValidIntentionalGapClip(mainAfterLift[1], "main")).toBe(true);
		expect(mainAfterLift[1].startTime).toBe(frameTicks(25));
		expect(mainAfterLift[1].duration).toBe(frameTicks(25));
		const kLift = invMod.timelineStateKey(editor.scenes.getActiveScene());

		// Repeating Lift on the already-gapped [25, 50) interval (when audio is also gone) is a no-op!
		const depthAfterFirstLift = editor.command.depth();
		expect(
			gapsMod.liftOrExtractRange({
				editor,
				range: { start: frameTicks(25), end: frameTicks(50) },
				closeGap: false,
			}),
		).toBe(false);
		expect(editor.command.depth()).toBe(depthAfterFirstLift);

		// Undo restores exact prior tracks, markers, and fitted audio; Redo reproduces
		editor.command.undo();
		expect(invMod.timelineStateKey(editor.scenes.getActiveScene())).toBe(k0);
		expect(JSON.stringify([...fitMod.snapshotFitted(editor.scenes.getActiveScene().tracks)])).toBe(f0);
		editor.command.redo();
		expect(invMod.timelineStateKey(editor.scenes.getActiveScene())).toBe(kLift);
		editor.command.undo();

		// 2. Compare Extract on [25, 50): ends at frame 25
		expect(
			gapsMod.liftOrExtractRange({
				editor,
				range: { start: frameTicks(25), end: frameTicks(50) },
				closeGap: true,
			}),
		).toBe(true);
		const mainAfterExtract = editor.scenes.getActiveScene().tracks.main.elements;
		expect(mainAfterExtract).toHaveLength(1);
		expect(mainAfterExtract[0].duration).toBe(frameTicks(25));
		editor.command.undo();
		expect(invMod.timelineStateKey(editor.scenes.getActiveScene())).toBe(k0);

		// 3. Partial final clip Lift [35, 50) + synthetic duration guard [35, 70)
		expect(
			gapsMod.liftOrExtractRange({
				editor,
				range: { start: frameTicks(35), end: frameTicks(70) },
				closeGap: false,
			}),
		).toBe(true);
		const mainPartial = editor.scenes.getActiveScene().tracks.main.elements;
		expect(mainPartial.map((e) => [e.startTime, e.duration, gapsMod.isGapClip(e)])).toEqual([
			[frameTicks(0), frameTicks(25), false],
			[frameTicks(25), frameTicks(10), false],
			[frameTicks(35), frameTicks(15), true], // Capped at original 50-frame extent, never 70!
		]);
		editor.command.undo();

		// 4. Lifting the entire main row [0, 50) keeps an equal-duration 50-frame gap
		expect(
			gapsMod.liftOrExtractRange({
				editor,
				range: { start: frameTicks(0), end: frameTicks(50) },
				closeGap: false,
			}),
		).toBe(true);
		const mainWhole = editor.scenes.getActiveScene().tracks.main.elements;
		expect(mainWhole).toHaveLength(1);
		expect(gapsMod.isGapClip(mainWhole[0])).toBe(true);
		expect(mainWhole[0].startTime).toBe(frameTicks(0));
		expect(mainWhole[0].duration).toBe(frameTicks(50));
		editor.command.undo();
		expect(invMod.timelineStateKey(editor.scenes.getActiveScene())).toBe(k0);
	});

	test("edit-drills reference edit: 150-frame main clip, locked title [10,20) and locked audio click at frame 65; Lift, Extract, 1-frame edges & all-locked no-op", () => {
		const editor = setup25FpsEditor();
		const mainId = editor.scenes.getActiveScene().tracks.main.id;

		// 150-frame main clip
		const mainClip = elementsMod.buildElementFromMedia({
			mediaId: "m-main",
			mediaType: "video",
			name: "Main150",
			duration: frameTicks(150),
			startTime: frameTicks(0),
		});
		editor.timeline.insertElement({
			element: {
				...mainClip,
				sourceDuration: frameTicks(150),
				trimStart: frameTicks(0),
				trimEnd: frameTicks(0),
			} as never,
			placement: { mode: "explicit", trackId: mainId },
		});

		// Title above frames 10..19 inclusive ([10, 20))
		const titleEl = elementsMod.buildTextElement({
			raw: {
				name: "Title",
				duration: frameTicks(10),
				params: { content: "Locked Title" },
			} as never,
			startTime: frameTicks(10),
		});
		editor.timeline.insertElement({ element: titleEl, placement: { mode: "auto" } });

		// Audio click at frame 65 ([65, 66))
		const clickEl = elementsMod.buildElementFromMedia({
			mediaId: "m-click",
			mediaType: "audio",
			name: "Click",
			duration: frameTicks(1),
			startTime: frameTicks(65),
		});
		editor.timeline.insertElement({
			element: clickEl,
			placement: { mode: "auto", trackType: "audio", newTrack: true },
		});

		const tracks0 = editor.scenes.getActiveScene().tracks;
		const overlayId = tracks0.overlay[0].id;
		const audioId = tracks0.audio[0].id;
		lockMod.toggleTrackLock(editor, overlayId);
		lockMod.toggleTrackLock(editor, audioId);
		editor.command.isRippleEnabled = true;

		const lockedTitleBefore = JSON.stringify(editor.scenes.getActiveScene().tracks.overlay[0].elements);
		const lockedAudioBefore = JSON.stringify(editor.scenes.getActiveScene().tracks.audio[0].elements);
		const kRef = invMod.timelineStateKey(editor.scenes.getActiveScene());

		// Lift frames 25..49 inclusive -> internal end frame 50
		expect(
			gapsMod.liftOrExtractRange({
				editor,
				range: { start: frameTicks(25), end: frameTicks(50) },
				closeGap: false,
			}),
		).toBe(true);
		const liftedMain = editor.scenes.getActiveScene().tracks.main.elements;
		expect(liftedMain).toHaveLength(3);
		expect(gapsMod.isGapClip(liftedMain[1])).toBe(true);
		expect(liftedMain[1].startTime).toBe(frameTicks(25));
		expect(liftedMain[1].duration).toBe(frameTicks(25));
		// Source frame 50 at program frame 50
		expect(liftedMain[2].startTime).toBe(frameTicks(50));
		expect(liftedMain[2].trimStart).toBe(frameTicks(50));
		expect(JSON.stringify(editor.scenes.getActiveScene().tracks.overlay[0].elements)).toBe(lockedTitleBefore);
		expect(JSON.stringify(editor.scenes.getActiveScene().tracks.audio[0].elements)).toBe(lockedAudioBefore);

		// Undo once -> single continuous picture, no gap
		editor.command.undo();
		expect(invMod.timelineStateKey(editor.scenes.getActiveScene())).toBe(kRef);

		// Extract [25, 50) -> 125 picture frames; click stays at program frame 65
		expect(
			gapsMod.liftOrExtractRange({
				editor,
				range: { start: frameTicks(25), end: frameTicks(50) },
				closeGap: true,
			}),
		).toBe(true);
		const extractedMain = editor.scenes.getActiveScene().tracks.main.elements;
		expect(extractedMain).toHaveLength(2);
		expect(extractedMain[0].duration + extractedMain[1].duration).toBe(frameTicks(125));
		expect(extractedMain[1].startTime).toBe(frameTicks(25));
		expect(extractedMain[1].trimStart).toBe(frameTicks(50));
		expect(JSON.stringify(editor.scenes.getActiveScene().tracks.audio[0].elements)).toBe(lockedAudioBefore);
		editor.command.undo();

		// 1-frame boundary cases at first frame [0, 1) and last frame [149, 150)
		expect(
			gapsMod.liftOrExtractRange({
				editor,
				range: { start: frameTicks(149), end: frameTicks(150) },
				closeGap: false,
			}),
		).toBe(true);
		const tailOneFrame = editor.scenes.getActiveScene().tracks.main.elements;
		expect(tailOneFrame).toHaveLength(2);
		expect(gapsMod.isGapClip(tailOneFrame[1])).toBe(true);
		expect(tailOneFrame[1].startTime).toBe(frameTicks(149));
		expect(tailOneFrame[1].duration).toBe(frameTicks(1));
		editor.command.undo();

		// Lock every track and repeat -> no content changes and no extra history entry
		lockMod.toggleTrackLock(editor, mainId);
		const kAllLocked = invMod.timelineStateKey(editor.scenes.getActiveScene());
		const depthBeforeLocked = editor.command.depth();
		expect(
			gapsMod.liftOrExtractRange({
				editor,
				range: { start: frameTicks(25), end: frameTicks(50) },
				closeGap: false,
			}),
		).toBe(false);
		expect(
			gapsMod.liftOrExtractRange({
				editor,
				range: { start: frameTicks(25), end: frameTicks(50) },
				closeGap: true,
			}),
		).toBe(false);
		expect(editor.command.depth()).toBe(depthBeforeLocked);
		expect(invMod.timelineStateKey(editor.scenes.getActiveScene())).toBe(kAllLocked);
		expect(scope.__gaziyavInvariantViolations ?? []).toEqual([]);
	});
});
