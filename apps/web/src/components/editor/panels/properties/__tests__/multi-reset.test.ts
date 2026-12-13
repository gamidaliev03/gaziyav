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

	test("resetting rotation preserves keys committed after the selection rendered, including on undo and redo", () => {
		const { editor, trackId, ids, element, clips, param } = setup();
		editor.timeline.upsertKeyframes({
			keyframes: ids.flatMap((elementId, i) => [
				{ trackId, elementId, propertyPath: "transform.scaleX", time: sec(1), value: 1.2 + i },
				{ trackId, elementId, propertyPath: "opacity", time: sec(1), value: 0.3 + i * 0.5 },
			]),
		});
		const before = ids.map(element);
		const depth = editor.command.depth();
		reset.resetParamsOfClips({
			editor,
			clips,
			entriesFor: (el) => [{ param: param(el, "transform.rotate"), value: 0 }],
		});
		const after = ids.map(element);
		for (const [i, clip] of after.entries()) {
			expect(clip.animations).toEqual({
				"transform.scaleX": before[i].animations?.["transform.scaleX"],
				opacity: before[i].animations?.opacity,
			});
		}
		expect(editor.command.depth()).toBe(depth + 1);
		editor.command.undo();
		expect(ids.map(element)).toEqual(before);
		editor.command.redo();
		expect(ids.map(element)).toEqual(after);
	});

	test("a reset leaves a retimed clip ending between frames and its neighbour in place", () => {
		const { editor, trackId, ids, element, param } = setup();
		editor.command.isRippleEnabled = true;
		const scene = editor.scenes.getActiveScene();
		const main = scene.tracks.main;
		const elements = main.elements.map((clip, i) =>
			i === 0 ? { ...clip, retime: { rate: 1 }, duration: sec(3.99), trimEnd: sec(6.01) } : { ...clip, startTime: sec(3.99) },
		);
		editor.scenes.setScenes({ scenes: [{ ...scene, tracks: { ...scene.tracks, main: { ...main, elements } } }], activeSceneId: scene.id });
		reset.resetParamsOfClips({
			editor,
			clips: ids.map((id) => ({ trackId, element: element(id) })),
			entriesFor: (el) => [{ param: param(el, "transform.rotate"), value: 0 }],
		});
		expect(element(ids[0]).duration).toBe(sec(3.99));
		expect(element(ids[0]).trimEnd).toBe(sec(6.01));
		expect(element(ids[1]).startTime).toBe(sec(3.99));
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

test("a reused parameter row keys against the current clip placement after a move or trim", async () => {
	const { editor, ids, element } = setup();
	const { createElement } = await import("react");
	const { renderToStaticMarkup } = await import("react-dom/server");
	const { useElementPlayhead } = await import("../hooks/use-element-playhead");
	const current = element(ids[1]);
	editor.playback.seek({ time: wasm.mediaTime({ ticks: current.startTime + sec(1) }) });
	function ReusedRow() {
		const live = useElementPlayhead({ elementId: current.id, startTime: sec(15), duration: sec(2) });
		return `${live.isPlayheadWithinElementRange}|${live.localTime}`;
	}
	expect(renderToStaticMarkup(createElement(ReusedRow))).toBe(`true|${sec(1)}`);
});

test("the inspector offers reset for mixed values, a stretched Y axis and keys even at the default", async () => {
	const { clips } = setup();
	const { createElement } = await import("react");
	const { renderToStaticMarkup } = await import("react-dom/server");
	const { MultiParamsTab } = await import("../components/multi-params-tab");
	const items = clips.map(({ trackId, element }, index) => ({
		trackId,
		element: {
			...element,
			animations: { "transform.rotate": element.animations?.["transform.rotate"] },
			params: {
				...element.params,
				"transform.positionX": index * 40,
				"transform.scaleX": -1,
				"transform.scaleY": index ? 1.5 : 1,
				opacity: index ? 0.7 : 1,
			},
		},
	}));
	const html = renderToStaticMarkup(createElement(MultiParamsTab, { items }));
	for (const label of ["Position", "Scale", "Opacity", "Rotate and clear keyframes"]) {
		expect(html).toContain(`aria-label="Reset ${label}"`);
	}
	expect(html).not.toContain('aria-label="Reset Volume"');
	expect(html).not.toContain('tabindex="-1" data-inspector-reset');
});

test("rapid keyboard edits from one render survive the first undo independently", async () => {
	const { applyParamValues } = await import("@/components/editor/panels/properties/hooks/apply-params");
	const { nudgeNumberInput } = await import("@/components/editor/panels/properties/hooks/number-input");
	const { editor, trackId, ids, element, param, value } = setup();
	const clip = element(ids[0]);
	editor.selection.setSelectedElements({ elements: [{ trackId, elementId: clip.id }] });
	const depth = editor.command.depth();
	const edit = (key: string, input: string) => {
		const next = nudgeNumberInput({ input, direction: 1, step: 1, shiftKey: false });
		if (next === null) throw new Error(input);
		applyParamValues({
			editor,
			trackId,
			element: clip,
			entries: [{ param: param(clip, key), value: next }],
			localTime: sec(0),
			isPlayheadWithinElementRange: true,
			commit: true,
		});
	};
	edit("transform.positionX", "19");
	const first = element(clip.id);
	edit("transform.positionY", "39");
	const second = element(clip.id);
	expect(editor.command.depth()).toBe(depth + 2);
	editor.command.undo();
	expect(element(clip.id)).toEqual(first);
	expect(value(element(clip.id), "transform.positionX")).toBe(20);
	editor.command.redo();
	expect(element(clip.id)).toEqual(second);
	expect(value(second, "transform.positionY")).toBe(40);
	expect(value(second, "transform.positionX")).toBe(20);
	expect(second.animations).toEqual(clip.animations);
});
