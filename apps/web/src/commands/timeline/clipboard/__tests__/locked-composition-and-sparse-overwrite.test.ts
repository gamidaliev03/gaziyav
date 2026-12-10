import { beforeAll, describe, expect, test } from "bun:test";
import { installOpenCutWasm } from "@/commands/__tests__/wasm-setup";
import { Command, type CommandResult } from "@/commands/base-command";
import type { GraphicElement, TimelineElement, TScene } from "@/timeline/types";

let coreMod: typeof import("@/core");
let wasmMod: typeof import("@/wasm");
let batchMod: typeof import("@/commands/batch-command");
let pasteMod: typeof import("@/commands/timeline/clipboard/paste");
let compMod: typeof import("@/montage/compositions");
let lockMod: typeof import("@/timeline/track-lock");
let elemUtilsMod: typeof import("@/timeline/element-utils");
let scenesMod: typeof import("@/timeline/scenes");

beforeAll(async () => {
	await installOpenCutWasm();
	coreMod = await import("@/core");
	wasmMod = await import("@/wasm");
	batchMod = await import("@/commands/batch-command");
	pasteMod = await import("@/commands/timeline/clipboard/paste");
	compMod = await import("@/montage/compositions");
	lockMod = await import("@/timeline/track-lock");
	elemUtilsMod = await import("@/timeline/element-utils");
	scenesMod = await import("@/timeline/scenes");
	const storage = await import("@/services/storage/service");
	(storage.storageService as unknown as Record<string, unknown>).saveProject = async () => {};
});

const T = 120_000;
const sec = (s: number) => wasmMod.mediaTime({ ticks: Math.round(s * T) });

function setupEditor({ magnet = false }: { magnet?: boolean } = {}) {
	coreMod.EditorCore.reset();
	const editor = coreMod.EditorCore.getInstance();
	editor.save.stop();
	const mainScene = scenesMod.buildDefaultScene({ name: "Main", isMain: true });
	editor.project.setActiveProject({
		project: {
			metadata: { id: "paste-suite", name: "Paste Suite", createdAt: new Date(0), updatedAt: new Date(0) },
			scenes: [mainScene],
			currentSceneId: mainScene.id,
			settings: {
				fps: { numerator: 30, denominator: 1 },
				canvasSize: { width: 1920, height: 1080 },
				background: { type: "color", color: "#000000" },
			},
			version: 1,
		} as unknown as import("@/project/types").TProject,
	});
	editor.scenes.setScenes({ scenes: [mainScene], activeSceneId: mainScene.id });
	editor.command.isRippleEnabled = magnet;
	return editor;
}

