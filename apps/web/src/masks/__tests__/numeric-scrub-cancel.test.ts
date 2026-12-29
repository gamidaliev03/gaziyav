import { beforeAll, expect, test } from "bun:test";
import { createElement, isValidElement, type ComponentProps, type ReactElement, type ReactNode } from "react";
import { renderToString } from "react-dom/server";
import { installOpenCutWasm } from "@/commands/__tests__/wasm-setup";
import { cancelInteraction } from "@/editor/cancel-interaction";
import type { MaskableElement } from "@/timeline";

beforeAll(async () => { await installOpenCutWasm(); });

function find(node: ReactNode, match: (element: ReactElement) => boolean): ReactElement | undefined {
	if (Array.isArray(node)) {
		for (const child of node) {
			const found = find(child, match);
			if (found) return found;
		}
	} else if (isValidElement(node)) {
		if (match(node)) return node;
		return find((node.props as { children?: ReactNode }).children, match);
	}
}
const named = (name: string) => (node: ReactElement) =>
	typeof node.type === "function" && node.type.name === name;
function component(node: ReactElement | undefined): ReactNode {
	if (!node || typeof node.type !== "function") throw Error("Actual mask component not found");
	return (node.type as (props: unknown) => ReactNode)(node.props);
}

async function fixture(strokeColor?: string) {
	const { EditorCore } = await import("@/core");
	const { buildDefaultScene } = await import("@/timeline/scenes");
	const { buildElementFromMedia } = await import("@/timeline/element-utils");
	const { mediaTime } = await import("@/wasm");
	const { buildDefaultMaskInstance } = await import("@/masks");
	const { MasksTab } = await import("@/masks/components/masks-tab");
	const UI = await import("@/components/ui/number-field");
	EditorCore.reset();
	const ed = EditorCore.getInstance();
	ed.save.stop();
	const scene = buildDefaultScene({ name: "Mask QA", isMain: true });
	ed.project.setActiveProject({ project: {
		metadata: { id: "mask-scrub", name: "QA", createdAt: new Date(0), updatedAt: new Date(0) },
		scenes: [scene], currentSceneId: scene.id,
		settings: { fps: { numerator: 30, denominator: 1 }, canvasSize: { width: 1920, height: 1080 },
			background: { type: "color", color: "#000000" } }, version: 1,
	} as never });
	ed.scenes.setScenes({ scenes: [scene], activeSceneId: scene.id });
	const rectangle = buildDefaultMaskInstance({ maskType: "rectangle", elementSize: { width: 1920, height: 1080 } });
	if (rectangle.type !== "rectangle") throw Error("Rectangle fixture");
	// Canvas geometry is sub-percent: displayed 61% and -17 do not contain the exact saved width / position.
	const mask = { ...rectangle, params: { ...rectangle.params, width: 0.6138, centerX: -0.1747, height: 0.5171, ...(strokeColor ? { strokeColor } : {}) } };
	const video = buildElementFromMedia({ mediaId: "qa", mediaType: "video", name: "Mask", duration: mediaTime({ ticks: 120000 }), startTime: mediaTime({ ticks: 0 }) });
	if (video.type !== "video") throw Error("Video fixture");
	ed.timeline.insertElement({ element: { ...video, masks: [mask] }, placement: { mode: "explicit", trackId: scene.tracks.main.id } });
	const ref = { trackId: scene.tracks.main.id, elementId: ed.scenes.getActiveScene().tracks.main.elements[0].id };
	ed.selection.setSelectedElements({ elements: [ref] });
	const get = (preview = false) => {
		const t = preview ? ed.timeline.getPreviewTracks() : ed.scenes.getActiveScene().tracks;
		const clip = t?.main.elements.find(el => el.id === ref.elementId) as MaskableElement;
		return clip.masks![0].params;
	};
	const control = (key: string) => {
		let props!: ComponentProps<typeof UI.NumberField>;
		function Harness() {
			const el = ed.timeline.getElementsWithTracks({ elements: [ref] })[0].element as MaskableElement;
			const tab = MasksTab({ element: el, trackId: ref.trackId });
			const item = component(find(tab, named("MaskItem")));
			const rows = component(find(item, named("MaskParamsFields")));
			const field = component(find(rows, node => named("MaskNumberField")(node) && (node.props as { param: { key: string } }).param.key === key));
			const number = find(field, node => node.type === UI.NumberField);
			if (!number) throw Error("Real NumberField props missing");
			props = number.props as ComponentProps<typeof UI.NumberField>;
			return null;
		}
		renderToString(createElement(Harness));
		return props;
	};
	const { ColorPicker, ColorPickerContent }=await import("@/components/ui/color-picker");
	const { Input }=await import("@/components/ui/input");
	const colorControl = (which:"hue"|"alpha") => {
		let press!:()=>void, dismiss!:()=>void, remove!:()=>void, paste!:(value:string)=>void;
		function Harness(){
			const el=ed.timeline.getElementsWithTracks({elements:[ref]})[0].element as MaskableElement;
			const tab=MasksTab({element:el,trackId:ref.trackId});
			const none=find(tab,n=>n.type==="button"&&(n.props as {"data-mask-shape"?:string})["data-mask-shape"]==="none");
			if(!none)throw Error("Actual None shape tile missing");
			remove=(none.props as {onClick:()=>void}).onClick;
			const rows=component(find(component(find(tab,named("MaskItem"))),named("MaskParamsFields")));
			const picker=find(rows,n=>n.type===ColorPicker);
			if(!picker)throw Error("Actual mask stroke picker missing");
			const tree=(ColorPicker as unknown as {render:(props:unknown,ref:null)=>ReactNode}).render(picker.props,null);
			const popup=ColorPickerContent(find(tree,n=>n.type===ColorPickerContent)!.props as ComponentProps<typeof ColorPickerContent>);
			if(!isValidElement(popup))throw Error("Actual color popover missing");
			dismiss=()=> (popup.props as {onEscapeKeyDown:(event:unknown)=>void}).onEscapeKeyDown({key:"Escape"});
			const bar=find(popup,n=>n.type==="button"&&typeof (n.props as {onMouseDown?:unknown}).onMouseDown==="function"&&(
				which==="hue"?String((n.props as {style?:{background?:string}}).style?.background).includes("#f00 0%"):String((n.props as {className?:string}).className).includes("overflow-hidden")
			));
			if(!bar)throw Error("Actual mask color bar missing");
			const props=bar.props as {ref:{current:unknown};onMouseDown:(event:unknown)=>void};
			props.ref.current={getBoundingClientRect:()=>({left:0,top:0,width:240,height:16})};
			press=()=>props.onMouseDown({clientX:which==="hue"?120:8,clientY:8,preventDefault(){}});
			const input=find(popup,n=>n.type===Input);
			if(!input)throw Error("Actual mask color value field missing");
			paste=value=>(input.props as ComponentProps<typeof Input>).onPaste?.({clipboardData:{getData:()=>value},preventDefault(){}} as never);
			return null;
		}
		renderToString(createElement(Harness));
		return {press,dismiss,remove,paste};
	};
	return { ed, UI, get, control, colorControl };
}

