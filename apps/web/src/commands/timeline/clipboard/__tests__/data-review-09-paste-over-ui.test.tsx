import { afterEach, beforeAll, describe, expect, mock, test } from "bun:test";
import fs from "node:fs";
import path from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { installOpenCutWasm } from "@/commands/__tests__/wasm-setup";
import type { TimelineElement, TimelineTrack } from "@/timeline";
import { BASE_TIMELINE_PIXELS_PER_SECOND } from "@/timeline/scale";
import { mediaTime, TICKS_PER_SECOND } from "@/wasm";

type CoreModule = typeof import("@/core");
type PasteModule = typeof import("@/commands/timeline/clipboard/paste");
type ElementUtilsModule = typeof import("@/timeline/element-utils");
type ScenesModule = typeof import("@/timeline/scenes");
type OverlayModule = typeof import("@/timeline/components/paste-over-preview");

let EditorCore: CoreModule["EditorCore"];
let pasteMod: PasteModule;
let elemUtilsMod: ElementUtilsModule;
let scenesMod: ScenesModule;
let overlayMod: OverlayModule;

const T = TICKS_PER_SECOND;
const sec = (n: number) => mediaTime({ ticks: Math.round(n * T) });

beforeAll(async () => {
	await installOpenCutWasm();
	({ EditorCore } = await import("@/core"));
	pasteMod = await import("@/commands/timeline/clipboard/paste");
	elemUtilsMod = await import("@/timeline/element-utils");
	scenesMod = await import("@/timeline/scenes");
	overlayMod = await import("@/timeline/components/paste-over-preview");
});

afterEach(() => {
	pasteMod.setActivePasteOverwritePreview(null);
	mock.restore();
	EditorCore.getInstance().project.closeProject();
});

function setupContinuousBedTimeline() {
	const editor = EditorCore.getInstance();
	editor.save.stop();
	editor.command.clear();
	editor.command.isRippleEnabled = false;

	const mainScene = scenesMod.buildDefaultScene({ name: "Main", isMain: true });
	const now = new Date("2026-01-01T00:00:00.000Z");
	editor.project.setActiveProject({
		project: {
			metadata: {
				id: `proj-paste-preview-${crypto.randomUUID()}`,
				name: "Paste Preview Test",
				duration: sec(20),
				createdAt: now,
				updatedAt: now,
			},
			scenes: [mainScene],
			currentSceneId: mainScene.id,
			settings: {
				fps: { numerator: 25, denominator: 1 },
				canvasSize: { width: 1920, height: 1080 },
				background: { type: "color", color: "#000000" },
			},
			version: 31,
		},
	});
	editor.scenes.initializeScenes({ scenes: [mainScene], currentSceneId: mainScene.id });
	const mainId = editor.scenes.getActiveScene().tracks.main.id;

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
	editor.playback.seek({ time: sec(10) });

	return { editor, mainId };
}

const spans = (elements: readonly TimelineElement[]) =>
	[...elements]
		.sort((a, b) => a.startTime - b.startTime)
		.map((el) => ({
			name: el.name,
			start: el.startTime / T,
			end: (el.startTime + el.duration) / T,
			trimStart: el.trimStart / T,
		}));

