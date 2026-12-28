import { beforeAll, expect, test } from "bun:test";
import { createElement, isValidElement, type ComponentProps, type ReactNode } from "react";
import { renderToString } from "react-dom/server";
import { installOpenCutWasm } from "@/commands/__tests__/wasm-setup";
import { onlyPlacementChanged } from "@/components/editor/panels/properties/hooks/placement";
import type { TimelineElement } from "@/timeline";
import { getChannelEntriesFromData } from "@/animation/channel-data";

beforeAll(async () => installOpenCutWasm());

const opacityKeys = (element: TimelineElement) =>
	getChannelEntriesFromData({ data: element.animations?.opacity })[0]?.[1].keys.map(k => [k.time, k.value]);

async function fixture(mode: "edit" | "add" | "remove" | "preview") {
	const { EditorCore } = await import("@/core");
	const { buildDefaultScene } = await import("@/timeline/scenes");
	const { buildElementFromMedia } = await import("@/timeline/element-utils");
	const { ParamRows, ElementParamField } = await import("../components/element-params-tab");
	const { PropertyParamField } = await import("../components/property-param-field");
	const { mediaTime } = await import("@/wasm");
	const sec = (s: number) => mediaTime({ ticks: s * 120000 });
	EditorCore.reset();
	const editor = EditorCore.getInstance();
	editor.save.stop();
	const scene = buildDefaultScene({ name: "Playhead QA", isMain: true });
	editor.project.setActiveProject({ project: {
		metadata: { id: "playhead", name: "QA", createdAt: new Date(0), updatedAt: new Date(0) },
		scenes: [scene], currentSceneId: scene.id,
		settings: { fps: { numerator: 30, denominator: 1 }, canvasSize: { width: 1080, height: 1920 }, background: { type: "color", color: "#000000" } },
		version: 1,
	} as never });
	editor.scenes.setScenes({ scenes: [scene], activeSceneId: scene.id });
	editor.command.isRippleEnabled = false;
	const clip = buildElementFromMedia({ mediaId: "a", mediaType: "video", name: "Clip", duration: sec(4), startTime: sec(0) });
	editor.timeline.insertElement({ element: { ...clip, params: { ...clip.params, opacity: .4 } }, placement: { mode: "auto", newTrack: true } });
	const t = editor.scenes.getActiveScene().tracks;
	const track = t.overlay[0] ?? t.main;
	const ref = { trackId: track.id, elementId: track.elements[0].id };
	const neighbor = buildElementFromMedia({ mediaId: "b", mediaType: "video", name: "Neighbor", duration: sec(2), startTime: sec(12) });
	editor.timeline.insertElement({ element: neighbor, placement: { mode: "explicit", trackId: track.id } });
	if (mode !== "add") editor.timeline.upsertKeyframes({ keyframes: [
		{ ...ref, propertyPath: "opacity", time: sec(0), value: .2 },
		{ ...ref, propertyPath: "opacity", time: sec(2), value: .8 },
		{ ...ref, propertyPath: "transform.rotate", time: sec(1), value: 15 },
		...(mode === "remove" ? [{ ...ref, propertyPath: "opacity", time: sec(1), value: .6 }] : []),
	] });
	const tracks = () => editor.scenes.getActiveScene().tracks;
	const read = () => editor.timeline.getElementsWithTracks({ elements: [ref] })[0].element;
	const readNeighbor = () => [tracks().main, ...tracks().overlay].flatMap<TimelineElement>(tr => tr.elements).find(el => el.name === "Neighbor");
	const stale = read();
	const newStart = mode === "add" ? 6 : 2;
	editor.timeline.moveElements({ moves: [{ sourceTrackId: ref.trackId, targetTrackId: ref.trackId, elementId: ref.elementId, newStartTime: sec(newStart) }] });
	const moved = read();
	expect(moved.startTime).toBe(sec(newStart));
	expect(onlyPlacementChanged(stale, moved)).toBe(true);
	editor.playback.seek({ time: sec(newStart + 1) });
	const priorNeighbor = structuredClone(readNeighbor());
	expect(priorNeighbor?.name).toBe("Neighbor");

	const control = () => {
		let props!: ComponentProps<typeof PropertyParamField>;
		let row!: ComponentProps<typeof ElementParamField>;
		function find(n: ReactNode): ComponentProps<typeof ElementParamField> | undefined {
			if (Array.isArray(n)) {
				for (const child of n) { const r = find(child); if (r) return r; }
				return;
			}
			if (!isValidElement(n)) return;
			if (n.type === ElementParamField) return n.props as ComponentProps<typeof ElementParamField>;
			return find((n.props as { children?: ReactNode }).children);
		}
		function Harness() {
			// This is the actual placement-free ParamRows path, not a supplied localTime.
			row = find(ParamRows({
				element: stale, trackId: ref.trackId,
				rows: [{ key: "opacity", label: "Opacity", unit: "%", override: { min: 0, max: 100, step: 1, displayMultiplier: 100 } }],
			}))!;
			props = ElementParamField(row).props;
			return null;
		}
		renderToString(createElement(Harness));
		return { props, row };
	};
	return { editor, sec, ref, read, readNeighbor, priorNeighbor, moved, control };
}