for (const key of ["width", "centerX"] as const) for (const cancel of ["Escape", "pointercancel"] as const) {
	test(`mask ${key}: ${cancel} cancels actual NumberField drag, preserves sub-percent geometry, no extra Undo`, async () => {
		const f = await fixture();
		const original = structuredClone(f.get()), depth = f.ed.command.depth();
		const field = f.control(key);
		const scope = new EventTarget();
		const prior = Object.getOwnPropertyDescriptor(globalThis, "document");
		Object.defineProperty(globalThis, "document", { configurable: true, value: scope });
		try {
			f.UI.beginNumberScrub({
				event: { clientX: 100 }, startValue: Number(field.value), target: {} as HTMLElement,
				dragSensitivity: field.dragSensitivity ?? "default",
				onScrub: field.onScrub!, onScrubEnd: field.onScrubEnd, onScrubCancel: field.onScrubCancel,
			});
			scope.dispatchEvent(Object.assign(new Event("pointermove"), { clientX: 120, movementX: 20 }));
			expect(f.ed.timeline.isPreviewActive()).toBe(true);
			expect((f.get(true) as typeof original)[key as keyof typeof original]).not.toBe(original[key as keyof typeof original]);
			expect(f.get()).toEqual(original);
			if (cancel === "Escape") expect(cancelInteraction()).toBe(true);
			else scope.dispatchEvent(new Event("pointercancel"));
			scope.dispatchEvent(Object.assign(new Event("pointermove"), { clientX: 150, movementX: 30 }));
			scope.dispatchEvent(new Event("pointerup"));
			const activeAfterCancel = f.ed.timeline.isPreviewActive();
			// A shape change or the following real property edit may call commitPreview; this cancelled
			// gesture must leave nothing for it to save, even though the displayed number was rounded.
			f.ed.timeline.commitPreview();
			expect(f.get()).toEqual(original);
			expect(activeAfterCancel).toBe(false);
			expect(f.ed.command.depth()).toBe(depth);

			// An ordinary new drag still applies once, and one Undo returns the precise old dimensions.
			f.UI.beginNumberScrub({
				event: { clientX: 100 }, startValue: Number(field.value), target: {} as HTMLElement,
				dragSensitivity: field.dragSensitivity ?? "default",
				onScrub: field.onScrub!, onScrubEnd: field.onScrubEnd, onScrubCancel: field.onScrubCancel,
			});
			scope.dispatchEvent(Object.assign(new Event("pointermove"), { clientX: 110, movementX: 10 }));
			scope.dispatchEvent(new Event("pointerup"));
			expect(f.get()).not.toEqual(original);
			expect(f.ed.timeline.isPreviewActive()).toBe(false);
			expect(f.ed.command.depth()).toBe(depth + 1);
			f.ed.command.undo();
			expect(f.get()).toEqual(original);
		} finally {
			cancelInteraction();
			if (prior) Object.defineProperty(globalThis, "document", prior);
			else Reflect.deleteProperty(globalThis, "document");
		}
	});
}