describe("EDIT-17: actual commit status and atomic rollback for locked composition paste", () => {
	function setupNestedCompositionOnOverlay() {
		const editor = setupEditor({ magnet: false });
		const mainScene = editor.scenes.getActiveScene();

		const leafScene = scenesMod.buildDefaultScene({ name: "Composition 2", isMain: false });
		leafScene.id = "leaf-scene";
		leafScene.nested = true;

		const innerScene = scenesMod.buildDefaultScene({ name: "Composition 1", isMain: false });
		innerScene.id = "inner-scene";
		innerScene.nested = true;
		innerScene.tracks.overlay = [
			{
				id: "inner-ov",
				name: "Graphic",
				type: "graphic",
				hidden: false,
				elements: [
					{
						id: "nested-comp",
						type: "graphic",
						name: "Nested Comp",
						definitionId: compMod.COMPOSITION_DEF,
						startTime: sec(0),
						duration: sec(2),
						trimStart: sec(0),
						trimEnd: sec(0),
						params: { sceneId: "leaf-scene", compound: true, alpha: true },
					} as GraphicElement,
				],
			},
		];

		const outerComp: GraphicElement = {
			id: "outer-comp",
			type: "graphic",
			name: "Outer Comp",
			definitionId: compMod.COMPOSITION_DEF,
			startTime: sec(0),
			duration: sec(2),
			trimStart: sec(0),
			trimEnd: sec(0),
			params: { sceneId: "inner-scene", compound: true, alpha: true },
		};
		mainScene.tracks.overlay = [
			{
				id: "source-track",
				name: "Overlay 1",
				type: "graphic",
				hidden: false,
				elements: [outerComp],
			},
		];

		const allScenes: TScene[] = [mainScene, innerScene, leafScene];
		editor.scenes.setScenes({ scenes: allScenes, activeSceneId: mainScene.id });
		return editor;
	}

	test("locked source track fallback rejects Paste Insert & Paste Over: returns false, adds zero scenes, preserves redo and selection", () => {
		const editor = setupNestedCompositionOnOverlay();

		// Copy the nested composition from "source-track", then lock "source-track"
		editor.selection.setSelectedElements({
			elements: [{ trackId: "source-track", elementId: "outer-comp" }],
		});
		expect(editor.clipboard.copy()).toBe(true);
		lockMod.toggleTrackLock(editor, "source-track");
		editor.selection.clearSelection();

		// Create a redoable history entry AFTER locking so we strictly verify rejected paste does NOT lose redo!
		const mainId = editor.scenes.getActiveScene().tracks.main.id;
		const filler = elemUtilsMod.buildElementFromMedia({
			mediaId: "m-filler",
			mediaType: "video",
			name: "Filler",
			duration: sec(2),
			startTime: sec(0),
		});
		editor.timeline.insertElement({ element: filler, placement: { mode: "explicit", trackId: mainId } });
		editor.command.undo();
		expect(editor.command.canRedo()).toBe(true);
		editor.selection.clearSelection();

		const sceneIdsBefore = editor.scenes.getScenes().map((s) => s.id);
		const tracksHashBefore = JSON.stringify(editor.scenes.getActiveScene().tracks);
		const depthBefore = editor.command.depth();

		expect(editor.clipboard.pasteWithStatus({ time: sec(4), mode: "insert" })).toBe("rejected");
		expect(editor.clipboard.paste({ time: sec(4), mode: "insert" })).toBe(false);
		expect(editor.clipboard.paste({ time: sec(4), mode: "over" })).toBe(false);

		expect(editor.scenes.getScenes().map((s) => s.id)).toEqual(sceneIdsBefore);
		expect(JSON.stringify(editor.scenes.getActiveScene().tracks)).toBe(tracksHashBefore);
		expect(editor.command.depth()).toBe(depthBefore);
		expect(editor.command.canRedo()).toBe(true);
		expect(editor.selection.getSelectedElements()).toEqual([]);

		// Unlocking allows valid paste: commits in one step with only reachable descendants, undo/redo clean
		lockMod.toggleTrackLock(editor, "source-track");
		const depthAfterUnlock = editor.command.depth();
		expect(editor.clipboard.paste({ time: sec(4), mode: "insert" })).toBe(true);
		expect(editor.command.depth()).toBe(depthAfterUnlock + 1);
		expect(editor.scenes.getScenes()).toHaveLength(sceneIdsBefore.length + 2); // cloned inner + cloned leaf

		editor.command.undo();
		expect(editor.scenes.getScenes().map((s) => s.id)).toEqual(sceneIdsBefore);

		editor.command.redo();
		expect(editor.scenes.getScenes()).toHaveLength(sceneIdsBefore.length + 2);
	});

	test("injected placement failure (status rejection, locked mutation, or exception) after AddScenesCommand rolls back added scenes cleanly", () => {
		const editor = setupNestedCompositionOnOverlay();
		const extraScene = scenesMod.buildDefaultScene({ name: "Staged Inner", isMain: false });
		extraScene.id = "staged-inner-scene";
		extraScene.nested = true;

		const sceneIdsBefore = editor.scenes.getScenes().map((s) => s.id);
		const depthBefore = editor.command.depth();

		// 1. Failing command returning { status: "rejected" } after AddScenesCommand
		class RejectingPlacementCommand extends Command {
			execute(): CommandResult | undefined {
				return { status: "rejected" };
			}
			override undo(): void {}
		}
		const r1 = editor.command.executeWithStatus({
			command: new batchMod.BatchCommand([
				new compMod.AddScenesCommand([extraScene]),
				new RejectingPlacementCommand(),
			]),
		});
		expect(r1.status).toBe("rejected");
		expect(editor.scenes.getScenes().map((s) => s.id)).toEqual(sceneIdsBefore);
		expect(editor.command.depth()).toBe(depthBefore);

		// 2. Command throwing after AddScenesCommand
		class ThrowingPlacementCommand extends Command {
			execute(): CommandResult | undefined {
				throw new Error("Injected placement crash");
			}
			override undo(): void {}
		}
		expect(() =>
			editor.command.execute({
				command: new batchMod.BatchCommand([
					new compMod.AddScenesCommand([extraScene]),
					new ThrowingPlacementCommand(),
				]),
			}),
		).toThrow("Injected placement crash");
		expect(editor.scenes.getScenes().map((s) => s.id)).toEqual(sceneIdsBefore);
		expect(editor.command.depth()).toBe(depthBefore);

		// 3. Command mutating a locked track after AddScenesCommand (caught by CommandManager lock guard)
		lockMod.toggleTrackLock(editor, "source-track");
		const depthAfterLock = editor.command.depth();
		const tracksSnapshot = JSON.stringify(editor.scenes.getActiveScene().tracks);
		class LockedTrackMutatingCommand extends Command {
			private before = editor.scenes.getActiveScene().tracks;
			execute(): CommandResult | undefined {
				const cur = editor.scenes.getActiveScene().tracks;
				editor.timeline.updateTracks({
					...cur,
					overlay: cur.overlay.map((t) =>
						t.id === "source-track" ? { ...t, elements: [] } : t,
					),
				});
				return undefined;
			}
			override undo(): void {
				editor.timeline.updateTracks(this.before);
			}
		}
		const r3 = editor.command.executeWithStatus({
			command: new batchMod.BatchCommand([
				new compMod.AddScenesCommand([extraScene]),
				new LockedTrackMutatingCommand(),
			]),
		});
		expect(r3.status).toBe("rejected");
		expect(editor.scenes.getScenes().map((s) => s.id)).toEqual(sceneIdsBefore);
		expect(JSON.stringify(editor.scenes.getActiveScene().tracks)).toBe(tracksSnapshot);
		expect(editor.command.depth()).toBe(depthAfterLock);
	});
});

