import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { press, scrubFixture, t } from "../controllers/__tests__/playhead-fixture";

let f: Awaited<ReturnType<typeof scrubFixture>>;
beforeEach(async () => {
	f = await scrubFixture();
	const tracks = f.config.getSceneTracks();
	tracks.main.elements.push({
		id: "clip", type: "video", name: "clip", mediaId: "media",
		startTime: t(0), duration: t(10), trimStart: t(0), trimEnd: t(0), params: {},
	});
	f.config.getSceneTracks = () => tracks;
	f.config.isSnappingEnabled = () => true;
});
afterEach(() => f.restore());

describe("dragging the playhead near a clip edge (10 s)", () => {
	test("snaps to the edge while snapping is on", () => {
		f.controller.onPlayheadMouseDown(press(50));
		f.fire("mousemove", 9.93 * 50);
		expect(f.seeks.at(-1)).toBe(t(10));
	});

	test("stays where it was dropped (on a frame) with snapping off", () => {
		f.config.isSnappingEnabled = () => false;
		f.controller.onPlayheadMouseDown(press(50));
		f.fire("mousemove", 9.93 * 50);
		expect(f.seeks.at(-1)).toBe(298 * 4000);
	});
});

test("playhead drags seek as pointer seeks to avoid recentering the viewport", () => {
	f.controller.onPlayheadMouseDown(press(50));
	f.fire("mousemove", 150);
	f.fire("mouseup", 150);
	expect(f.pointerFlags).toEqual([true, true]);
	expect(f.isPointerSeek()).toBe(false);
});

test("a dense scrub reuses the same edges and picks up changed tracks and markers", () => {
	const tracks = f.config.getSceneTracks();
	let reads = 0;
	const elements = tracks.main.elements;
	Object.defineProperty(tracks.main, "elements", { get() { reads++; return elements; } });
	const bookmarks = [{ time: t(5) }];
	f.config.getSceneBookmarks = () => bookmarks;
	f.controller.onPlayheadMouseDown(press(50));
	f.fire("mousemove", 497);
	const first = reads;
	expect(first).toBeGreaterThan(0);
	for (let i = 0; i < 100; i++) f.fire("mousemove", 493 + (i % 6));
	expect(reads).toBe(first);
	expect(f.seeks).toEqual([t(10)]);
	const trimmed = { ...tracks, main: { ...tracks.main, elements: [] } };
	f.config.getSceneTracks = () => trimmed;
	f.fire("mousemove", 495);
	expect(f.seeks.at(-1)).toBe(t(9.9));
	f.config.getSceneBookmarks = () => [{ time: t(10.01) }];
	f.fire("mouseup", 495);
	expect(f.views).toEqual([t(10)]);
});
