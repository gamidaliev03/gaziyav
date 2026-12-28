import { beforeAll, expect, test } from "bun:test";
import { createElement, type ComponentProps } from "react";
import { renderToString } from "react-dom/server";
import { installOpenCutWasm } from "@/commands/__tests__/wasm-setup";
import { onlyPlacementChanged } from "@/components/editor/panels/properties/hooks/placement";
import type { TimelineElement } from "@/timeline";

beforeAll(async () => installOpenCutWasm());

for (const animated of [false, true]) for (const trim of [false, true]) {
	test(`${animated ? "Reset animated" : "Edit static"} Opacity after ${trim ? "trim + move" : "move"} retains live placement and neighbour; Undo only changes Opacity`, async () => {
		const { EditorCore } = await import("@/core");
		const { buildDefaultScene } = await import("@/timeline/scenes");
		const { buildElementFromMedia } = await import("@/timeline/element-utils");
		const { getElementParams } = await import("@/params/registry");
		const { ElementParamField } = await import("../components/element-params-tab");
		const { PropertyParamField } = await import("../components/property-param-field");
		const { mediaTime } = await import("@/wasm");
		const sec = (s: number) => mediaTime({ ticks: Math.round(s * 120000) });
		EditorCore.reset();
		const editor = EditorCore.getInstance();
		editor.save.stop();
		const scene = buildDefaultScene({ name: "QA", isMain: true });
		editor.project.setActiveProject({ project: {
			metadata: { id: "placement", name: "QA", createdAt: new Date(0), updatedAt: new Date(0) },
			scenes: [scene], currentSceneId: scene.id,
			settings: { fps: { numerator: 30, denominator: 1 }, canvasSize: { width: 1080, height: 1920 },
				background: { type: "color", color: "#000000" } }, version: 1,
		} as never });
		editor.scenes.setScenes({ scenes: [scene], activeSceneId: scene.id });
		editor.command.isRippleEnabled = false;
		const clip = buildElementFromMedia({ mediaId: "a", mediaType: "video", name: "Clip", duration: sec(4), startTime: sec(0) });
		editor.timeline.insertElement({
			element: { ...clip, params: { ...clip.params, opacity: .4, "transform.positionX": 50 } },
			placement: { mode: "auto", newTrack: true },
		});
		const t = editor.scenes.getActiveScene().tracks;
		const track = t.overlay[0] ?? t.main;
		const ref = { trackId: track.id, elementId: track.elements[0].id };
		const neighbor = buildElementFromMedia({ mediaId: "b", mediaType: "video", name: "Neighbor", duration: sec(2), startTime: sec(8) });
		editor.timeline.insertElement({ element: neighbor, placement: { mode: "explicit", trackId: track.id } });
		const read = () => editor.timeline.getElementsWithTracks({ elements: [ref] })[0].element;
		const tracks = () => editor.scenes.getActiveScene().tracks;
		const readNeighbor = () => [tracks().main, ...tracks().overlay].flatMap<TimelineElement>(tr => tr.elements).find(el => el.name === "Neighbor");
		if (animated) editor.timeline.upsertKeyframes({ keyframes: [
			{ ...ref, propertyPath: "opacity", time: sec(0), value: .2 },
			{ ...ref, propertyPath: "opacity", time: sec(2), value: .8 },
			{ ...ref, propertyPath: "transform.rotate", time: sec(1), value: 15 },
		] });
		// A trim can change animation metadata too; let the panel render those new properties.
		if (trim) editor.timeline.updateElementTrim({ elementId: ref.elementId, trimStart: sec(0), trimEnd: sec(.5), duration: sec(3.5) });
		const stale = read();
		// Real committed MoveElementCommand. The placement-free Inspector SectionView deliberately
		// keeps its old element object as long as only the placement changed.
		editor.timeline.moveElements({ moves: [{ sourceTrackId: ref.trackId, targetTrackId: ref.trackId, elementId: ref.elementId, newStartTime: sec(2) }] });
		const moved = read();
		expect(moved.startTime).toBe(sec(2));
		expect(moved.duration).toBe(sec(trim ? 3.5 : 4));
		expect(onlyPlacementChanged(stale, moved)).toBe(true);
		const unchangedNeighbor = structuredClone(readNeighbor());
		expect(unchangedNeighbor?.name).toBe("Neighbor");
		const placement = (element: TimelineElement) => ({
			start: element.startTime, duration: element.duration, trimStart: element.trimStart, trimEnd: element.trimEnd,
		});
		editor.playback.seek({ time: sec(3) });
		const param = getElementParams({ element: stale }).find(p => p.key === "opacity")!;
		let props!: ComponentProps<typeof PropertyParamField>;
		function Harness() {
			props = ElementParamField({
				element: stale, trackId: ref.trackId, param, baseValue: .4,
				localTime: sec(1), isPlayheadWithinElementRange: true,
			}).props;
			return null;
		}
		renderToString(createElement(Harness));
		const depth = editor.command.depth();
		if (animated) {
			expect(props.keyframe?.isAnimated).toBe(true);
			props.keyframe?.onReset?.();
			expect(read().animations?.opacity).toBeUndefined();
			expect(read().animations?.["transform.rotate"]).toEqual(moved.animations?.["transform.rotate"]);
		} else {
			props.onPreview(.7);
			const previewTrack = editor.timeline.getPreviewTracks();
			const previewClip = [previewTrack!.main, ...previewTrack!.overlay].flatMap<TimelineElement>(tr => tr.elements).find(el => el.id === ref.elementId)!;
			const livePlacement = placement(previewClip);
			// Check committed placement too; an older full element leaked into both preview and saved history.
			props.onCommit();
			expect(livePlacement).toEqual(placement(moved));
		}
		expect(read().params.opacity).toBe(animated ? 1 : .7);
		expect(read().params["transform.positionX"]).toBe(50);
		expect(placement(read())).toEqual(placement(moved));
		expect(readNeighbor()).toEqual(unchangedNeighbor);
		expect(editor.command.depth()).toBe(depth + 1);
		editor.command.undo();
		expect(read()).toEqual(moved);
		expect(readNeighbor()).toEqual(unchangedNeighbor);
	});
}
