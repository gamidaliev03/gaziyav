import { beforeAll, expect, test } from "bun:test";
import type { DragEvent } from "react";
import { installOpenCutWasm } from "@/commands/__tests__/wasm-setup";
import type { MediaAsset } from "@/media/types";
import { orderedSelection } from "@/selection/state";
import type { DragDropConfig } from "@/timeline/controllers/drag-drop-controller";
import { mediaIndex, mediaInOrder, primaryMediaType } from "@/timeline/drag-media";
import { TimelineDragSource } from "@/timeline/drag-source";
import { getTracksTopOffset } from "@/timeline/tracks-offset";
import type { SceneTracks } from "@/timeline/types";

beforeAll(installOpenCutWasm);

const asset = (id: string, type: MediaAsset["type"]) =>
	({ id, name: id, type, duration: 4 }) as MediaAsset;

for (const count of [64, 128]) {
	test(`one lazy ordering pass for all ${count} selected tiles`, () => {
		const visible = Array.from({ length: count }, (_, index) => String(index));
		const selected = new Set(["folded", ...[...visible].reverse()]);
		let checks = 0;
		const selectedInOrder = orderedSelection(visible, (id) => {
			checks++;
			return selected.has(id);
		});
		expect(checks).toBe(0);
		const snapshot = selectedInOrder();
		for (const _ of visible) expect(selectedInOrder()).toBe(snapshot);
		expect(snapshot).toEqual(visible);
		expect(checks).toBe(count);
	});
}

test("a drag keeps display order when selection changes and never reuses another project's file", () => {
	const ids = orderedSelection(["b", "c", "a"], (id) => id !== "c")();
	const drag = new TimelineDragSource();
	let sent = "";
	drag.begin({
		dataTransfer: { setData: (_: string, data: string) => { sent = data; } } as DataTransfer,
		dragData: { type: "media", mediaType: "audio", id: "a", name: "A", ids },
	});
	try {
		const assets = [asset("a", "audio"), asset("b", "video")];
		const reordered = orderedSelection(["a", "b"], (id) => id === "a")();
		expect(reordered).toEqual(["a"]);
		expect(JSON.parse(sent)).toEqual(drag.getActive());
		expect(JSON.parse(sent).ids).toEqual(["b", "a"]);
		expect(mediaIndex(assets)).toBe(mediaIndex(assets));
		expect(mediaInOrder(assets, ids)).toEqual([assets[1], assets[0]]);
		const replacement = asset("a", "image");
		expect(mediaInOrder([replacement], ids)).toEqual([replacement]);
		const payload = drag.getActive();
		if (payload?.type !== "media") throw new Error("missing payload");
		expect(primaryMediaType(assets, payload)).toBe("video");
		expect(primaryMediaType([assets[0]], payload)).toBe("audio");
		expect(primaryMediaType([replacement], payload)).toBe("image");
	} finally {
		drag.end();
	}
});

test("the mixed stack ghost fits the visuals, and a locked main track does not offer insertion", async () => {
	const { DragDropController } = await import("@/timeline/controllers/drag-drop-controller");
	const { getTrackHeight } = await import("@/timeline/components/track-layout");
	const { TICKS_PER_SECOND } = await import("@/wasm");
	const assets = [asset("a", "audio"), asset("b", "video")];
	const tracks = {
		main: { id: "main", type: "video", elements: [{ id: "v", type: "video", startTime: 0, duration: 5 * TICKS_PER_SECOND }] },
		overlay: [], audio: [],
	} as unknown as SceneTracks;
	const config = {
		zoomLevel: 1, getHeaderEl: () => null, getTracksScrollEl: () => null,
		getContainerEl: () => ({ getBoundingClientRect: () => ({ left: 0, top: 0 }) }),
		getSceneTracks: () => tracks, getMediaAssets: () => assets,
		getCurrentPlayheadTime: () => 0, getActiveProjectFps: () => null, isSnappingEnabled: () => false,
		dragSource: { getActive: () => ({ type: "media", id: "a", mediaType: "audio", ids: ["a", "b"] }) },
	} as unknown as DragDropConfig;
	const controller = new DragDropController({ configRef: { current: config } });
	const event = {
		preventDefault() {}, dataTransfer: { types: [] }, clientX: 20,
		clientY: getTracksTopOffset() + getTrackHeight({ type: "video" }) / 2,
	} as unknown as DragEvent;
	controller.onDragOver(event);
	expect(controller.dragElementType).toBe("video");
	expect(controller.dropGhost?.count).toBe(2);
	expect(Number(controller.dropGhost?.duration)).toBe(4 * TICKS_PER_SECOND);
	expect(controller.dropTarget?.insertOnMain).toBe(true);
	tracks.main.locked = true;
	controller.onDragOver(event);
	expect(controller.dropTarget?.insertOnMain).toBeFalsy();
	expect(controller.dropTarget?.isNewTrack).toBe(true);
	controller.destroy();
});
