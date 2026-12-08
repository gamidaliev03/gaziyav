import { beforeAll, expect, test } from "bun:test";
import { installOpenCutWasm } from "@/commands/__tests__/wasm-setup";
import type { EditorCore } from "@/core";
import type { SceneTracks, VideoElement } from "@/timeline";
import type { MediaTime } from "@/wasm";

let bounds: typeof import("@/preview/element-bounds");
let TimelineManager: typeof import("@/core/managers/timeline-manager").TimelineManager;
let buildDefaultScene: typeof import("@/timeline/scenes").buildDefaultScene;
let buildElementFromMedia: typeof import("@/timeline/element-utils").buildElementFromMedia;
beforeAll(async () => {
	await installOpenCutWasm();
	bounds = await import("@/preview/element-bounds");
	({ TimelineManager } = await import("@/core/managers/timeline-manager"));
	({ buildDefaultScene } = await import("@/timeline/scenes"));
	({ buildElementFromMedia } = await import("@/timeline/element-utils"));
});

const ticks = (n: number) => n as MediaTime;
function film() {
	const tracks = buildDefaultScene({ name: "Film", isMain: true }).tracks;
	const clip = {
		...buildElementFromMedia({ mediaId: "camera", mediaType: "video", name: "Camera", duration: ticks(6000), startTime: ticks(1000) }),
		id: "graded",
	} as VideoElement;
	return { ...tracks, main: { ...tracks.main, elements: [clip] } };
}
test("selected clip bounds match hit testing across clip edges and track visibility", () => {
	const tracks = film();
	const selection = { trackId: tracks.main.id, elementId: "graded" };
	for (const hidden of [false, true]) {
		for (const currentTime of [0, 1000, 3500, 6999, 7000]) {
			const state = { tracks: { ...tracks, main: { ...tracks.main, hidden } }, currentTime, canvasSize: { width: 1920, height: 1080 }, mediaAssets: [] };
			const expected = bounds.getVisibleElementsWithBounds(state).find((entry) => entry.elementId === selection.elementId);
			expect(bounds.getVisibleElementWithBounds({ ...state, selection })).toEqual(expected ?? null);
		}
	}
});
test("playback duration follows trim, undo and scene changes", () => {
	const initial = film();
	let tracks: SceneTracks = initial;
	const manager = new TimelineManager({ scenes: { getActiveSceneOrNull: () => ({ tracks }) } } as unknown as EditorCore);
	expect(manager.getTotalDuration()).toBe(ticks(7000));
	expect(manager.getTotalDuration()).toBe(ticks(7000));
	tracks = { ...initial, main: { ...initial.main, elements: initial.main.elements.map((clip) => ({ ...clip, duration: ticks(2000) })) } };
	expect(manager.getTotalDuration()).toBe(ticks(3000));
	tracks = initial;
	expect(manager.getTotalDuration()).toBe(ticks(7000));
	tracks = buildDefaultScene({ name: "Empty", isMain: false }).tracks;
	expect(manager.getTotalDuration()).toBe(ticks(0));
});
