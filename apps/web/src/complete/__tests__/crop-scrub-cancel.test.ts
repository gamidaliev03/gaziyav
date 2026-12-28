import { beforeAll, expect, test } from "bun:test";
import { createElement, isValidElement, type ComponentProps, type ReactNode } from "react";
import { renderToString } from "react-dom/server";
import { installOpenCutWasm } from "@/commands/__tests__/wasm-setup";
import { cancelInteraction } from "@/editor/cancel-interaction";
import { getChannelEntriesFromData } from "@/animation/channel-data";
import type { TimelineElement } from "@/timeline";

beforeAll(async () => installOpenCutWasm());

async function fixture(animated: boolean) {
	const { EditorCore } = await import("@/core");
	const { buildDefaultScene } = await import("@/timeline/scenes");
	const { buildElementFromMedia } = await import("@/timeline/element-utils");
	const { mediaTime } = await import("@/wasm");
	const { CROP_PARAM_KEYS: crop } = await import("@/timeline/crop");
	const { getInspectorSection } = await import("@/components/editor/panels/properties/slots");
	const { NumberParamField } = await import("@/components/editor/panels/properties/components/property-param-field");
	const UI = await import("@/components/ui/number-field");
	await import("../crop-section");
	const sec = (s: number) => mediaTime({ ticks: s * 120000 });
	EditorCore.reset();
	const editor = EditorCore.getInstance();
	editor.save.stop();
	const scene = buildDefaultScene({ name: "Crop QA", isMain: true });
	editor.project.setActiveProject({ project: {
		metadata: { id: "crop", name: "QA", createdAt: new Date(0), updatedAt: new Date(0) },
		scenes: [scene], currentSceneId: scene.id,
		settings: { fps: { numerator: 30, denominator: 1 }, canvasSize: { width: 1080, height: 1920 },
			background: { type: "color", color: "#000000" } }, version: 1,
	} as never });
	editor.scenes.setScenes({ scenes: [scene], activeSceneId: scene.id });
	const video = buildElementFromMedia({ mediaId: "qa", mediaType: "video", name: "Crop", duration: sec(4), startTime: sec(0) });
	const base = { [crop.x]: .1267, [crop.y]: .1087, [crop.width]: .67, [crop.height]: .7 };
	editor.timeline.insertElement({ element: { ...video, params: { ...video.params, ...base } }, placement: { mode: "explicit", trackId: scene.tracks.main.id } });
	const ref = { trackId: scene.tracks.main.id, elementId: editor.scenes.getActiveScene().tracks.main.elements[0].id };
	const read = () => editor.timeline.getElementsWithTracks({ elements: [ref] })[0].element;
	if (animated) {
		editor.timeline.upsertKeyframes({ keyframes: [
			...Object.entries(base).map(([propertyPath, value]) => ({ ...ref, propertyPath, time: sec(0), value })),
			...Object.entries({ [crop.x]: .153, [crop.y]: .15, [crop.width]: .6, [crop.height]: .68 }).map(([propertyPath, value]) => ({ ...ref, propertyPath, time: sec(2), value })),
		] });
	}
	editor.playback.seek({ time: sec(1) });
	editor.selection.setSelectedElements({ elements: [ref] });
	const preview = () => editor.timeline.getPreviewTracks()!.main.elements[0];
	const keys = (element: TimelineElement) =>
		getChannelEntriesFromData({ data: element.animations?.[crop.x] })[0]?.[1].keys.map(k => [k.time, k.value]);
	function find(node: ReactNode): ComponentProps<typeof NumberParamField> | undefined {
		if (Array.isArray(node)) {
			for (const child of node) {
				const match = find(child); if (match) return match;
			}
			return;
		}
		if (!isValidElement(node)) return;
		if (node.type === NumberParamField) {
			const props = node.props as ComponentProps<typeof NumberParamField>;
			if (props.param.label === "Left side") return props;
		}
		return find((node.props as { children?: ReactNode }).children);
	}
	const control = () => {
		let handlers!: ComponentProps<typeof UI.NumberField>;
		function Harness() {
			const section = getInspectorSection("crop@basic");
			if (!section) throw Error("Actual Cropping section missing");
			const node = section.render({ element: read(), trackId: ref.trackId });
			if (!isValidElement(node) || typeof node.type !== "function") throw Error("Actual CropSection missing");
			const rows = (node.type as (props: unknown) => ReactNode)(node.props);
			const field = find(rows);
			if (!field) throw Error("Actual crop Left side numeric field missing");
			handlers = NumberParamField(field).props;
			return null;
		}
		renderToString(createElement(Harness));
		return handlers;
	};
	return { editor, UI, read, preview, control, keys, crop, sec };
}

for (const animated of [false, true]) for (const interrupt of ["Escape", "pointercancel"] as const) {
	test(`${animated ? "Animated" : "static"} Crop number drag ${interrupt}: exact original geometry and keyframes, no hidden Undo`, async () => {
		const f = await fixture(animated), before = structuredClone(f.read()), depth = f.editor.command.depth();
		const scope = new EventTarget(), prior = Object.getOwnPropertyDescriptor(globalThis, "document");
		Object.defineProperty(globalThis, "document", { configurable: true, value: scope });
		const begin = () => {
			const field = f.control();
			f.UI.beginNumberScrub({
				event: { clientX: 100 }, target: {} as HTMLElement, startValue: Number(field.value),
				dragSensitivity: field.dragSensitivity ?? "default", scrubRanges: field.scrubRanges, scrubClamp: field.scrubClamp,
				onScrub: field.onScrub!, onScrubEnd: field.onScrubEnd, onScrubCancel: field.onScrubCancel,
			});
			scope.dispatchEvent(Object.assign(new Event("pointermove"), { clientX: 120, movementX: 20 }));
		};
		try {
			begin();
			expect(f.editor.timeline.isPreviewActive()).toBe(true);
			expect(f.preview()).not.toEqual(before);
			if (animated) expect(f.keys(f.preview())?.length).toBe(3);
			expect(f.read()).toEqual(before);
			if (interrupt === "Escape") expect(cancelInteraction()).toBe(true);
			else scope.dispatchEvent(new Event("pointercancel"));
			scope.dispatchEvent(Object.assign(new Event("pointermove"), { clientX: 140, movementX: 20 }));
			scope.dispatchEvent(new Event("pointerup"));
			const wasActive = f.editor.timeline.isPreviewActive();
			// An unrelated later edit that commits a pending preview must not save the cancelled geometry or keys.
			f.editor.timeline.commitPreview();
			expect(f.read()).toEqual(before);
			expect(f.editor.command.depth()).toBe(depth);
			expect(wasActive).toBe(false);
			begin();
			scope.dispatchEvent(new Event("pointerup"));
			expect(f.read()).not.toEqual(before);
			if (animated) expect(f.keys(f.read())?.length).toBe(3);
			expect(f.editor.command.depth()).toBe(depth + 1);
			expect(f.editor.timeline.isPreviewActive()).toBe(false);
			f.editor.command.undo();
			expect(f.read()).toEqual(before);
		} finally {
			cancelInteraction();
			if (prior) Object.defineProperty(globalThis, "document", prior);
			else Reflect.deleteProperty(globalThis, "document");
		}
	});
}
