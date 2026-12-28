import { expect, test } from "bun:test";
import type { DragEvent } from "react";
import { TimelineDragSource } from "@/timeline/drag-source";
import { getTracksTopOffset } from "@/timeline/tracks-offset";
import type { SceneTracks } from "@/timeline/types";
import { TRANSITION_DRAG_MIME } from "@/transitions/components/assets-view";
import { mediaTimeFromSeconds as sec } from "@/wasm";
import { DragDropController } from "../drag-drop-controller";

test("transition drag: cursor accepts a normal cut, rejects a locked row and a too-short neighbor", () => {
	const left = { id: "before", type: "video", startTime: sec({ seconds: 0 }), duration: sec({ seconds: 2 }) };
	const right = { id: "after", type: "video", startTime: sec({ seconds: 2 }), duration: sec({ seconds: 2 }) };
	const main = { type: "video", id: "main", locked: false, elements: [left, right] };
	const tracks = { overlay: [], main, audio: [] } as unknown as SceneTracks;
	const scroll = { getBoundingClientRect: () => ({ left: 0, top: 0 }), scrollLeft: 0, scrollTop: 0 } as unknown as HTMLDivElement;
	const ctl = new DragDropController({ configRef: { current: {
		zoomLevel: 1, getContainerEl: () => null, getHeaderEl: () => null, getTracksScrollEl: () => scroll,
		getActiveProjectFps: () => ({ numerator: 30, denominator: 1 }), getActiveProjectId: () => "p",
		getSceneTracks: () => tracks, getCurrentPlayheadTime: () => sec({ seconds: 0 }), getMediaAssets: () => [],
		dragSource: new TimelineDragSource(), addMediaAsset: async () => null, isSnappingEnabled: () => true,
		executeCommand() {}, insertElement() {}, addClipEffect() {},
	} } });
	const dataTransfer = { types: [TRANSITION_DRAG_MIME], dropEffect: "" };
	const e = { clientX: 100, clientY: getTracksTopOffset()+30, dataTransfer, preventDefault() {} } as unknown as DragEvent;
	const hover = () => {
		ctl.onDragOver(e);
		return [dataTransfer.dropEffect, ctl.dropCut?.toElementId ?? null];
	};
	try {
		expect(hover()).toEqual(["copy", "after"]);
		main.locked = true;
		expect(hover()).toEqual(["none", null]);
		main.locked = false;
		right.duration = sec({ seconds: 0.05 });
		expect(hover()).toEqual(["none", null]);
		right.duration = sec({ seconds: 0.1 });
		expect(hover()).toEqual(["copy", "after"]);
	} finally { ctl.destroy(); }
});
