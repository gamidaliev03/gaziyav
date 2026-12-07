// A clip with its keyframe lanes open makes its row taller. Every hit-test that asks «which row is the pointer
// in» must count it: otherwise the box-select and the drop land on the row above (the lanes are drawn under the
// clip, in the row's own place).
import { beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { installOpenCutWasm } from "@/commands/__tests__/wasm-setup";
import type { DropTarget } from "@/timeline/types";
import type { TimelineElement, TimelineTrack } from "@/timeline/types";
import type { MediaTime } from "@/wasm";

let getDropLineY: typeof import("@/timeline/components/drop-target").getDropLineY;
let getTrackAtY: typeof import("@/timeline/components/drop-target").getTrackAtY;
let getRowExpansionHeight: typeof import("@/timeline/components/track-layout").getRowExpansionHeight;
let getTrackHeight: typeof import("@/timeline/components/track-layout").getTrackHeight;
let useKeyframeLanesStore: typeof import("@/timeline/keyframes/lanes-store").useKeyframeLanesStore;
let useTimelineStore: typeof import("@/timeline/timeline-store").useTimelineStore;

beforeAll(async () => {
	await installOpenCutWasm();
	({ getDropLineY, getTrackAtY } = await import("@/timeline/components/drop-target"));
	({ getRowExpansionHeight, getTrackHeight } = await import("@/timeline/components/track-layout"));
	({ useKeyframeLanesStore } = await import("@/timeline/keyframes/lanes-store"));
	({ useTimelineStore } = await import("@/timeline/timeline-store"));
});

const clip = (id: string) =>
	({
		id,
		type: "video",
		name: id,
		mediaId: "m",
		startTime: 0,
		duration: 1000,
		trimStart: 0,
		trimEnd: 0,
		params: {},
	}) as unknown as TimelineElement;

const track = (id: string, elements: TimelineElement[]) =>
	({ id, type: "video", name: id, elements, muted: false, hidden: false }) as unknown as TimelineTrack;

const dropOn = (trackIndex: number): DropTarget => ({
	trackIndex,
	isNewTrack: false,
	insertPosition: null,
	xPosition: 0 as MediaTime,
	targetElement: null,
});

describe("the rows with open keyframe lanes", () => {
	beforeEach(() => {
		useTimelineStore.setState({ expandedElementIds: new Set<string>() });
		useKeyframeLanesStore.setState({ extra: {}, focus: null });
	});

	test("the row grows by its lanes and the pointer in them is in that row", () => {
		const first = track("t0", [clip("a")]);
		const second = track("t1", [clip("b")]);
		const base = getTrackHeight({ type: "video" });
		const inside = base + 20; // 20 px into the second row
		// without lanes: the pointer is in the second row
		expect(getTrackAtY({ mouseY: inside, tracks: [first, second] })?.trackIndex).toBe(1);

		// the first clip's lane is open: its row grows by two lanes (the lane and the «+» row)
		useKeyframeLanesStore.getState().addLane("a", "transform.scaleX");
		useTimelineStore.setState({ expandedElementIds: new Set(["a"]) });
		expect(getRowExpansionHeight(first)).toBe(48);

		// the same pointer is now in the first row (in its lanes), not in the second
		expect(getTrackAtY({ mouseY: inside, tracks: [first, second] })?.trackIndex).toBe(0);
	});

	test("the drop line of the second row is below the lanes of the first", () => {
		const first = track("t0", [clip("a")]);
		const second = track("t1", [clip("b")]);
		const base = getTrackHeight({ type: "video" });
		expect(getDropLineY({ dropTarget: dropOn(1), tracks: [first, second] })).toBe(base + 6);
		useKeyframeLanesStore.getState().addLane("a", "transform.scaleX");
		useTimelineStore.setState({ expandedElementIds: new Set(["a"]) });
		expect(getDropLineY({ dropTarget: dropOn(1), tracks: [first, second] })).toBe(base + 48 + 6);
	});
});
