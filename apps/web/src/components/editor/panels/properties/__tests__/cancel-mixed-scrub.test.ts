import { beforeAll, expect, test } from "bun:test";
import { installOpenCutWasm } from "@/commands/__tests__/wasm-setup";
import { cancelInteraction } from "@/editor/cancel-interaction";
import { labelScrub } from "../hooks/label-scrub";
import type { TProject } from "@/project/types";
import type { TimelineElement } from "@/timeline";

let core: typeof import("@/core");
let scenes: typeof import("@/timeline/scenes");
let ui: typeof import("@/components/ui/number-field");
beforeAll(async () => {
	await installOpenCutWasm();
	core = await import("@/core");
	scenes = await import("@/timeline/scenes");
	ui = await import("@/components/ui/number-field");
});

// Esc on a drag previews changes to *both* clips. It must discard the transaction,
// not write the first clip's original value to both and leave an overlay behind.
for (const handle of ["label", "field"] as const) for (const interrupt of ["Escape", "pointercancel"] as const) {
	test(`cancel mixed ${handle} with ${interrupt}: keep both clips, including after the next commit`, () => {
		core.EditorCore.reset();
		const editor = core.EditorCore.getInstance();
		editor.save.stop();
		const main = scenes.buildDefaultScene({ name: "Test", isMain: true });
		editor.project.setActiveProject({ project: {
			metadata: { id: "cancel", name: "QA", createdAt: new Date(0), updatedAt: new Date(0) },
			scenes: [main], currentSceneId: main.id,
			settings: { fps: { numerator: 30, denominator: 1 }, canvasSize: { width: 16, height: 16 }, background: { type: "color", color: "#000000" } }, version: 1,
		} as unknown as TProject });
		editor.scenes.setScenes({ scenes: [main], activeSceneId: main.id });
		const clip = (id: string, x: number, startTime: number) => ({
			id, name: id, type: "text", startTime, duration: 120000, trimStart: 0, trimEnd: 0,
			params: { content: id, "transform.positionX": x },
		}) as unknown as typeof main.tracks.main.elements[number];
		const elements = [clip("left", 10, 0), clip("right", 70, 120000)];
		editor.scenes.updateSceneTracks({ tracks: { ...main.tracks, main: { ...main.tracks.main, elements } } });
		const trackId = main.tracks.main.id;
		const depth = editor.command.depth();
		const scope = new EventTarget();
		const oldDocument = Object.getOwnPropertyDescriptor(globalThis, "document");
		const target = {} as HTMLElement;
		Object.defineProperty(globalThis, "document", { configurable: true, value: scope });
		const previewBoth = (value: number) => editor.timeline.previewElements({ updates: elements.map(el => ({
			trackId, elementId: el.id, updates: { params: { "transform.positionX": value } } as Partial<TimelineElement>,
		})) });
		const cancel = () => editor.timeline.discardPreview();
		const commit = () => editor.timeline.commitPreview();
		try {
			if (handle === "label") {
				labelScrub({ value: 10, perPixel: 1, onPreview: previewBoth, onCommit: commit, onCancel: cancel })!({
					button: 0, clientX: 0, currentTarget: target, preventDefault() {},
				} as never);
			} else {
				// A mixed field's handle returns pixels, translated from the first clip's value.
				ui.beginNumberScrub({ event: { clientX: 0 }, startValue: 0, target, dragSensitivity: "default",
					onScrub: px => previewBoth(10 + px), onScrubEnd: commit, onScrubCancel: cancel });
			}
			scope.dispatchEvent(Object.assign(new Event("pointermove"), { movementX: 5, clientX: 5 }));
			expect(editor.timeline.getPreviewTracks()?.main.elements.map(el => el.params["transform.positionX"])).toEqual([15, 15]);
			if (interrupt === "Escape") expect(cancelInteraction()).toBe(true);
			else scope.dispatchEvent(new Event("pointercancel"));
			scope.dispatchEvent(Object.assign(new Event("pointermove"), { movementX: 10, clientX: 15 }));
			scope.dispatchEvent(new Event("pointerup"));
			commit(); // a later blur must not commit the cancelled gesture
			expect(editor.scenes.getActiveScene().tracks.main.elements.map(el => el.params["transform.positionX"])).toEqual([10, 70]);
			expect(editor.timeline.isPreviewActive()).toBe(false);
			expect(editor.command.depth()).toBe(depth);
		} finally {
			cancelInteraction();
			if (oldDocument) Object.defineProperty(globalThis, "document", oldDocument);
			else Reflect.deleteProperty(globalThis, "document");
		}
	});
}