test("animated Opacity edit after move displays the actual in-between value and adds a key at the true local frame", async () => {
	const f = await fixture("edit");
	const { props, row } = f.control(), depth = f.editor.command.depth();
	props.onPreview(.7);
	props.onCommit();
	const saved = f.read();
	expect(opacityKeys(saved)).toEqual([
		[f.sec(0), .2], [f.sec(1), .7], [f.sec(2), .8],
	]);
	expect(props.value).toBeCloseTo(.5, 6);
	expect(row.localTime).toBe(f.sec(1));
	expect(saved.startTime).toBe(f.sec(2));
	expect(saved.animations?.["transform.rotate"]).toEqual(f.moved.animations?.["transform.rotate"]);
	expect(f.readNeighbor()).toEqual(f.priorNeighbor);
	expect(f.editor.command.depth()).toBe(depth + 1);
	f.editor.command.undo();
	expect(f.read()).toEqual(f.moved);
	expect(f.readNeighbor()).toEqual(f.priorNeighbor);
});

test("diamond is enabled inside the moved clip even when it lies entirely beyond its old place", async () => {
	const f = await fixture("add");
	const { props, row } = f.control(), depth = f.editor.command.depth();
	props.keyframe?.onToggle?.();
	expect(opacityKeys(f.read())).toEqual([[f.sec(1), .4]]);
	expect(props.keyframe?.isDisabled).toBe(false);
	expect(row.localTime).toBe(f.sec(1));
	expect(f.read().startTime).toBe(f.sec(6));
	expect(f.editor.command.depth()).toBe(depth + 1);
	expect(f.readNeighbor()).toEqual(f.priorNeighbor);
	f.editor.command.undo();
	expect(f.read()).toEqual(f.moved);
});

test("a moved animated clip's active diamond removes the actual key at the current frame, not another key", async () => {
	const f = await fixture("remove");
	const { props, row } = f.control(), depth = f.editor.command.depth();
	props.keyframe?.onToggle?.();
	expect(opacityKeys(f.read())).toEqual([[f.sec(0), .2], [f.sec(2), .8]]);
	expect(props.keyframe?.isActive).toBe(true);
	expect(row.localTime).toBe(f.sec(1));
	expect(f.read().animations?.["transform.rotate"]).toEqual(f.moved.animations?.["transform.rotate"]);
	expect(f.readNeighbor()).toEqual(f.priorNeighbor);
	expect(f.editor.command.depth()).toBe(depth + 1);
	f.editor.command.undo();
	expect(f.read()).toEqual(f.moved);
});

test("read the latest committed place but not a live drag preview's tentative position", async () => {
	const f = await fixture("preview"), depth = f.editor.command.depth();
	f.editor.timeline.previewElements({ updates: [{ ...f.ref, updates: { startTime: f.sec(8) } }] });
	const { row, props } = f.control();
	expect(f.editor.timeline.isPreviewActive()).toBe(true);
	expect(row.localTime).toBe(f.sec(1));
	expect(row.isPlayheadWithinElementRange).toBe(true);
	expect(props.value).toBeCloseTo(.5, 6);
	expect(f.read()).toEqual(f.moved);
	expect(f.readNeighbor()).toEqual(f.priorNeighbor);
	expect(f.editor.command.depth()).toBe(depth);
	f.editor.timeline.discardPreview();
	expect(f.read()).toEqual(f.moved);
});