describe("DATA-REVIEW-09: Paste Over visual hatching overlay, explicit Replace Range UI, Escape cancel, and Undo", () => {
	test("renders distinct hatched overlays for sparse Paste Over vs explicit Replace Range with exact pixel geometry", () => {
		const { editor, mainId } = setupContinuousBedTimeline();
		const tracks: TimelineTrack[] = [editor.scenes.getActiveScene().tracks.main];
		const zoomLevel = 2;
		const pps = BASE_TIMELINE_PIXELS_PER_SECOND * zoomLevel;

		// No preview initially -> overlay and bar render empty
		expect(
			renderToStaticMarkup(
				<overlayMod.PasteOverwriteTrackOverlay
					tracks={tracks}
					zoomLevel={zoomLevel}
					rowTop={(idx) => idx * 60}
				/>,
			),
		).toBe("");
		expect(renderToStaticMarkup(<overlayMod.PasteOverwritePreviewBar />)).toBe("");

		let notifications = 0;
		const unsub = pasteMod.subscribePasteOverwritePreview(() => {
			notifications++;
		});
		try {
			// 1. Sparse Paste Over preview: [10,11) and [13,14) ONLY (gap [11,13) unhatched)
			const sparse = editor.clipboard.previewOverwrite({ time: sec(10), replaceRange: false });
			expect(sparse).toHaveLength(2);
			expect(notifications).toBe(1);

			const sparseHtml = renderToStaticMarkup(
				<overlayMod.PasteOverwriteTrackOverlay
					tracks={tracks}
					zoomLevel={zoomLevel}
					rowTop={(idx) => idx * 60}
				/>,
			);
			const sparseBoxes = [...sparseHtml.matchAll(/data-paste-overwrite-range=""/g)];
			expect(sparseBoxes).toHaveLength(2);
			expect(sparseHtml).toContain('data-paste-overwrite-mode="over"');
			expect(sparseHtml).toContain(`data-paste-overwrite-track="${mainId}"`);
			expect(sparseHtml).toContain('data-paste-overwrite-hatched="true"');
			expect(sparseHtml).toContain(`left:${10 * pps}px`);
			expect(sparseHtml).toContain(`left:${13 * pps}px`);
			expect(sparseHtml).toContain(`width:${1 * pps}px`);
			expect(sparseHtml).toContain("repeating-linear-gradient(-45deg, rgba(245, 158, 11");

			const sparseBarHtml = renderToStaticMarkup(<overlayMod.PasteOverwritePreviewBar />);
			expect(sparseBarHtml).toContain('data-paste-overwrite-bar=""');
			expect(sparseBarHtml).toContain('data-paste-overwrite-mode="over"');
			expect(sparseBarHtml).toContain('data-paste-preview-mode="over"');
			expect(sparseBarHtml).toContain('data-paste-preview-mode="replace-range"');
			expect(sparseBarHtml).toContain('data-paste-preview-commit=""');
			expect(sparseBarHtml).toContain('data-paste-preview-cancel=""');
			expect(sparseBarHtml).toContain("gaps stay intact");

			// 2. Explicit Replace Range preview: single contiguous [10,14) band with destructive crimson hatch
			const fullRange = editor.clipboard.previewOverwrite({ time: sec(10), replaceRange: true });
			expect(fullRange).toHaveLength(1);
			expect(notifications).toBe(2);

			const rangeHtml = renderToStaticMarkup(
				<overlayMod.PasteOverwriteTrackOverlay
					tracks={tracks}
					zoomLevel={zoomLevel}
					rowTop={(idx) => idx * 60}
				/>,
			);
			const rangeBoxes = [...rangeHtml.matchAll(/data-paste-overwrite-range=""/g)];
			expect(rangeBoxes).toHaveLength(1);
			expect(rangeHtml).toContain('data-paste-overwrite-mode="replace-range"');
			expect(rangeHtml).toContain(`left:${10 * pps}px`);
			expect(rangeHtml).toContain(`width:${4 * pps}px`);
			expect(rangeHtml).toContain("repeating-linear-gradient(-45deg, rgba(239, 68, 68");

			const rangeBarHtml = renderToStaticMarkup(<overlayMod.PasteOverwritePreviewBar />);
			expect(rangeBarHtml).toContain('data-paste-overwrite-mode="replace-range"');
			expect(rangeBarHtml).toContain("Replaces entire range 10.00s–14.00s");

			// 3. Clearing preview immediately removes visual overlay & bar
			editor.clipboard.clearOverwritePreview();
			expect(notifications).toBe(3);
			expect(
				renderToStaticMarkup(
					<overlayMod.PasteOverwriteTrackOverlay
						tracks={tracks}
						zoomLevel={zoomLevel}
						rowTop={(idx) => idx * 60}
					/>,
				),
			).toBe("");
		} finally {
			unsub();
		}
	});

	test("preview matches committed edit for both sparse and Replace Range modes, Escape/clear cancels cleanly, and Undo restores contiguous bed", () => {
		const { editor } = setupContinuousBedTimeline();
		const beforeJson = JSON.stringify(editor.scenes.getActiveScene().tracks);
		const depthBefore = editor.command.depth();

		// 1. Preview sparse -> Cancel -> zero timeline mutation and zero history entries
		editor.clipboard.previewOverwrite({ time: sec(10), replaceRange: false });
		expect(pasteMod.getActivePasteOverwritePreview()).toHaveLength(2);
		editor.clipboard.clearOverwritePreview();
		expect(pasteMod.getActivePasteOverwritePreview()).toBeNull();
		expect(JSON.stringify(editor.scenes.getActiveScene().tracks)).toBe(beforeJson);
		expect(editor.command.depth()).toBe(depthBefore);

		// 2. Preview sparse -> commitActiveOverwritePreview -> matches sparse plan ([11,13) bed preserved) -> Undo restores bed
		editor.clipboard.previewOverwrite({ time: sec(10), replaceRange: false });
		expect(editor.clipboard.commitActiveOverwritePreview()).toBe("committed");
		expect(pasteMod.getActivePasteOverwritePreview()).toBeNull();
		expect(spans(editor.scenes.getActiveScene().tracks.main.elements)).toEqual([
			{ name: "SrcA", start: 0, end: 1, trimStart: 0 },
			{ name: "SrcB", start: 3, end: 4, trimStart: 0 },
			{ name: "Bed", start: 8, end: 10, trimStart: 0 },
			{ name: "SrcA", start: 10, end: 11, trimStart: 0 },
			{ name: "Bed", start: 11, end: 13, trimStart: 3 },
			{ name: "SrcB", start: 13, end: 14, trimStart: 0 },
			{ name: "Bed", start: 14, end: 18, trimStart: 6 },
		]);
		editor.command.undo();
		expect(JSON.stringify(editor.scenes.getActiveScene().tracks)).toBe(beforeJson);

		// 3. Preview Replace Range -> commitActiveOverwritePreview -> replaces full [10,14) -> Undo restores contiguous bed
		editor.clipboard.previewOverwrite({ time: sec(10), replaceRange: true });
		expect(pasteMod.getActivePasteOverwriteMeta()?.mode).toBe("replace-range");
		expect(editor.clipboard.commitActiveOverwritePreview()).toBe("committed");
		expect(pasteMod.getActivePasteOverwritePreview()).toBeNull();
		expect(spans(editor.scenes.getActiveScene().tracks.main.elements)).toEqual([
			{ name: "SrcA", start: 0, end: 1, trimStart: 0 },
			{ name: "SrcB", start: 3, end: 4, trimStart: 0 },
			{ name: "Bed", start: 8, end: 10, trimStart: 0 },
			{ name: "SrcA", start: 10, end: 11, trimStart: 0 },
			{ name: "SrcB", start: 13, end: 14, trimStart: 0 },
			{ name: "Bed", start: 14, end: 18, trimStart: 6 },
		]);
		editor.command.undo();
		expect(JSON.stringify(editor.scenes.getActiveScene().tracks)).toBe(beforeJson);
	});

	test("counterexamples: locked track blocks preview, clipboard change or insert paste clears stale preview", () => {
		const { editor, mainId } = setupContinuousBedTimeline();

		// 1. Copy clears active preview
		editor.clipboard.previewOverwrite({ time: sec(10), replaceRange: true });
		expect(pasteMod.getActivePasteOverwritePreview()).not.toBeNull();
		editor.clipboard.copy();
		expect(pasteMod.getActivePasteOverwritePreview()).toBeNull();

		// 2. Switching to insert paste clears active preview
		editor.clipboard.previewOverwrite({ time: sec(10), replaceRange: false });
		expect(pasteMod.getActivePasteOverwritePreview()).not.toBeNull();
		editor.clipboard.paste({ time: sec(10), mode: "insert" });
		expect(pasteMod.getActivePasteOverwritePreview()).toBeNull();
		editor.command.undo();

		// 3. Locked destination track refuses preview
		const scene = editor.scenes.getActiveScene();
		editor.timeline.updateTracks({
			...scene.tracks,
			main: { ...scene.tracks.main, locked: true },
		});
		expect(
			editor.clipboard.previewOverwrite({ time: sec(10), replaceRange: false }),
		).toEqual([]);
		expect(pasteMod.getActivePasteOverwritePreview()).toBeNull();
		expect(editor.scenes.getActiveScene().tracks.main.id).toBe(mainId);
	});

	test.each(["project", "tracks", "selection"])("confirming a stale destructive preview cannot overwrite the new %s", (change) => {
		const { editor } = setupContinuousBedTimeline();
		editor.timeline.insertElement({ element: elemUtilsMod.buildElementFromMedia({
			mediaId: "fixture-b", mediaType: "video", name: "Other bed", startTime: sec(8), duration: sec(12),
		}), placement: { mode: "auto", trackType: "video", newTrack: true } });
		const second = editor.scenes.getActiveScene().tracks.overlay[0].id;
		const originalScene = editor.scenes.getActiveScene();
		const source = originalScene.tracks.main.elements[0];
		editor.selection.setSelectedElements({ elements: [{ trackId: originalScene.tracks.main.id, elementId: source.id }] });
		expect(editor.clipboard.previewOverwrite({ time: sec(10), replaceRange: true }).length).toBeGreaterThan(0);
		if (change === "project") {
			const owner = editor.project.getActive();
			// Project duplicates legitimately preserve every scene/track/clip ID.
			editor.project.setActiveProject({ project: { ...owner, metadata: { ...owner.metadata, id: "duplicate-copy" } } });
		} else if (change === "tracks") {
			editor.timeline.insertElement({ element: elemUtilsMod.buildElementFromMedia({
				mediaId: "inserted", mediaType: "image", name: "New edit", duration: sec(2), startTime: sec(21),
			}), placement: { mode: "explicit", trackId: originalScene.tracks.main.id } });
		} else {
			const other = originalScene.tracks.overlay.find(t => t.id === second)!;
			editor.selection.setSelectedElements({ elements: [{ trackId: second, elementId: other.elements[0].id }] });
		}
		const afterChange = JSON.stringify(editor.scenes.getActiveScene().tracks);
		const depth = editor.command.depth();
		expect(editor.clipboard.commitActiveOverwritePreview()).toBe("unchanged");
		expect(JSON.stringify(editor.scenes.getActiveScene().tracks)).toBe(afterChange);
		expect(editor.command.depth()).toBe(depth);
		expect(pasteMod.getActivePasteOverwritePreview()).toBeNull();
	});

	test.each([false, true])("right-click overwrite (whole range=%s) previews and edits only the invoked video lane", (replaceRange) => {
		const { editor, mainId } = setupContinuousBedTimeline();
		editor.timeline.insertElement({ element: elemUtilsMod.buildElementFromMedia({
			mediaId: "other-bed", mediaType: "video", name: "Overlay bed", startTime: sec(8), duration: sec(10),
		}), placement: { mode: "auto", trackType: "video", newTrack: true } });
		const scene = editor.scenes.getActiveScene();
		const trackId = scene.tracks.overlay[0].id;
		const src = scene.tracks.main.elements.find(el => el.name === "SrcA")!;
		editor.selection.setSelectedElements({ elements: [{ trackId: mainId, elementId: src.id }] });
		const selection = editor.selection.getSelectedElements();
		const before = JSON.stringify(scene.tracks);
		const ranges = editor.clipboard.previewOverwrite({ time: sec(10), targetTrackId: trackId, replaceRange });
		expect(ranges.map(r => r.trackId)).toEqual(replaceRange ? [trackId] : [trackId, trackId]);
		expect(editor.selection.getSelectedElements()).toEqual(selection);
		expect(editor.clipboard.commitActiveOverwritePreview()).toBe("committed");
		const after = editor.scenes.getActiveScene().tracks;
		expect(after.main).toEqual(scene.tracks.main);
		expect(after.overlay[0].elements.filter(el => el.name === "SrcA" || el.name === "SrcB")).toHaveLength(2);
		editor.command.undo();
		expect(JSON.stringify(editor.scenes.getActiveScene().tracks)).toBe(before);
	});
	test("an explicit missing or incompatible menu lane cannot redirect replacement onto the selected clip", () => {
		const { editor } = setupContinuousBedTimeline();
		editor.timeline.insertElement({ element: elemUtilsMod.buildElementFromMedia({
			mediaId: "sound", mediaType: "audio", name: "Audio", startTime: sec(8), duration: sec(10),
		}), placement: { mode: "auto", trackType: "audio", newTrack: true } });
		const tracks = editor.scenes.getActiveScene().tracks;
		const original = tracks.main.elements[0];
		editor.selection.setSelectedElements({ elements: [{ trackId: tracks.main.id, elementId: original.id }] });
		for (const trackId of [tracks.audio[0].id, "missing"]) {
			expect(editor.clipboard.previewOverwrite({ time: sec(10), targetTrackId: trackId })).toEqual([]);
			expect(editor.clipboard.commitActiveOverwritePreview()).toBe("unchanged");
			expect(editor.scenes.getActiveScene().tracks).toBe(tracks);
		}
	});

	test("UI consumers wire preview overlay, preview bar, context menus, paste-over action, and Escape cancellation", () => {
		const timelineSrc = fs.readFileSync(
			path.resolve(import.meta.dir, "../../../../timeline/components/index.tsx"),
			"utf8",
		);
		expect(timelineSrc).toContain("PasteOverwriteTrackOverlay");
		expect(timelineSrc).toContain("PasteOverwritePreviewBar");
		expect(timelineSrc).toContain('data-track-menu="paste"');
		expect(timelineSrc).toContain('editor.clipboard.canPasteIntoTrackGap(trackId, pasteTime)');
		expect(timelineSrc).toContain('editor.clipboard.pasteWithStatus({ mode: "insert", targetTrackId: trackId, time: pasteTime })');
		expect(timelineSrc).toContain('data-track-menu="paste-over"');
		expect(timelineSrc).toContain('data-track-menu="paste-replace-range"');

		const clipMenuSrc = fs.readFileSync(
			path.resolve(import.meta.dir, "../../../../extend/clip-menu.tsx"),
			"utf8",
		);
		expect(clipMenuSrc).toContain('data-clip-menu="paste-over"');
		expect(clipMenuSrc).toContain('data-clip-menu="paste-replace-range"');

		const actionsSrc = fs.readFileSync(
			path.resolve(import.meta.dir, "../../../../actions/use-editor-actions.ts"),
			"utf8",
		);
		expect(actionsSrc).toContain("previewOverwrite");
		expect(actionsSrc).toContain("commitActiveOverwritePreview");
		expect(actionsSrc).toContain("clearOverwritePreview");
	});
});
