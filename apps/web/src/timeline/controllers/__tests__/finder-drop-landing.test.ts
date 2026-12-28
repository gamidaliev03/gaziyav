import { expect, test } from "bun:test";
import type { DragEvent } from "react";
import type { MediaAsset } from "@/media/types";
import { TimelineDragSource } from "@/timeline/drag-source";
import { getTracksTopOffset } from "@/timeline/tracks-offset";
import type { SceneTracks } from "@/timeline/types";
import { mediaTimeFromSeconds } from "@/wasm";
import { DragDropController } from "../drag-drop-controller";

for (const mode of ["magnet", "shift", "command", "empty", "closed"] as const) {
	test(`Finder release: ${mode} keeps its destination while the file is read`, async () => {
		const file = new File(["placeholder"], "file.png", { type: "image/png" });
		const asset = { id: "pic", file, name: file.name, type: "image" } as MediaAsset;
		const scene = { main: { id: "main", elements: [], type: "video" }, audio: [], overlay:
			mode === "empty" ? [] : [{ id: "upper", elements: [], type: "video" }] } as unknown as SceneTracks;
		const seconds = (n: number) => mediaTimeFromSeconds({ seconds: n });
		let head = seconds(2);
		const placed: number[] = [];
		const scroll = { getBoundingClientRect: () => ({ left: 0, top: 0 }), scrollLeft: 0, scrollTop: 0 } as unknown as HTMLDivElement;
		const controller = new DragDropController({ configRef: { current: {
			zoomLevel: 1, getContainerEl: () => null, getHeaderEl: () => null, getTracksScrollEl: () => scroll,
			getActiveProjectFps: () => ({ numerator: 30, denominator: 1 }), getActiveProjectId: () => "p", getActiveSceneId: () => "s",
			getSceneTracks: () => scene, getCurrentPlayheadTime: () => head, getMediaAssets: () => [asset],
			dragSource: new TimelineDragSource(), addMediaAsset: async () => null, isSnappingEnabled: () => true,
			executeCommand: c => { placed.push((c as unknown as { element: { startTime: number } }).element.startTime); },
			insertElement: () => {}, addClipEffect: () => {},
		} } });
		const raf = Object.getOwnPropertyDescriptor(globalThis, "requestAnimationFrame");
		const frames: FrameRequestCallback[] = [];
		Object.defineProperty(globalThis, "requestAnimationFrame", { configurable: true, value: (cb: FrameRequestCallback) => frames.push(cb) });
		try {
			const e = { clientX: 105, clientY: getTracksTopOffset()+30, shiftKey: mode === "shift", metaKey: mode === "command",
				preventDefault() {}, dataTransfer: { types: ["Files"], items: [{ type: file.type }], files: [file], getData: () => "" } } as unknown as DragEvent;
			controller.onDragOver(e);
			const ghost = controller.dropTarget?.xPosition;
			controller.onDrop(e);
			if (mode === "empty") head = seconds(9);
			if (mode === "closed") controller.destroy();
			await Promise.resolve();
			expect(frames.length).toBeGreaterThan(0);
			while (frames.length) frames.shift()!(0);
			await Bun.sleep(0); // let the actual async import and its microtasks settle
			if (mode === "closed") expect(placed).toEqual([]);
			else if (mode === "empty") expect(placed).toEqual([seconds(2)]);
			else {
				expect(ghost).toEqual(seconds(mode === "magnet" ? 2 : 2.1));
				expect(placed).toEqual([Number(ghost)]);
			}
		} finally {
			controller.destroy();
			if (raf) Object.defineProperty(globalThis, "requestAnimationFrame", raf);
			else Reflect.deleteProperty(globalThis, "requestAnimationFrame");
		}
	});
}
