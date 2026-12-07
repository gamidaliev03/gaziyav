/* eslint-disable @typescript-eslint/no-unsafe-type-assertion -- DOM/event stand-ins, as in the existing controller tests */
import { beforeAll, expect, test } from "bun:test";
import type { DragEvent } from "react";
import { installOpenCutWasm } from "@/commands/__tests__/wasm-setup";
import type { SceneTracks } from "@/timeline/types";
import { TimelineDragSource } from "@/timeline/drag-source";

let DragDropController: typeof import("@/timeline/controllers/drag-drop-controller").DragDropController;
let DEFAULT_NEW_ELEMENT_DURATION: typeof import("@/timeline/creation").DEFAULT_NEW_ELEMENT_DURATION;
let getTracksTopOffset: typeof import("@/timeline/tracks-offset").getTracksTopOffset;

beforeAll(async () => {
	await installOpenCutWasm();
	({ DragDropController } = await import("@/timeline/controllers/drag-drop-controller"));
	({ DEFAULT_NEW_ELEMENT_DURATION } = await import("@/timeline/creation"));
	({ getTracksTopOffset } = await import("@/timeline/tracks-offset"));
});

test("an audio-first mixed Finder drag previews the picture row and length, where the drop will land", () => {
	const tracks = {
		overlay: [],
		main: { id: "main", type: "video", elements: [] },
		audio: [{ id: "audio", type: "audio", elements: [] }],
	} as unknown as SceneTracks;
	const scroll = {
		getBoundingClientRect: () => ({ left: 0, top: 0 }),
		scrollLeft: 0,
		scrollTop: 0,
	} as unknown as HTMLDivElement;
	const controller = new DragDropController({
		configRef: {
			current: {
				zoomLevel: 1,
				getContainerEl: () => null,
				getHeaderEl: () => null,
				getTracksScrollEl: () => scroll,
				getActiveProjectFps: () => ({ numerator: 30, denominator: 1 }),
				getActiveProjectId: () => "project",
				getSceneTracks: () => tracks,
				getCurrentPlayheadTime: () => 0 as never,
				getMediaAssets: () => [],
				dragSource: new TimelineDragSource(),
				addMediaAsset: async () => null,
				executeCommand: () => {},
				insertElement: () => {},
				addClipEffect: () => {},
				isSnappingEnabled: () => false,
			},
		},
	});
	const dataTransfer = {
		types: ["Files"],
		items: [{ type: "audio/mpeg" }, { type: "video/mp4" }],
		dropEffect: "",
	} as unknown as DataTransfer;
	controller.onDragOver({
		clientX: 100,
		clientY: getTracksTopOffset() + 30,
		dataTransfer,
		preventDefault: () => {},
	} as unknown as DragEvent);

	expect(controller.dropTarget?.trackIndex).toBe(0);
	expect(controller.dropTarget?.isNewTrack).toBe(false);
	expect(controller.dragElementType).toBe("video");
	expect(controller.dropGhost?.duration).toBe(DEFAULT_NEW_ELEMENT_DURATION);
	expect(controller.dropGhost?.count).toBe(2);
	controller.destroy();
});
