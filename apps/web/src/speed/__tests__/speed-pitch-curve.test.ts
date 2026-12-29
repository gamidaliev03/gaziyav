import { beforeAll, expect, test } from "bun:test";
import { createElement, isValidElement, type ComponentProps, type ReactNode, type ReactElement, type FocusEvent, type ChangeEvent } from "react";
import { renderToString } from "react-dom/server";
import { installOpenCutWasm } from "@/commands/__tests__/wasm-setup";
import type { AudioElement, VideoElement, RetimeConfig } from "@/timeline";

beforeAll(async () => { await installOpenCutWasm(); });

async function fixture(curveEnabled: boolean, kind: "video" | "audio" = "video") {
	const { EditorCore } = await import("@/core");
	const { buildDefaultScene } = await import("@/timeline/scenes");
	const { buildElementFromMedia } = await import("@/timeline/element-utils");
	const { buildCurve, getCurveTable } = await import("@/retime/curve");
	const { mediaTime } = await import("@/wasm");
	const { SpeedFields } = await import("@/speed/components/speed-tab");
	const { Switch } = await import("@/components/ui/switch");
	const { NumberField } = await import("@/components/ui/number-field");
	const { InspectorSlider } = await import("@/components/editor/panels/properties/components/inspector-ui");
	const { Slider } = await import("@/components/ui/slider");
	const sec = (s: number) => mediaTime({ ticks: s * 120000 });
	EditorCore.reset();
	const editor = EditorCore.getInstance();
	editor.save.stop();
	const scene = buildDefaultScene({ name: "Pitch QA", isMain: true });
	editor.project.setActiveProject({ project: {
		metadata: { id: "pitch", name: "QA", createdAt: new Date(0), updatedAt: new Date(0) },
		scenes: [scene], currentSceneId: scene.id,
		settings: { fps: { numerator: 30, denominator: 1 }, canvasSize: { width: 1920, height: 1080 },
			background: { type: "color", color: "#000000" } }, version: 1,
	} as never });
	editor.scenes.setScenes({ scenes: [scene], activeSceneId: scene.id });
	const first = buildElementFromMedia({ mediaId: "qa", mediaType: kind, name: "Ramp", duration: sec(8), startTime: sec(0) });
	editor.timeline.insertElement({ element: first, placement: { mode: "auto" } });
	const all = () => {
		const t = editor.scenes.getActiveScene().tracks;
		return [t.main, ...t.overlay, ...t.audio];
	};
	const track = all().find(tr => tr.elements.some(el => el.name === "Ramp"))!;
	const initial = track.elements.find(el => el.name === "Ramp")!;
	const ref = { trackId: track.id, elementId: initial.id };
	const curve = buildCurve("montage");
	const retime: RetimeConfig = curveEnabled
		? { mode: "curve", rate: getCurveTable(curve).rate, curve, maintainPitch: false, smooth: false }
		: { rate: 2, maintainPitch: false, smooth: false };
	editor.timeline.updateElementRetime({ ...ref, retime });
	const next = buildElementFromMedia({ mediaId: "qa-other", mediaType: kind, name: "Neighbor", duration: sec(4), startTime: sec(12) });
	editor.timeline.insertElement({ element: next, placement: { mode: "explicit", trackId: track.id } });
	editor.selection.setSelectedElements({ elements: [ref] });
	const saved = () => editor.timeline.getElementsWithTracks({ elements: [ref] })[0].element as AudioElement | VideoElement;
	const timing = () => all().flatMap(tr => tr.elements.map(el => ({ id: el.id, startTime: el.startTime, duration: el.duration, trimStart: el.trimStart, trimEnd: el.trimEnd, animations: el.animations })));
	const controls = () => {
		let pitch!: ComponentProps<typeof Switch>;
		let speed!: ComponentProps<typeof NumberField>;
		function visit(node: ReactNode): void {
			if (Array.isArray(node)) { node.forEach(visit); return; }
			if (!isValidElement(node)) return;
			if (node.type === Switch && (node.props as { "aria-label"?: string })["aria-label"] === "Keep pitch")
				pitch = node.props as ComponentProps<typeof Switch>;
			if (node.type === NumberField) speed = node.props as ComponentProps<typeof NumberField>;
			visit((node.props as { children?: ReactNode }).children);
		}
		function Harness() { visit(SpeedFields({ element: saved(), trackId: ref.trackId })); return null; }
		renderToString(createElement(Harness));
		if (!pitch?.onCheckedChange || !speed?.onFocus) throw Error("Actual Speed controls missing");
		return { pitch, speed };
	};
	function sliderControl() {
		type Pointer={pointerId:number;button:number;clientX:number;target:unknown;currentTarget:unknown;defaultPrevented:boolean;preventDefault():void};
		type Props={children?:ReactNode;role?:string;ref?:{current:unknown};"aria-valuenow"?:number;
			onPointerDown?:(e:Pointer)=>void;onPointerMove?:(e:Pointer)=>void;onPointerUp?:(e:Pointer)=>void};
		let rendered!:ReactElement<Props>;
		function find(node:ReactNode,predicate:(e:ReactElement)=>boolean):ReactElement|undefined{
			if(Array.isArray(node)){for(const child of node){const result=find(child,predicate);if(result)return result;}return;}
			if(!isValidElement(node))return;
			return predicate(node)?node:find((node.props as {children?:ReactNode}).children,predicate);
		}
		function Harness(){
			const controls=SpeedFields({element:saved(),trackId:ref.trackId});
			const section=find(controls,n=>n.type===InspectorSlider);
			if(!section)throw Error("Actual speed slider missing");
			const slider=find(InspectorSlider(section.props as Parameters<typeof InspectorSlider>[0]),n=>n.type===Slider);
			if(!slider)throw Error("Actual shared Slider missing");
			rendered=(Slider as unknown as {render:(props:unknown,ref:null)=>ReactElement<Props>}).render(slider.props,null);
			return null;
		}
		renderToString(createElement(Harness));
		const thumb=find(rendered,e=>(e.props as Props).role==="slider");
		if(!thumb)throw Error("Actual Speed thumb missing");
		const start=Number((thumb.props as Props)["aria-valuenow"])*3;
		const el={contains:(candidate:unknown)=>candidate===el,focus:()=>{}};
		(thumb.props as Props).ref!.current=el;
		let capture=false;
		const rail={getBoundingClientRect:()=>({left:0,width:300}),setPointerCapture:()=>{capture=true},
			hasPointerCapture:()=>capture,releasePointerCapture:()=>{capture=false;}};
		const pointer=(x:number):Pointer=>({pointerId:1,button:0,clientX:x,target:el,currentTarget:rail,defaultPrevented:false,preventDefault(){}});
		return {start,begin:()=>rendered.props.onPointerDown!(pointer(start)),move:(x:number)=>rendered.props.onPointerMove!(pointer(x)),
			release:(x:number)=>rendered.props.onPointerUp!(pointer(x))};
	}
	return { editor, saved, timing, controls, sliderControl };
}

