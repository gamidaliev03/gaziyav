import { beforeAll, expect, test } from "bun:test";
import { createElement, isValidElement, type ComponentProps, type ReactNode } from "react";
import { renderToString } from "react-dom/server";
import { installOpenCutWasm } from "@/commands/__tests__/wasm-setup";
import type { SceneTracks, VideoElement, TimelineElement } from "@/timeline/types";
import type { TProject } from "@/project/types";
import type { SpeedCurve } from "../types";

beforeAll(async () => installOpenCutWasm());

async function fixture(magnetic: boolean, linked: boolean) {
	const { EditorCore } = await import("@/core");
	const { buildDefaultScene } = await import("@/timeline/scenes");
	const { buildCurve, getCurveTable } = await import("@/retime/curve");
	const { mediaTime } = await import("@/wasm");
	const { SpeedRampSection } = await import("../components/speed-sections");
	const { SpeedCurveEditor } = await import("../components/speed-curve-editor");
	const S = 120000;
	EditorCore.reset();
	const editor = EditorCore.getInstance();
	editor.save.stop();
	const scene = buildDefaultScene({ name: "Ramp QA", isMain: true });
	const curve = buildCurve("montage");
	const rate = getCurveTable(curve).rate;
	// Eight seconds of source in a real six-point Montage ramp.
	const duration = Math.round(8*S/rate);
	const a = { id: "ramp", type: "video", name: "Ramp", mediaId: "a", startTime: 0, duration,
		sourceDuration: 8*S, trimStart: 0, trimEnd: 0, params: {}, isSourceAudioEnabled: true,
		retime: { mode: "curve", curve, rate, maintainPitch: true } };
	const b = { id: "next", type: "video", name: "Neighbour", mediaId: "b", startTime: magnetic ? duration : 9*S,
		duration: 4*S, sourceDuration: 4*S, trimStart: 0, trimEnd: 0, params: {}, isSourceAudioEnabled: true };
	const sound = { ...b, id: "sound", type: "audio", sourceType: "upload" };
	scene.tracks = {
		main: { ...scene.tracks.main, elements: [a, b] },
		overlay: [{ id: "overlay", type: "video", elements: [{ ...b, id: "still", type: "image" }] }],
		audio: [{ id: "audio", type: "audio", elements: [sound] }],
	} as unknown as SceneTracks;
	const project = {
		metadata: { id: "preview", name: "Preview", createdAt: new Date(0), updatedAt: new Date(0) },
		scenes: [scene], currentSceneId: scene.id, version: 1,
		settings: { fps: { numerator: 30, denominator: 1 }, canvasSize: { width: 720, height: 1280 }, background: { type: "color", color: "#000000" } },
	} as unknown as TProject;
	editor.project.setActiveProject({ project });
	editor.scenes.setScenes({ scenes: [scene], activeSceneId: scene.id });
	editor.command.isRippleEnabled = magnetic;
	editor.command.linkage = { enabled: linked, kinds: ["overlay", "audio"] };
	const ref = { trackId: scene.tracks.main.id, elementId: a.id };
	editor.selection.setSelectedElements({ elements: [ref] });
	editor.timeline.upsertKeyframes({ keyframes: [
		{ ...ref, propertyPath: "opacity", time: mediaTime({ ticks: S }), value: .4 },
		{ ...ref, propertyPath: "opacity", time: mediaTime({ ticks: 6*S }), value: .8 },
	] });
	const committed = () => editor.scenes.getActiveScene().tracks;
	function controls() {
		let props!: ComponentProps<typeof SpeedCurveEditor>;
		function visit(node: ReactNode) {
			if (Array.isArray(node)) { node.forEach(visit); return; }
			if (!isValidElement(node)) return;
			if (node.type === SpeedCurveEditor) props = node.props as ComponentProps<typeof SpeedCurveEditor>;
			visit((node.props as { children?: ReactNode }).children);
		}
		function Harness() {
			visit(SpeedRampSection({ element: committed().main.elements[0] as VideoElement, trackId: scene.tracks.main.id, inline: true }));
			return null;
		}
		renderToString(createElement(Harness));
		if (!props?.onPreview || !props?.onCommit) throw Error("Actual Curve controls not found");
		return props;
	}
	// Two positions of the same point in one ordinary graph drag, not an invented multi-point edit.
	const moved = (y: number): SpeedCurve => ({ preset: "custom", points: curve.points.map((point,i) => i === 2 ? { ...point, y } : point) });
	const snap = (tracks: SceneTracks | null) => {
		if (!tracks) throw new Error("No timeline");
		return [tracks.main, ...tracks.overlay, ...tracks.audio].flatMap<TimelineElement>(t=>t.elements)
			.map(e=>({id:e.id,start:e.startTime,duration:e.duration,trimStart:e.trimStart,trimEnd:e.trimEnd,
				retime:"retime" in e?e.retime??null:null, animations:e.animations, beats:e.beats}));
	};
	// Preview and command each allocate a new boundary-key UUID if a trim creates one.
	// Compare its timeline/value semantics; Undo below still checks all original IDs exactly.
	const semantic = (snapshot: ReturnType<typeof snap>) => snapshot.map(e=>({
		...e, animations: JSON.stringify(e.animations, (key, value) => key === "id" ? undefined : value),
	}));
	return { editor, committed, controls, moved, snap, semantic };
}

for (const [magnetic, linked] of [[false,false],[true,false],[true,true]] as const) {
	test(`The real Curve graph predicts the actual timeline release (magnet=${magnetic}, linkage=${linked})`, async () => {
		const f = await fixture(magnetic, linked);
		const baseline = f.snap(f.committed()), depth = f.editor.command.depth();
		expect(baseline[0].animations?.opacity).toBeDefined();
		const control = f.controls();
		// Moving the third point from 0.6x to 0.1x is an ordinary reachable graph gesture.
		const slow = f.moved(.1);
		control.onPreview(slow);
		const slowPreview = f.snap(f.editor.timeline.getPreviewTracks());
		expect(slowPreview).not.toEqual(baseline);
		expect(f.snap(f.committed())).toEqual(baseline);
		expect(f.editor.command.depth()).toBe(depth);
		control.onCommit(slow);
		const slowActual = f.snap(f.committed());
		expect(f.editor.command.depth()).toBe(depth+1);
		f.editor.command.undo();
		expect(f.snap(f.committed())).toEqual(baseline);
		expect(f.semantic(slowPreview)).toEqual(f.semantic(slowActual));
		// Moving back to a fast point must retract ripple/linkage preview from the previous move.
		const again = f.controls();
		again.onPreview(slow);
		const fast = f.moved(3.2);
		again.onPreview(fast);
		const fastPreview = f.snap(f.editor.timeline.getPreviewTracks());
		again.onCommit(fast);
		expect(f.semantic(fastPreview)).toEqual(f.semantic(f.snap(f.committed())));
		f.editor.command.undo();
		expect(f.snap(f.committed())).toEqual(baseline);
		const cancel = f.controls();
		cancel.onPreview(slow);
		cancel.onCancel();
		expect(f.snap(f.editor.timeline.getPreviewTracks())).toEqual(baseline);
		expect(f.editor.timeline.isPreviewActive()).toBe(false);
		expect(f.editor.command.depth()).toBe(depth);
	});
}