for (const key of ["width", "centerX"] as const) {
	test(`mask ${key}: actual displayed number grip returned to start does not round precise canvas geometry or create Undo`, async () => {
		const f=await fixture();
		const exact=structuredClone(f.get()),depth=f.ed.command.depth();
		const props=f.control(key);
		let press!: (event:unknown)=>void;
		function Harness(){
			const number=f.UI.NumberField(props);
			const grip=find(number,n=>(n.props as {"aria-label"?:string})["aria-label"]==="Drag to adjust value");
			if(!grip)throw Error("Actual visible mask grip missing");
			press=(grip.props as {onPointerDown:(event:unknown)=>void}).onPointerDown;
			return null;
		}
		renderToString(createElement(Harness));
		const scope=new EventTarget(),prior=Object.getOwnPropertyDescriptor(globalThis,"document");
		Object.defineProperty(globalThis,"document",{configurable:true,value:scope});
		const down=()=>press({button:0,clientX:100});
		const move=(x:number,delta:number)=>scope.dispatchEvent(Object.assign(new Event("pointermove"),{clientX:x,movementX:delta}));
		const up=()=>scope.dispatchEvent(new Event("pointerup"));
		try{
			down();move(120,20);
			expect(f.ed.timeline.isPreviewActive()).toBe(true);
			expect(f.get(true)).not.toEqual(exact);
			move(100,-20);up();
			expect(f.get()).toEqual(exact);
			expect(f.ed.timeline.isPreviewActive()).toBe(false);
			expect(f.ed.command.depth()).toBe(depth);
			// A genuine one-direction adjustment still commits, one Undo restores the exact original.
			down();move(120,20);up();
			expect(f.get()).not.toEqual(exact);
			expect(f.ed.command.depth()).toBe(depth+1);
			f.ed.command.undo();expect(f.get()).toEqual(exact);
		}finally{
			cancelInteraction();
			if(prior)Object.defineProperty(globalThis,"document",prior);else Reflect.deleteProperty(globalThis,"document");
		}
	});
}

for(const [which,expected] of [["hue","#00ffff"],["alpha","#ff000000"]] as const) {
	test(`actual mask stroke ${which} Escape discards active preview before None/Undo, next deliberate color still commits once`,async()=>{
		const f=await fixture("#ff0000");
		try {
			const original=structuredClone(f.get()),depth=f.ed.command.depth(),picker=f.colorControl(which);
			picker.press();
			expect(f.get(true).strokeColor.toLowerCase()).toBe(expected);
			expect(f.get()).toEqual(original);
			expect(f.ed.timeline.isPreviewActive()).toBe(true);
			picker.dismiss();
			expect(f.ed.timeline.isPreviewActive()).toBe(false);
			expect(f.get()).toEqual(original);
			expect(f.ed.command.depth()).toBe(depth);
			// An actual None tile used to commit the abandoned color first.
			picker.remove();
			expect(f.ed.command.depth()).toBe(depth+1);
			f.ed.command.undo();
			expect(f.get()).toEqual(original);
			expect(f.ed.command.depth()).toBe(depth);
			f.colorControl(which).paste("#00ff00");
			expect(f.get().strokeColor.toLowerCase()).toBe("#00ff00");
			expect(f.ed.command.depth()).toBe(depth+1);
			f.ed.command.undo();
			expect(f.get()).toEqual(original);
		} finally { f.ed.timeline.discardPreview(); f.ed.save.stop(); }
	});
}