for (const kind of ["video", "audio"] as const) for (const curve of [true, false]) {
	test(`Keep pitch on Normal is audio-only for ${kind} ${curve ? "speed ramp" : "constant speed"}; one Undo`, async () => {
		const f = await fixture(curve, kind);
		const before = structuredClone(f.saved()), timing = f.timing(), depth = f.editor.command.depth();
		expect(f.controls().pitch.checked).toBe(false);
		f.controls().pitch.onCheckedChange!(true);
		expect(f.saved().retime).toEqual({ ...before.retime!, maintainPitch: true });
		expect(f.timing()).toEqual(timing);
		expect(f.controls().pitch.checked).toBe(true);
		expect(f.editor.command.depth()).toBe(depth + 1);
		f.controls().pitch.onCheckedChange!(false);
		expect(f.saved().retime).toEqual(before.retime!);
		expect(f.timing()).toEqual(timing);
		expect(f.editor.command.depth()).toBe(depth + 2);
		f.editor.command.undo();
		expect(f.saved().retime).toEqual({ ...before.retime!, maintainPitch: true });
		f.editor.command.undo();
		expect(f.saved()).toEqual(before);
		expect(f.timing()).toEqual(timing);
	});
}

test("typing a genuinely new speed in Normal intentionally replaces a curve, while visiting the field does nothing", async () => {
	const f = await fixture(true);
	const before = structuredClone(f.saved()), depth = f.editor.command.depth();
	const field = f.controls().speed;
	const input = { value: String(field.value), closest: () => null };
	const focus = { currentTarget: input } as unknown as FocusEvent<HTMLInputElement>;
	const blur = { target: input } as unknown as FocusEvent<HTMLInputElement>;
	field.onFocus!(focus);
	field.onBlur!(blur);
	expect(f.saved()).toEqual(before);
	expect(f.editor.command.depth()).toBe(depth);
	field.onFocus!(focus);
	input.value = "200";
	field.onChange!({ target: input } as unknown as ChangeEvent<HTMLInputElement>);
	field.onBlur!(blur);
	expect(f.saved().retime?.rate).toBe(2);
	expect(f.saved().retime?.curve).toBeUndefined();
	expect(f.editor.command.depth()).toBe(depth + 1);
	f.editor.command.undo();
	expect(f.saved()).toEqual(before);
});


for(const kind of ["video","audio"] as const){
	test(`returning the Normal Speed slider to its original thumb preserves a ${kind} speed ramp`,async()=>{
		const f=await fixture(true,kind);
		const before=structuredClone(f.saved()), timing=f.timing(), depth=f.editor.command.depth();
		const slider=f.sliderControl();
		slider.begin();slider.move(slider.start-36);
		expect(f.editor.timeline.isPreviewActive()).toBe(true);
		slider.move(slider.start);slider.release(slider.start);
		await Promise.resolve();
		expect({saved:f.saved(),timing:f.timing(),history:f.editor.command.depth(),preview:f.editor.timeline.isPreviewActive()})
			.toEqual({saved:before,timing,history:depth,preview:false});
		const next=f.sliderControl();
		next.begin();next.move(next.start-36);next.release(next.start-36);
		await Promise.resolve();
		expect(f.saved().retime?.curve).toBeUndefined();
		expect(f.editor.command.depth()).toBe(depth+1);
		f.editor.command.undo();
		expect(f.saved()).toEqual(before);
		expect(f.timing()).toEqual(timing);
	});
}
