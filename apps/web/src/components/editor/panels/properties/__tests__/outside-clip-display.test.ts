import { beforeAll, expect, test } from "bun:test";
import { createElement, isValidElement, type ComponentProps, type ReactElement, type ReactNode } from "react";
import { renderToString } from "react-dom/server";
import { installOpenCutWasm } from "@/commands/__tests__/wasm-setup";
import type { RowValueClipboard } from "../components/row-value-menu";

beforeAll(async () => installOpenCutWasm());

function find(node: ReactNode, predicate: (node: ReactElement) => boolean): ReactElement | undefined {
	if (Array.isArray(node)) {
		for (const child of node) { const found = find(child, predicate); if (found) return found; }
		return;
	}
	if (!isValidElement(node)) return;
	return predicate(node) ? node : find((node.props as { children?: ReactNode }).children, predicate);
}

async function fixture(multi: boolean, outsideBefore: boolean) {
	const { EditorCore } = await import("@/core");
	const { buildDefaultScene } = await import("@/timeline/scenes");
	const { buildElementFromMedia } = await import("@/timeline/element-utils");
	const { getElementParams } = await import("@/params/registry");
	const { mediaTime } = await import("@/wasm");
	const { ElementParamField } = await import("../components/element-params-tab");
	const { MultiParamsTab } = await import("../components/multi-params-tab");
	const { PropertyParamField } = await import("../components/property-param-field");
	const { getElementPlayhead } = await import("../hooks/use-element-playhead");
	const sec = (v: number) => mediaTime({ ticks: v * 120000 });
	EditorCore.reset();
	const editor = EditorCore.getInstance(); editor.save.stop();
	const scene = buildDefaultScene({ name: "Outside clip QA", isMain: true });
	editor.project.setActiveProject({ project: {
		metadata: { id: "outside-clip", name: "QA", createdAt: new Date(0), updatedAt: new Date(0) },
		scenes: [scene], currentSceneId: scene.id,
		settings: { fps: { numerator: 30, denominator: 1 }, canvasSize: { width: 1920, height: 1080 }, background: { type: "color", color: "#000000" } },
		version: 1,
	} as never });
	editor.scenes.setScenes({ scenes: [scene], activeSceneId: scene.id });
	for (const [i,name] of (outsideBefore ? ["B","A"] : ["A","B"]).entries()) {
		const clip = buildElementFromMedia({ mediaId: name, mediaType: "video", name, duration: sec(4), startTime: sec(i*4) });
		editor.timeline.insertElement({ element: { ...clip, params: { ...clip.params, opacity: .4 } }, placement: { mode: "explicit", trackId: scene.tracks.main.id } });
	}
	const track = editor.scenes.getActiveScene().tracks.main;
	const refs = track.elements.map(element=>({trackId:track.id,elementId:element.id,name:element.name})).sort((a,b)=>a.name.localeCompare(b.name));
	const [animated] = refs;
	editor.selection.setSelectedElements({ elements: multi ? refs : [animated] });
	editor.timeline.upsertKeyframes({ keyframes: [
		{ ...animated, propertyPath:"opacity", time:sec(0), value:.2 },
		{ ...animated, propertyPath:"opacity", time:sec(2), value:.8 },
	] });
	editor.playback.seek({time:sec(outsideBefore?1:5)});
	const read = (live = false) => {
		const tracks = (live && editor.timeline.getPreviewTracks()) || editor.scenes.getActiveScene().tracks;
		return refs.map(ref => ({ trackId:ref.trackId, element:tracks.main.elements.find(el=>el.id===ref.elementId)! }));
	};
	const state = () => ({ clips:structuredClone(read()), depth:editor.command.depth(), preview:editor.timeline.isPreviewActive() });
	function control() {
		let props!:ComponentProps<typeof PropertyParamField>;
		let clipboard!:RowValueClipboard;
		function Harness() {
			const items=read(true);
			if(multi) {
				const found=find(MultiParamsTab({items}),n=>n.type===PropertyParamField&&(n.props as ComponentProps<typeof PropertyParamField>).param.key==="opacity");
				if(!found)throw Error("Actual multi opacity field missing");
				props=found.props as ComponentProps<typeof PropertyParamField>;
			} else {
				const {element,trackId}=items[0];
				const param=getElementParams({element}).find(p=>p.key==="opacity")!;
				props=ElementParamField({element,trackId,param,baseValue:element.params.opacity,...getElementPlayhead({
					playheadTime:editor.playback.getCurrentTime(),startTime:element.startTime,duration:element.duration,
				})}).props;
			}
			clipboard=(PropertyParamField(props).props as {valueClipboard:RowValueClipboard}).valueClipboard;
			return null;
		}
		renderToString(createElement(Harness));
		return {props,clipboard};
	}
	const seekInside=()=>editor.playback.seek({time:sec(outsideBefore?5:1)});
	return { editor, state, read, control, seekInside };
}

for (const multi of [false,true]) for (const beforeClip of [false,true]) {
	test(`actual ${multi?"multi":"single"} opacity outside clip (${beforeClip?"before start":"after end"}) displays/copies the editable base and leaves animation exact`,async()=>{
		const f=await fixture(multi,beforeClip);
		try {
			const original=f.state(), start=f.control();
			expect(start.props.value).toBe(.4);
			expect(start.clipboard.copy()?.values.opacity).toBe(.4);
			if(multi)expect(start.props.mixed).toBe(false);
			else expect(start.props.keyframe?.isDisabled).toBe(true);
			start.props.onPreview(.6);
			expect(f.control().props.value).toBe(.6);
			start.props.onCommit();
			const finished=f.control();
			expect(finished.props.value).toBe(.6);
			expect(finished.clipboard.copy()?.values.opacity).toBe(.6);
			expect(f.read()[0].element.params.opacity).toBe(.6);
			expect(f.read()[0].element.animations).toEqual(original.clips[0].element.animations);
			expect(f.read()[1].element.params.opacity).toBe(multi?.6:.4);
			expect(f.state().depth).toBe(original.depth+1);
			f.seekInside();
			const inside=f.control();
			expect(inside.props.value).toBe(.5);
			expect(inside.clipboard.copy()?.values.opacity).toBe(.5);
			if(!multi)expect(inside.props.keyframe?.isDisabled).toBe(false);
			f.editor.command.undo();
			expect(f.state()).toEqual(original);
		} finally { f.editor.timeline.discardPreview(); f.editor.save.stop(); }
	});
}
