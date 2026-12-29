import { beforeAll, expect, test } from "bun:test";
import { createElement, isValidElement, type ComponentProps, type ReactElement, type ReactNode } from "react";
import { renderToString } from "react-dom/server";
import { installOpenCutWasm } from "@/commands/__tests__/wasm-setup";
import type { TimelineElement } from "@/timeline";

beforeAll(async () => installOpenCutWasm());

function find(node: ReactNode, predicate: (node: ReactElement) => boolean): ReactElement | undefined {
	if (Array.isArray(node)) {
		for (const child of node) { const found = find(child, predicate); if (found) return found; }
		return;
	}
	if (!isValidElement(node)) return;
	return predicate(node) ? node : find((node.props as {children?: ReactNode}).children, predicate);
}

async function fixture(animated: boolean) {
	const { EditorCore } = await import("@/core");
	const { buildDefaultScene } = await import("@/timeline/scenes");
	const { buildTextElement } = await import("@/timeline/element-utils");
	const { mediaTime } = await import("@/wasm");
	const { resolveAnimationPathValueAtTime } = await import("@/animation");
	const { MultiParamsTab } = await import("../components/multi-params-tab");
	const { InspectorSlider } = await import("../components/inspector-ui");
	const sec = (v: number) => mediaTime({ ticks: v * 120000 });
	EditorCore.reset();
	const editor = EditorCore.getInstance(); editor.save.stop();
	const scene = buildDefaultScene({ name: "Scale ratio QA", isMain: true });
	editor.project.setActiveProject({ project: {
		metadata: { id: "multi-ratio", name: "QA", createdAt: new Date(0), updatedAt: new Date(0) },
		scenes: [scene], currentSceneId: scene.id,
		settings: { fps: { numerator: 30, denominator: 1 }, canvasSize: { width: 1920, height: 1080 }, background: { type: "color", color: "#000000" } },
		version: 1,
	} as never });
	editor.scenes.setScenes({ scenes: [scene], activeSceneId: scene.id });
	const axes = ["transform.scaleX", "transform.scaleY"] as const;
	for (const [name, sx, sy] of [["A", -1, .5], ["B", 2, -1.2]] as const) {
		const clip = buildTextElement({ raw: { name, duration: sec(4) }, startTime: sec(0) });
		editor.timeline.insertElement({ element: { ...clip, params: { ...clip.params, [axes[0]]: sx, [axes[1]]: sy } }, placement: { mode: "auto", trackType: "text", newTrack: true } });
	}
	const refs = editor.scenes.getActiveScene().tracks.overlay.flatMap(track => track.elements.map(element => ({ trackId: track.id, elementId: element.id, name: element.name }))).sort((a, b) => a.name.localeCompare(b.name));
	editor.selection.setSelectedElements({ elements: refs });
	function read(live = false) {
		const tracks = (live && editor.timeline.getPreviewTracks()) || editor.scenes.getActiveScene().tracks;
		return refs.map(ref => ({ trackId: ref.trackId, element: tracks.overlay.find(track => track.id === ref.trackId)!.elements.find(element => element.id === ref.elementId)! }));
	}
	if (animated) {
		editor.timeline.upsertKeyframes({ keyframes: [
			{ ...refs[0], propertyPath: axes[0], time: sec(0), value: -.8 },
			{ ...refs[0], propertyPath: axes[0], time: sec(3), value: -1.2 },
			{ ...refs[0], propertyPath: axes[1], time: sec(0), value: .4 },
			{ ...refs[0], propertyPath: axes[1], time: sec(3), value: .6 },
		] });
		editor.playback.seek({ time: sec(1.5) });
	}
	const values = (clip: TimelineElement, time = editor.playback.getCurrentTime()) => axes.map(propertyPath =>
		Number(Number(resolveAnimationPathValueAtTime({ animations: clip.animations, propertyPath, localTime: time, fallbackValue: clip.params[propertyPath] })).toFixed(7)));
	const state = () => ({ clips: structuredClone(read()), depth: editor.command.depth(), preview: editor.timeline.isPreviewActive() });
	function control() {
		let props!: ComponentProps<typeof InspectorSlider>;
		function Harness() {
			// Like actual PropertiesPanel.livePairs, each inspector render gets the current tentative values.
			const row = find(MultiParamsTab({ items: read(true) }), n => n.type === InspectorSlider && (n.props as ComponentProps<typeof InspectorSlider>).label === "Scale");
			if (!row) throw Error("Actual multi Scale control missing");
			props = row.props as ComponentProps<typeof InspectorSlider>;
			return null;
		}
		renderToString(createElement(Harness));
		return props;
	}
	return { editor, read, values, visible: () => read(true).map(({ element }) => values(element)), state, control, sec };
}

for (const animated of [false, true]) {
	test(`actual multi Scale ${animated ? "animated/static" : "static"} drag preserves signed original aspect ratios after passing through the minimum`, async () => {
		const f = await fixture(animated);
		try {
			const before = f.state();
			expect(f.visible()).toEqual([[-1,.5],[2,-1.2]]);
			f.control().onChange(1);
			expect(f.visible()).toEqual([[-.01,.01],[.01,-.01]]);
			expect(f.state().preview).toBe(true);
			expect(f.state().depth).toBe(before.depth);
			// Re-render after the clamped preview, then drag to the intended final scale.
			f.control().onChange(150);
			expect(f.visible()).toEqual([[-1.5,.75],[1.5,-.9]]);
			f.control().onCommit();
			expect(f.visible()).toEqual([[-1.5,.75],[1.5,-.9]]);
			expect(f.state().depth).toBe(before.depth+1);
			if (animated) {
				const a = f.read()[0].element;
				expect(a.params).toEqual(before.clips[0].element.params);
				expect(f.values(a,f.sec(0))).toEqual([-.8,.4]);
				expect(f.values(a,f.sec(3))).toEqual([-1.2,.6]);
			}
			f.editor.command.undo();
			expect(f.state()).toEqual(before);
			// After an unrelated next gesture, a fresh ratio is derived from the restored committed state.
			f.control().onChange(80);
			expect(f.visible()).toEqual([[-.8,.4],[.8,-.48]]);
			f.control().onCancel?.();
			expect(f.state()).toEqual(before);
		} finally { f.editor.timeline.discardPreview(); f.editor.save.stop(); }
	});
}