test("reset remains visible for mixed values, even if clip one is already at its default", async () => {
	const { PropertyParamField } = await import("../components/property-param-field");
	const { renderToStaticMarkup } = await import("react-dom/server");
	const { createElement } = await import("react");
	const show = (mixed: boolean) => renderToStaticMarkup(createElement(PropertyParamField, {
		param: { key: "muted", type: "boolean", label: "Mute", default: false },
		value: false, mixed, onPreview() {}, onCommit() {}, onReset() {},
	}));
	expect(show(false)).not.toContain('aria-label="Reset to default"');
	expect(show(true)).toContain('aria-label="Reset to default"');
});

test("mixed numeric values are translated without changing an actual number", async () => {
	const { NumberParamField } = await import("../components/property-param-field");
	const { setLanguage, useLang } = await import("@/i18n");
	const { renderToStaticMarkup } = await import("react-dom/server");
	const { createElement } = await import("react");
	const prior = useLang.getState().choice;
	const show = (mixed: boolean) => renderToStaticMarkup(createElement(NumberParamField, {
		param: { key: "opacity", type: "number", label: "Opacity", default: 1, min: 0, max: 1, step: 1 },
		value: 1, mixed, onPreview() {}, onCommit() {},
	}));
	try {
		setLanguage("ru");
		expect(show(true)).toContain('value="Разные"');
		expect(show(false)).toContain('value="1"');
		setLanguage("en");
		expect(show(true)).toContain('value="Mixed"');
	} finally { setLanguage(prior); }
});


test("selection change detaches the focused draft, not a new clip or Undo history", async () => {
	const { watchDraftSelection } = await import("../hooks/draft-selection");
	core.EditorCore.reset();
	const editor = core.EditorCore.getInstance();
	editor.save.stop();
	const main = scenes.buildDefaultScene({ name: "Draft QA", isMain: true });
	editor.project.setActiveProject({ project: {
		metadata: { id: "draft-select", name: "QA", createdAt: new Date(0), updatedAt: new Date(0) },
		scenes: [main], currentSceneId: main.id,
		settings: { fps: { numerator: 30, denominator: 1 }, canvasSize: { width: 16, height: 16 }, background: { type: "color", color: "#000000" } }, version: 1,
	} as unknown as TProject });
	editor.scenes.setScenes({ scenes: [main], activeSceneId: main.id });
	const clip = (id: string, x: number, startTime: number) => ({
		id, name: id, type: "text", startTime, duration: 120000, trimStart: 0, trimEnd: 0,
		params: { content: id, "transform.positionX": x },
	}) as unknown as typeof main.tracks.main.elements[number];
	editor.scenes.updateSceneTracks({ tracks: { ...main.tracks, main: { ...main.tracks.main, elements: [clip("left", 10, 0), clip("right", 70, 120000)] } } });
	const trackId = main.tracks.main.id;
	const select = (elementId: string) => editor.selection.setSelectedElements({ elements: [{ trackId, elementId }] });
	const committed = () => editor.scenes.getActiveScene().tracks.main.elements.map(el => el.params["transform.positionX"]);
	const preview = () => editor.timeline.previewElements({
		updates: [{ trackId, elementId: "left", updates: { params: { "transform.positionX": 25 } } }],
	});
	select("left");
	const before = editor.command.depth();
	let cancelled = 0;
	const release = watchDraftSelection({ selection: editor.selection, onChanged: () => {
		cancelled++;
		editor.timeline.discardPreview();
	} });
	preview();
	select("left"); // Selection notifications with the same identifiers are harmless.
	expect(cancelled).toBe(0);
	expect(editor.timeline.isPreviewActive()).toBe(true);
	select("right"); // API, navigation, or Undo changed the selection without a normal blur.
	expect(cancelled).toBe(1);
	expect(editor.timeline.isPreviewActive()).toBe(false);
	editor.timeline.commitPreview(); // stale blur must not save the discarded edit
	expect(committed()).toEqual([10, 70]);
	expect(editor.command.depth()).toBe(before);
	select("left");
	expect(cancelled).toBe(1); // subscription removed on first scope change
	release();

	// Ordinary click: blur first commits the left clip, then selection changes.
	const stop = watchDraftSelection({ selection: editor.selection, onChanged: () => { cancelled++; } });
	preview();
	stop();
	editor.timeline.commitPreview();
	select("right");
	expect(cancelled).toBe(1);
	expect(committed()).toEqual([25, 70]);
	expect(editor.command.depth()).toBe(before + 1);
	editor.command.undo();
	expect(committed()).toEqual([10, 70]);
});
