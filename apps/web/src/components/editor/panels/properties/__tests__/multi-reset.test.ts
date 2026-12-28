import { beforeAll, describe, expect, test } from "bun:test";
import { installOpenCutWasm } from "@/commands/__tests__/wasm-setup";

// Several clips chosen: the ↺ of a row takes the keys away with it, as it does for one clip. It used to write the
// default as a preview instead: an animated Scale or Rotation kept its key, so the number showed the default and the
// picture kept moving.
let core: typeof import("@/core");
let elements: typeof import("@/timeline/element-utils");
let wasm: typeof import("@/wasm");
let registry: typeof import("@/params/registry");
let reset: typeof import("@/components/editor/panels/properties/hooks/reset-params");

beforeAll(async () => {
	await installOpenCutWasm();
	core = await import("@/core");
	elements = await import("@/timeline/element-utils");
	wasm = await import("@/wasm");
	registry = await import("@/params/registry");
	reset = await import("@/components/editor/panels/properties/hooks/reset-params");
});

const sec = (s: number) => wasm.mediaTime({ ticks: Math.round(s * wasm.TICKS_PER_SECOND) });

/** Two clips on the main track, each scaled and rotated with keys. */
function setup() {
	const { EditorCore } = core;
	EditorCore.reset();
	const editor = EditorCore.getInstance();
	editor.save.stop();
	const { buildDefaultScene } = require("@/timeline/scenes") as typeof import("@/timeline/scenes");
	const scene = buildDefaultScene({ name: "Main", isMain: true });
	editor.project.setActiveProject({
		project: {
			metadata: { id: "mr", name: "MR", createdAt: new Date(0), updatedAt: new Date(0) },
			scenes: [scene],
			currentSceneId: scene.id,
			settings: { fps: { numerator: 30, denominator: 1 }, canvasSize: { width: 1080, height: 1920 }, background: { type: "color", color: "#000000" } },
			version: 1,
		} as unknown as import("@/project/types").TProject,
	});
	editor.scenes.setScenes({ scenes: [scene], activeSceneId: scene.id });
	const trackId = editor.scenes.getActiveScene().tracks.main.id;
	const ids: string[] = [];
	for (const name of ["A", "B"]) {
		const built = elements.buildElementFromMedia({ mediaId: "m", mediaType: "video", name, duration: sec(4), startTime: sec(0) });
		editor.timeline.insertElement({
			element: { ...built, sourceDuration: sec(10), trimEnd: sec(6), params: { ...built.params, "transform.scaleX": 1.5, "transform.scaleY": 1.5 } } as never,
			placement: { mode: "explicit", trackId } as never,
		});
		ids.push(editor.scenes.getActiveScene().tracks.main.elements[editor.scenes.getActiveScene().tracks.main.elements.length - 1].id);
	}
	editor.timeline.upsertKeyframes({
		keyframes: ids.flatMap((elementId) => [
			{ trackId, elementId, propertyPath: "transform.scaleX", time: sec(0), value: 1 },
			{ trackId, elementId, propertyPath: "transform.scaleX", time: sec(2), value: 2 },
			{ trackId, elementId, propertyPath: "transform.rotate", time: sec(0), value: 0 },
		]),
	});
	const element = (id: string) => editor.scenes.getActiveScene().tracks.main.elements.find((e) => e.id === id)!;
	const clips = ids.map((id) => ({ trackId, element: element(id) }));
	const param = (el: import("@/timeline").TimelineElement, key: string) => {
		const found = registry.getElementParams({ element: el }).find((p) => p.key === key);
		if (!found) throw new Error(key);
		return found;
	};
	const value = (el: import("@/timeline").TimelineElement, key: string) => registry.readElementParamValue({ element: el, param: param(el, key) });
	return { editor, trackId, ids, element, clips, param, value };
}