describe("EDIT-20: sparse multi-track Paste Over and explicit replace-range preview/commit", () => {
	const spans = (elements: readonly TimelineElement[]) =>
		[...elements]
			.sort((a, b) => a.startTime - b.startTime)
			.map((el) => ({
				name: el.name,
				start: el.startTime / T,
				end: (el.startTime + el.duration) / T,
				trimStart: el.trimStart / T,
			}));

	test("copying main clips at [0,1) and [3,4) and Paste Over at 10s into a continuous bed replaces [10,11) and [13,14) ONLY; explicit replace-range previews & replaces [10,14)", () => {
		const editor = setupEditor({ magnet: false });
		const mainId = editor.scenes.getActiveScene().tracks.main.id;

		// Source clips at [0,1) and [3,4), plus continuous destination bed [8, 18)
		for (const [name, start, len] of [
			["SrcA", 0, 1],
			["SrcB", 3, 1],
			["Bed", 8, 10],
		] as const) {
			const el = elemUtilsMod.buildElementFromMedia({
				mediaId: `m-${name}`,
				mediaType: "video",
				name,
				duration: sec(len),
				startTime: sec(start),
			});
			editor.timeline.insertElement({
				element: {
					...el,
					sourceDuration: sec(20),
					trimStart: sec(0),
					trimEnd: sec(20 - len),
				} as never,
				placement: { mode: "explicit", trackId: mainId },
			});
		}

		const srcRefs = editor.scenes
			.getActiveScene()
			.tracks.main.elements.filter((e) => e.name === "SrcA" || e.name === "SrcB")
			.map((e) => ({ trackId: mainId, elementId: e.id }));

		editor.selection.setSelectedElements({ elements: srcRefs });
		expect(editor.clipboard.copy()).toBe(true);

		const beforePasteJson = JSON.stringify(editor.scenes.getActiveScene().tracks);

		// 1. Preview sparse overwrite vs whole-range replacement before commit
		const sparsePreview = editor.clipboard.previewOverwrite({ time: sec(10), replaceRange: false });
		expect(sparsePreview).toEqual([
			{ trackId: mainId, start: sec(10), end: sec(11), hatched: true, mode: "over" },
			{ trackId: mainId, start: sec(13), end: sec(14), hatched: true, mode: "over" },
		]);
		expect(pasteMod.getActivePasteOverwritePreview()).toEqual(sparsePreview);

		const rangePreview = editor.clipboard.previewOverwrite({ time: sec(10), replaceRange: true });
		expect(rangePreview).toEqual([
			{ trackId: mainId, start: sec(10), end: sec(14), hatched: true, mode: "replace-range" },
		]);

		// 2. Commit default sparse Paste Over at 10s: [11, 13) bed between them stays intact!
		expect(editor.clipboard.paste({ time: sec(10), mode: "over" })).toBe(true);
		expect(pasteMod.getActivePasteOverwritePreview()).toBeNull();

		const afterSparse = spans(editor.scenes.getActiveScene().tracks.main.elements);
		expect(afterSparse).toEqual([
			{ name: "SrcA", start: 0, end: 1, trimStart: 0 },
			{ name: "SrcB", start: 3, end: 4, trimStart: 0 },
			{ name: "Bed", start: 8, end: 10, trimStart: 0 },
			{ name: "SrcA", start: 10, end: 11, trimStart: 0 },
			{ name: "Bed", start: 11, end: 13, trimStart: 3 }, // 2s bed preserved with exact source trim!
			{ name: "SrcB", start: 13, end: 14, trimStart: 0 },
			{ name: "Bed", start: 14, end: 18, trimStart: 6 },
		]);

		// Undo restores the original contiguous bed and its source trim
		editor.command.undo();
		expect(JSON.stringify(editor.scenes.getActiveScene().tracks)).toBe(beforePasteJson);

		// 3. Explicit replace-range mode replaces full [10, 14) extent
		expect(editor.clipboard.paste({ time: sec(10), mode: "replace-range" })).toBe(true);
		const afterFullRange = spans(editor.scenes.getActiveScene().tracks.main.elements);
		expect(afterFullRange).toEqual([
			{ name: "SrcA", start: 0, end: 1, trimStart: 0 },
			{ name: "SrcB", start: 3, end: 4, trimStart: 0 },
			{ name: "Bed", start: 8, end: 10, trimStart: 0 },
			{ name: "SrcA", start: 10, end: 11, trimStart: 0 },
			{ name: "SrcB", start: 13, end: 14, trimStart: 0 },
			{ name: "Bed", start: 14, end: 18, trimStart: 6 },
		]);
		editor.command.undo();
		expect(JSON.stringify(editor.scenes.getActiveScene().tracks)).toBe(beforePasteJson);
	});

	test("leading overlay offset + sparse V1 & V3 selection + detached sound never wipe untouched intermediate V2 or leading V1 bed", () => {
		const editor = setupEditor({ magnet: false });
		const mainId = editor.scenes.getActiveScene().tracks.main.id;

		// Create V2 (intermediate overlay) and V3 (top overlay)
		const v2Bed = elemUtilsMod.buildElementFromMedia({
			mediaId: "m-v2-bed",
			mediaType: "video",
			name: "V2Bed",
			duration: sec(20),
			startTime: sec(0),
		});
		editor.timeline.insertElement({
			element: { ...v2Bed, sourceDuration: sec(20) } as never,
			placement: { mode: "auto", trackType: "video", newTrack: true },
		});
		const v2TrackId = editor.scenes.getActiveScene().tracks.overlay[0].id;

		// V3 overlay clip at [0, 1) (1 second BEFORE the copied V1 main clip at [1, 2)!) + V3 bed [8, 18)
		const v3Src = elemUtilsMod.buildElementFromMedia({
			mediaId: "m-v3-src",
			mediaType: "video",
			name: "V3Lead",
			duration: sec(1),
			startTime: sec(0),
		});
		editor.timeline.insertElement({
			element: { ...v3Src, sourceDuration: sec(5) } as never,
			placement: { mode: "auto", trackType: "video", newTrack: true },
		});
		const v3TrackId = editor.scenes
			.getActiveScene()
			.tracks.overlay.find((t) => t.id !== v2TrackId)!.id;

		const v3Bed = elemUtilsMod.buildElementFromMedia({
			mediaId: "m-v3-bed",
			mediaType: "video",
			name: "V3Bed",
			duration: sec(10),
			startTime: sec(8),
		});
		editor.timeline.insertElement({
			element: { ...v3Bed, sourceDuration: sec(10) } as never,
			placement: { mode: "explicit", trackId: v3TrackId },
		});

		// V1 leader [0, 1) so V1Main genuinely sits at [1, 2), plus detached lockstep sound + V1 bed [8, 18)
		const v1Leader = elemUtilsMod.buildElementFromMedia({
			mediaId: "m-v1-leader",
			mediaType: "video",
			name: "V1Leader",
			duration: sec(1),
			startTime: sec(0),
		});
		editor.timeline.insertElement({
			element: { ...v1Leader, sourceDuration: sec(5) } as never,
			placement: { mode: "explicit", trackId: mainId },
		});

		const v1Src = elemUtilsMod.buildElementFromMedia({
			mediaId: "m-v1-src",
			mediaType: "video",
			name: "V1Main",
			duration: sec(1),
			startTime: sec(1),
		});
		editor.timeline.insertElement({
			element: { ...v1Src, sourceDuration: sec(5), isSourceAudioEnabled: false } as never,
			placement: { mode: "explicit", trackId: mainId },
		});
		const v1SrcEl = editor.scenes.getActiveScene().tracks.main.elements.find((e) => e.name === "V1Main")!;

		const detachedSound = elemUtilsMod.buildElementFromMedia({
			mediaId: "m-v1-src",
			mediaType: "audio",
			name: "V1DetachedSound",
			duration: sec(1),
			startTime: sec(1),
		});
		editor.timeline.insertElement({
			element: {
				...detachedSound,
				sourceDuration: sec(5),
				detachedFrom: v1SrcEl.id,
			} as never,
			placement: { mode: "auto", trackType: "audio", newTrack: true },
		});

		const v1Bed = elemUtilsMod.buildElementFromMedia({
			mediaId: "m-v1-bed",
			mediaType: "video",
			name: "V1Bed",
			duration: sec(10),
			startTime: sec(8),
		});
		editor.timeline.insertElement({
			element: { ...v1Bed, sourceDuration: sec(10) } as never,
			placement: { mode: "explicit", trackId: mainId },
		});

		const v2BeforeJson = JSON.stringify(
			editor.scenes.getActiveScene().tracks.overlay.find((t) => t.id === v2TrackId),
		);

		// Copy V3Lead [0,1) and V1Main [1,2) (nothing copied from V2!)
		const v3LeadEl = editor.scenes
			.getActiveScene()
			.tracks.overlay.find((t) => t.id === v3TrackId)!
			.elements.find((e) => e.name === "V3Lead")!;
		editor.selection.setSelectedElements({
			elements: [
				{ trackId: mainId, elementId: v1SrcEl.id },
				{ trackId: v3TrackId, elementId: v3LeadEl.id },
			],
		});
		expect(editor.clipboard.copy()).toBe(true);

		// Paste Over at 10s
		expect(editor.clipboard.paste({ time: sec(10), mode: "over" })).toBe(true);

		const tracksAfter = editor.scenes.getActiveScene().tracks;

		// 1. Intermediate untouched V2 track is 100% untouched (unsplit, identical JSON!)
		const v2After = tracksAfter.overlay.find((t) => t.id === v2TrackId)!;
		expect(JSON.stringify(v2After)).toBe(v2BeforeJson);

		// 2. V3 overwrote [10, 11) ONLY
		const v3After = spans(tracksAfter.overlay.find((t) => t.id === v3TrackId)!.elements);
		expect(v3After).toEqual([
			{ name: "V3Lead", start: 0, end: 1, trimStart: 0 },
			{ name: "V3Bed", start: 8, end: 10, trimStart: 0 },
			{ name: "V3Lead", start: 10, end: 11, trimStart: 0 },
			{ name: "V3Bed", start: 11, end: 18, trimStart: 3 },
		]);

		// 3. V1 overwrote [11, 12) ONLY — [10, 11) leading offset on V1 was NOT erased!
		const v1After = spans(tracksAfter.main.elements);
		expect(v1After).toEqual([
			{ name: "V1Leader", start: 0, end: 1, trimStart: 0 },
			{ name: "V1Main", start: 1, end: 2, trimStart: 0 },
			{ name: "V1Bed", start: 8, end: 11, trimStart: 0 }, // [8, 11) kept whole!
			{ name: "V1Main", start: 11, end: 12, trimStart: 0 },
			{ name: "V1Bed", start: 12, end: 18, trimStart: 4 },
		]);

		// 4. Detached sound pasted at [11, 12) and linked to the newly pasted V1Main clip!
		const pastedV1Main = tracksAfter.main.elements.find(
			(e) => e.name === "V1Main" && e.startTime === sec(11),
		)!;
		const pastedAudio = tracksAfter.audio[0].elements.find((e) => e.startTime === sec(11))!;
		expect(pastedAudio).toBeDefined();
		expect(pastedAudio.duration).toBe(sec(1));
		expect("detachedFrom" in pastedAudio && pastedAudio.detachedFrom).toBe(pastedV1Main.id);
	});
});
