import { beforeAll, describe, expect, test } from "bun:test";
import { installOpenCutWasm } from "@/commands/__tests__/wasm-setup";
import type { MediaAsset } from "@/media/types";
import type { SceneTracks, VideoElement, ImageElement } from "@/timeline";
import { pickVisualMedia, unavailableVisualMediaForExport } from "../visual-media";

let makeElement: typeof import("@/timeline/element-utils").buildElementFromMedia;
let buildDefaultScene: typeof import("@/timeline/scenes").buildDefaultScene;
const S = 120000;
beforeAll(async () => {
	await installOpenCutWasm();
	({ buildElementFromMedia: makeElement } = await import("@/timeline/element-utils"));
	({ buildDefaultScene } = await import("@/timeline/scenes"));
});

function clip(id: string, mediaType: "video" | "image" = "video", start = 0): VideoElement | ImageElement {
	return { ...makeElement({ mediaId: id, mediaType, name: id + ".synthetic", duration: S as never, startTime: start as never }), id: "clip-" + id, sourceDuration: S } as VideoElement | ImageElement;
}
function asset(id: string, type: MediaAsset["type"], url?: string): MediaAsset {
	return { id, name: id, type, url, file: new File(["synthetic"], id), duration: 1 } as MediaAsset;
}
function trackOf(elements: Array<VideoElement | ImageElement>): SceneTracks {
	const scene = buildDefaultScene({ name: "Export", isMain: true });
	return { ...scene.tracks, main: { ...scene.tracks.main, elements } };
}

describe("export visual asset preflight on final tracks", () => {
	test("detects a clip whose stored ID exists but renderer has no usable URL or receives a different media kind", async () => {
		const tracks = trackOf([clip("no-url"), clip("wrong-kind", "image", S), clip("healthy", "video", 2 * S)]);
		const mediaAssets = [asset("no-url", "video"), asset("wrong-kind", "audio", "blob:wrong"), asset("healthy", "video", "blob:ok")];
		const { offlineClips } = await import("@/relink/offline");
		// The old ID-only check cannot catch these, although the actual scene builder drops both.
		expect(offlineClips({ tracks, assets: mediaAssets, rendered: true })).toEqual([]);
		const { buildScene } = await import("../scene-builder");
		const root = buildScene({ tracks, mediaAssets, duration: 3 * S as never, canvasSize: { width: 640, height: 360 }, background: { type: "color", color: "#000" }, isPreview: false });
		expect(root.children.map(node => node.constructor.name)).toEqual(["ColorNode", "VideoNode"]);
		expect(unavailableVisualMediaForExport({ tracks, mediaAssets, duration: 3 * S }).map(m => m.elementId)).toEqual(["clip-no-url", "clip-wrong-kind"]);
	});
	test("does not block hidden tracks/clips, empty intervals or clips outside the already sliced export; muted video still needs its image", () => {
		const visible = clip("visible-missing");
		const hidden = { ...clip("hidden"), hidden: true };
		const outside = clip("after-range", "video", 2 * S);
		const before = clip("before-range", "video", -S);
		const empty = { ...clip("empty"), duration: 0 as never };
		const tracks = trackOf([visible, hidden, outside, before, empty]);
		tracks.main.muted = true;
		tracks.overlay.push({ ...tracks.main, id: "hidden-track", hidden: true, elements: [clip("off-track")] });
		expect(unavailableVisualMediaForExport({ tracks, mediaAssets: [], duration: 2 * S }).map(m => m.elementId)).toEqual(["clip-visible-missing"]);
	});
	test("accurate export twin and preview source stay distinct; a pending twin never discards the usable source", () => {
		const source = { ...asset("source", "video", "blob:source"), neural: { exportId: "accurate" } } as MediaAsset;
		const target = clip("source");
		const ready = asset("accurate", "video", "blob:accurate");
		const map = new Map([[source.id, source], [ready.id, ready]]);
		expect(pickVisualMedia(target, map, true)).toBe(source);
		expect(pickVisualMedia(target, map, false)).toBe(ready);
		const pendingMap = new Map([[source.id, source], [ready.id, { ...ready, url: undefined }]]);
		expect(pickVisualMedia(target, pendingMap, false)).toBe(source);
		expect(unavailableVisualMediaForExport({ tracks: trackOf([target]), mediaAssets: [...pendingMap.values()], duration: S })).toEqual([]);
	});
});