describe("↺ of a row with several clips chosen", () => {
	test("the keys go and the default comes back in every clip, one ⌘Z for all", () => {
		const { editor, ids, element, clips, param, value } = setup();
		const depth = editor.command.depth();
		reset.resetParamsOfClips({
			editor,
			clips,
			entriesFor: (el) => [
				{ param: param(el, "transform.scaleX"), value: param(el, "transform.scaleX").default },
				{ param: param(el, "transform.scaleY"), value: param(el, "transform.scaleY").default },
			],
		});
		for (const id of ids) {
			const el = element(id);
			expect(el.animations?.["transform.scaleX"]).toBeUndefined();
			expect(value(el, "transform.scaleX")).toBe(1);
			expect(value(el, "transform.scaleY")).toBe(1);
			// the other parameter keeps its keys
			expect(el.animations?.["transform.rotate"]).toBeDefined();
		}
		expect(editor.command.depth()).toBe(depth + 1);
		editor.command.undo();
		for (const id of ids) expect(element(id).animations?.["transform.scaleX"]).toBeDefined();
	});

	test("a flip stays a flip (the scale's sign is kept)", () => {
		const { editor, ids, element, clips, param } = setup();
		editor.timeline.updateElements({
			updates: ids.map((id) => ({
				trackId: clips[0].trackId,
				elementId: id,
				patch: { params: { ...element(id).params, "transform.scaleX": -1.5, "transform.scaleY": -1.5 } },
			})),
		});
		reset.resetParamsOfClips({
			editor,
			clips,
			entriesFor: (el) => [{ param: param(el, "transform.scaleX"), value: -Math.abs(Number(param(el, "transform.scaleX").default)) }],
		});
		for (const id of ids) expect(Number(element(id).params["transform.scaleX"])).toBe(-1);
	});
});

// Both clips are at 0° on the playhead, but both are animated. The ↺ must still
// be available: it removes their rotation keys (one Undo for both clips).
test("multi inspector offers reset at the default when any selected clip has keys", async () => {
	const { editor, clips } = setup();
	const { renderToStaticMarkup } = await import("react-dom/server");
	const { createElement } = await import("react");
	const { MultiParamsTab } = await import("../components/multi-params-tab");
	editor.playback.seek({ time: sec(0) });
	const html = renderToStaticMarkup(createElement(MultiParamsTab, { items: clips }));
	const row = html.indexOf('data-inspector-row="transform.rotate"');
	expect(row).toBeGreaterThan(0);
	const nextRow = html.indexOf('data-inspector-row="', row + 1);
	expect(html.slice(row, nextRow < 0 ? undefined : nextRow)).toContain('aria-label="Reset to default"');
});

test("keyframe navigation can enter an animated clip from either side", async () => {
	const { editor, ids, element, trackId } = setup();
	const { keyStepper } = await import("../hooks/apply-params");
	const scene = editor.scenes.getActiveScene();
	const clip = { ...element(ids[0]), startTime: sec(2), duration: sec(4) };
	const following = { ...element(ids[1]), startTime: sec(7) };
	editor.scenes.updateSceneTracks({ tracks: { ...scene.tracks, main: { ...scene.tracks.main, elements: [clip, following] } } });
	editor.timeline.upsertKeyframes({ keyframes: [{
		trackId, elementId: clip.id, propertyPath: "transform.rotate", time: sec(4), value: 45,
	}] });
	const nav = (localTime: ReturnType<typeof sec>) => keyStepper({
		editor, element: element(clip.id), paths: ["transform.rotate"], localTime,
	});
	editor.playback.seek({ time: sec(1) });
	expect(nav(sec(0)).onPrev).toBeUndefined();
	const first = nav(sec(0)).onNext;
	expect(first).toBeDefined();
	first?.();
	expect(editor.playback.getCurrentTime()).toBe(sec(2));

	editor.playback.seek({ time: sec(7) });
	expect(nav(sec(4)).onNext).toBeUndefined();
	const last = nav(sec(4)).onPrev;
	expect(last).toBeDefined();
	last?.();
	expect(editor.playback.getCurrentTime()).toBe(sec(6));
});
