import { beforeAll, expect, test } from "bun:test";
import {
	createElement,
	isValidElement,
	type ReactNode,
	type ReactElement,
	type ChangeEvent,
	type FocusEvent,
	type KeyboardEvent,
} from "react";
import { renderToString } from "react-dom/server";
import { cancelInteraction } from "@/editor/cancel-interaction";
import { installOpenCutWasm } from "@/commands/__tests__/wasm-setup";

beforeAll(async () => {
	await installOpenCutWasm();
});

async function fixture(ordinaryOpacity: number, animatedEnds: [number, number] = [.2, .8]) {
	const { EditorCore } = await import("@/core");
	const { buildDefaultScene } = await import("@/timeline/scenes");
	const { buildElementFromMedia } = await import("@/timeline/element-utils");
	const { resolveAnimationPathValueAtTime } = await import("@/animation");
	const { mediaTime } = await import("@/wasm");
	const { MultiParamsTab } = await import("../components/multi-params-tab");
	const { InspectorSlider } = await import("../components/inspector-ui");
	const { Slider } = await import("@/components/ui/slider");
	const { NumberField } = await import("@/components/ui/number-field");
	const { NumberParamField, PropertyParamField } =
		await import("../components/property-param-field");
	const sec = (s: number) => mediaTime({ ticks: s * 120000 });
	EditorCore.reset();
	const editor = EditorCore.getInstance();
	editor.save.stop();
	const scene = buildDefaultScene({ name: "Numeric edit QA", isMain: true });
	editor.project.setActiveProject({
		project: {
			metadata: {
				id: "numeric-noop",
				name: "QA",
				createdAt: new Date(0),
				updatedAt: new Date(0),
			},
			scenes: [scene],
			currentSceneId: scene.id,
			settings: {
				fps: { numerator: 30, denominator: 1 },
				canvasSize: { width: 1920, height: 1080 },
				background: { type: "color", color: "#000000" },
			},
			version: 1,
		} as never,
	});
	editor.scenes.setScenes({ scenes: [scene], activeSceneId: scene.id });
	for (const [i, opacity] of [
		[0, animatedEnds[0]],
		[1, ordinaryOpacity],
	]) {
		const clip = buildElementFromMedia({
			mediaId: "qa",
			mediaType: "video",
			name: "QA " + i,
			duration: sec(4),
			startTime: sec(0),
		});
		editor.timeline.insertElement({
			element: { ...clip, params: { ...clip.params, opacity } },
			placement:
				i === 0
					? { mode: "explicit", trackId: scene.tracks.main.id }
					: { mode: "auto", newTrack: true },
		});
	}
	const refs = () => {
		const { main, overlay } = editor.scenes.getActiveScene().tracks;
		return [main, ...overlay].map((track) => ({
			trackId: track.id,
			elementId: track.elements[0].id,
		}));
	};
	const all = () => editor.timeline.getElementsWithTracks({ elements: refs() });
	const [animated] = refs();
	editor.timeline.upsertKeyframes({
		keyframes: [
			{ ...animated, propertyPath: "opacity", time: sec(0), value: animatedEnds[0] },
			{ ...animated, propertyPath: "opacity", time: sec(2), value: animatedEnds[1] },
		],
	});
	editor.playback.seek({ time: sec(1) });
	editor.selection.setSelectedElements({ elements: refs() });
	const state = () => ({
		animations: all().map(({ element }) => JSON.stringify(element.animations)),
		base: all().map(({ element }) => element.params.opacity),
		resolved: all().map(({ element }) =>
			resolveAnimationPathValueAtTime({
				animations: element.animations,
				propertyPath: "opacity",
				localTime: sec(1),
				fallbackValue: element.params.opacity ?? 1,
			}),
		),
		history: editor.command.depth(),
		preview: editor.timeline.isPreviewActive(),
	});
	type InputHandlers = {
		value: string;
		onFocus: (event: FocusEvent<HTMLInputElement>) => void;
		onChange: (event: ChangeEvent<HTMLInputElement>) => void;
		onKeyDown: (event: KeyboardEvent<HTMLInputElement>) => void;
		onBlur: (event: FocusEvent<HTMLInputElement>) => void;
	};
	function control() {
		let handlers!: InputHandlers;
		function find(
			node: ReactNode,
		): Parameters<typeof NumberParamField>[0] | undefined {
			if (Array.isArray(node)) {
				for (const child of node) {
					const found = find(child);
					if (found) return found;
				}
				return;
			}
			if (!isValidElement(node)) return;
			const props = node.props as Parameters<typeof NumberParamField>[0] & {
				children?: ReactNode;
			};
			if (node.type === PropertyParamField && props.param.key === "opacity")
				return props;
			return find(props.children);
		}
		function Harness() {
			const items = editor.timeline
				.getElementsWithTracks({
					elements: editor.selection.getSelectedElements(),
				})
				.map(({ track, element }) => ({ trackId: track.id, element }));
			// Real multi row's value/preview/commit callbacks and its real NumberParamField
			// hook (no mocked transaction state or manually substituted opacity).
			const row = find(MultiParamsTab({ items }));
			if (!row) throw Error("Actual opacity number field not found");
			handlers = NumberParamField(row).props as InputHandlers;
			return null;
		}
		renderToString(createElement(Harness));
		const field = {
			value: handlers.value,
			closest: (selector: string) =>
				selector === "[data-inspector]" ? {} : null,
			blur: () =>
				handlers.onBlur({
					target: field,
				} as unknown as FocusEvent<HTMLInputElement>),
		};
		handlers.onFocus({
			currentTarget: field,
		} as unknown as FocusEvent<HTMLInputElement>);
		return {
			shown: handlers.value,
			type: (value: string) => {
				field.value = value;
				handlers.onChange({
					target: field,
				} as unknown as ChangeEvent<HTMLInputElement>);
			},
			leave: () => field.blur(),
			escape: () => {
				handlers.onKeyDown({
					key: "Escape",
					currentTarget: field,
				} as unknown as KeyboardEvent<HTMLInputElement>);
				field.blur();
			},
		};
	}
	function sliderControl() {
		type Pointer = { pointerId:number; button:number; clientX:number; target:unknown; currentTarget:unknown;
			defaultPrevented:boolean; preventDefault():void };
		type Props = { children?: ReactNode; role?:string; ref?:{current:unknown};
			onPointerDown?:(e:Pointer)=>void;onPointerMove?:(e:Pointer)=>void;onPointerUp?:(e:Pointer)=>void;
			onPointerCancel?:(e:Pointer)=>void;onLostPointerCapture?:(e:Pointer)=>void;
			onKeyDown?:(e:{key:string;shiftKey:boolean;preventDefault():void})=>void };
		let rendered!: ReactElement<Props>;
		function find(node: ReactNode, predicate:(node:ReactElement)=>boolean): ReactElement | undefined {
			if(Array.isArray(node)){for(const child of node){const result=find(child,predicate);if(result)return result;}return;}
			if(!isValidElement(node))return;
			if(predicate(node))return node;
			return find((node.props as {children?:ReactNode}).children,predicate);
		}
		function Harness(){
			const items=editor.timeline.getElementsWithTracks({elements:editor.selection.getSelectedElements()}).map(({track,element})=>({trackId:track.id,element}));
			const row=find(MultiParamsTab({items}),n=>n.type===PropertyParamField&&(n.props as Parameters<typeof NumberParamField>[0]).param.key==="opacity");
			if(!row)throw Error("Actual mixed opacity row missing");
			// Render the real ParamInput returned by the real PropertyParamField; then the actual InspectorSlider
			// produces the shared Slider props. No substituted onChange/onCommit callbacks.
			const rowContent=PropertyParamField(row.props as Parameters<typeof PropertyParamField>[0]);
			const input=(rowContent.props as {children:ReactElement}).children;
			const controls=(input.type as (props:unknown)=>ReactNode)(input.props);
			const section=find(controls,n=>n.type===InspectorSlider);
			if(!section)throw Error("Actual opacity slider missing");
			const wrapped=InspectorSlider(section.props as Parameters<typeof InspectorSlider>[0]);
			const slider=find(wrapped,n=>n.type===Slider);
			if(!slider)throw Error("Actual shared Slider missing");
			rendered=(Slider as unknown as { render:(props:unknown,ref:null)=>ReactElement<Props> }).render(slider.props,null);
			return null;
		}
		renderToString(createElement(Harness));
		const thumb=find(rendered,n=>(n.props as Props).role==="slider");
		if(!thumb)throw Error("Rendered slider thumb missing");
		const element={contains:(candidate:unknown)=>candidate===element,focus:()=>{}};
		(thumb.props as Props).ref!.current=element;
		let captured:number|null=null;
		const rail={getBoundingClientRect:()=>({left:0,width:300}),setPointerCapture:(id:number)=>{captured=id},
			hasPointerCapture:(id:number)=>captured===id, releasePointerCapture:()=>{captured=null;}};
		const pointer=(x:number):Pointer=>({pointerId:1,button:0,clientX:x,target:element,currentTarget:rail,defaultPrevented:false,preventDefault(){}});
		return {
			begin:()=>rendered.props.onPointerDown!(pointer(150)),
			move:(x:number)=>rendered.props.onPointerMove!(pointer(x)),
			release:(x:number)=>rendered.props.onPointerUp!(pointer(x)),
			cancel:()=>{rendered.props.onPointerCancel?.(pointer(90));captured=null;rendered.props.onLostPointerCapture?.(pointer(90));},
			lost:()=>{captured=null;rendered.props.onLostPointerCapture?.(pointer(90));},
			railClick:(x:number)=>{const e={...pointer(x),target:rail};rendered.props.onPointerDown!(e);rendered.props.onPointerUp!(e);},
			key:(key:string)=>(thumb.props as Props).onKeyDown!({key,shiftKey:false,preventDefault(){}}),
		};
	}
	function scrubControl(kind: "label" | "grip") {
		let down!: (event: unknown) => void;
		function find(node: ReactNode, predicate: (node: ReactElement) => boolean): ReactElement | undefined {
			if (Array.isArray(node)) {
				for (const child of node) { const found = find(child, predicate); if (found) return found; }
				return;
			}
			if (!isValidElement(node)) return;
			if (predicate(node)) return node;
			return find((node.props as { children?: ReactNode }).children, predicate);
		}
		function Harness() {
			const items=editor.timeline.getElementsWithTracks({elements:editor.selection.getSelectedElements()}).map(({track,element})=>({trackId:track.id,element}));
			const row=find(MultiParamsTab({items}),n=>n.type===PropertyParamField&&(n.props as Parameters<typeof NumberParamField>[0]).param.key==="opacity");
			if(!row)throw Error("Actual opacity row missing");
			const rowContent=PropertyParamField(row.props as Parameters<typeof PropertyParamField>[0]);
			if (kind === "label") {
				down = (rowContent.props as { onLabelPointerDown:(event:unknown)=>void }).onLabelPointerDown;
			} else {
				const field = NumberParamField(row.props as Parameters<typeof NumberParamField>[0]);
				const rendered = NumberField(field.props);
				const grip = find(rendered,n=>(n.props as {"aria-label"?:string})["aria-label"]==="Drag to adjust value");
				if(!grip) throw Error("Actual opacity number grip missing");
				down=(grip.props as {onPointerDown:(event:unknown)=>void}).onPointerDown;
			}
			return null;
		}
		renderToString(createElement(Harness));
		const global=globalThis as unknown as {document?:unknown};
		const hadDocument="document" in global,oldDocument=global.document;
		const listeners=new Map<string,Set<(event:unknown)=>void>>();
		global.document={
			addEventListener:(type:string,fn:(event:unknown)=>void)=>{
				const set=listeners.get(type)??new Set();set.add(fn);listeners.set(type,set);
			},
			removeEventListener:(type:string,fn:(event:unknown)=>void)=>listeners.get(type)?.delete(fn),
			pointerLockElement:undefined,
			exitPointerLock:()=>{},
		};
		const target={requestPointerLock:()=>Promise.resolve()};
		const fire=(type:string,event:unknown)=>{for(const fn of [...(listeners.get(type)??[])])fn(event);};
		return {
			begin:()=>down({button:0,clientX:100,preventDefault(){},currentTarget:target}),
			move:(x:number)=>fire("pointermove",{clientX:x,movementX:0,shiftKey:false,altKey:false}),
			release:()=>fire("pointerup",{}),
			close:()=>{cancelInteraction();if(hadDocument)global.document=oldDocument;else delete global.document;},
		};
	}
	return { editor, refs, state, control, sliderControl, scrubControl };
}

test("typing back the same visible opacity on an animated/static selection adds no new key or Undo step", async () => {
	const f = await fixture(0.5);
	try {
		const before = f.state(),
			input = f.control();
		expect(input.shown).toBe("50");
		input.type("5");
		expect(f.state().preview).toBe(true);
		input.type("50");
		input.leave();
		expect(f.state()).toEqual(before);
	} finally {
		f.editor.save.stop();
	}
});

test("typing the first clip's opacity into genuinely Mixed values still commits once; Undo restores both", async () => {
	const f = await fixture(0.4);
	try {
		const before = f.state(),
			input = f.control();
		expect(input.shown).not.toBe("50");
		input.type("50");
		input.leave();
		expect(f.state().resolved).toEqual([0.5, 0.5]);
		expect(f.state().history).toBe(before.history + 1);
		f.editor.command.undo();
		expect(f.state()).toEqual(before);
	} finally {
		f.editor.save.stop();
	}
});

test("switching selection with a focused mixed numeric preview cancels it, including its new key", async () => {
	const f = await fixture(0.4);
	try {
		const before = f.state(),
			input = f.control();
		input.type("30");
		expect(f.state().preview).toBe(true);
		f.editor.selection.setSelectedElements({ elements: [f.refs()[1]] });
		expect(f.state()).toEqual(before);
		const after = f.control();
		expect(after.shown).toBe("40");
		after.type("60");
		after.leave();
		expect(f.state().base).toEqual([0.2, 0.6]);
		expect(f.state().animations).toEqual(before.animations);
		expect(f.state().history).toBe(before.history + 1);
	} finally {
		f.editor.save.stop();
	}
});

test("Escape in mixed numeric editing discards both clips' live preview and keeps history", async () => {
	const f = await fixture(0.4);
	try {
		const before = f.state(),
			input = f.control();
		input.type("30");
		expect(f.state().preview).toBe(true);
		input.escape();
		expect(f.state()).toEqual(before);
	} finally {
		f.editor.save.stop();
	}
});

for (const opacity of [0.5, 0.4]) for (const invalid of ["40,5,1", "40.5.1", "40abc", "40 8", "4e"]) {
	test(`invalid final number ${invalid} cannot alter ${opacity === .5 ? "equal" : "Mixed"} animated/static selection`, async () => {
		const f = await fixture(opacity);
		try {
			const before = f.state(), input = f.control();
			input.type("30");
			expect(f.state().preview).toBe(true);
			input.type(invalid);
			input.leave();
			expect(f.state()).toEqual(before);
		} finally { f.editor.save.stop(); }
	});
}

for (const valid of ["40,5", "40.5", "40+1", "41%", "41 %"]) {
	test(`valid ${valid} still commits 41% to Mixed clips once with exact Undo`, async () => {
		const f = await fixture(0.4);
		try {
			const before = f.state(), input = f.control();
			input.type(valid);
			input.leave();
			expect(f.state().resolved).toEqual([.41,.41]);
			expect(f.state().history).toBe(before.history + 1);
			f.editor.command.undo();
			expect(f.state()).toEqual(before);
		} finally { f.editor.save.stop(); }
	});
}


for (const cancel of ["Escape", "pointercancel", "lostpointercapture"] as const) {
	test(`actual mixed animated Opacity slider ${cancel} discards its pending key and static change; late events cannot commit`, async () => {
		const f=await fixture(.4);
		try {
			const before=f.state();
			const slider=f.sliderControl();
			slider.begin();slider.move(90);
			expect(f.state().preview).toBe(true);
			let handled=true;
			if(cancel==="Escape")handled=cancelInteraction();
			else if(cancel==="pointercancel")slider.cancel();
			else slider.lost();
			slider.move(60);slider.release(60);
			await Promise.resolve(); // InspectorSlider's actual queued commit
			expect({handled,state:f.state()}).toEqual({handled:true,state:before});
			const next=f.sliderControl();
			next.begin();next.move(90);next.release(90);
			await Promise.resolve();
			expect(f.state().resolved).toEqual([.3,.3]);
			expect(f.state().history).toBe(before.history+1);
			f.editor.command.undo();
			expect(f.state()).toEqual(before);
		} finally {cancelInteraction();f.editor.save.stop();}
	});
}


test("Escape also cancels the deferred Inspector rail click, while ordinary keyboard adjustment still commits", async () => {
	const f=await fixture(.4);
	try {
		const before=f.state(), slider=f.sliderControl();
		slider.railClick(90); // the shared Slider waits for a possible double-click reset
		expect(f.state()).toEqual(before);
		expect(cancelInteraction()).toBe(true);
		await new Promise(resolve=>setTimeout(resolve,550));
		expect(f.state()).toEqual(before);
		f.sliderControl().key("ArrowDown");
		await Promise.resolve();
		expect(f.state().resolved).toEqual([.49,.49]);
		expect(f.state().history).toBe(before.history+1);
		f.editor.command.undo();
		expect(f.state()).toEqual(before);
	} finally {cancelInteraction();f.editor.save.stop();}
});

test("returning equal animated/static Opacity slider to its original thumb is not a keyframe or Undo", async () => {
	const f=await fixture(.5);
	try {
		const before=f.state(), slider=f.sliderControl();
		slider.begin();slider.move(90);
		expect(f.state().preview).toBe(true);
		slider.move(150);slider.release(150);
		await Promise.resolve();
		expect(f.state()).toEqual(before);
	} finally {cancelInteraction();f.editor.save.stop();}
});

test("returning genuinely Mixed Opacity to the first clip's thumb still sets both to that value", async () => {
	const f=await fixture(.4);
	try {
		const before=f.state(), slider=f.sliderControl();
		slider.begin();slider.move(90);slider.move(150);slider.release(150);
		await Promise.resolve();
		expect(f.state().resolved).toEqual([.5,.5]);
		expect(f.state().history).toBe(before.history+1);
		f.editor.command.undo();
		expect(f.state()).toEqual(before);
	} finally {cancelInteraction();f.editor.save.stop();}
});


for (const kind of ["label", "grip"] as const) {
	test(`actual equal animated/static Opacity ${kind} drag away and back leaves no extra key or Undo`, async () => {
		const f=await fixture(.5);
		const scrub=f.scrubControl(kind);
		try {
			const before=f.state();
			scrub.begin();scrub.move(80);
			expect(f.state().preview).toBe(true);
			scrub.move(100);scrub.release();
			expect(f.state()).toEqual(before);
		} finally {scrub.close();f.editor.save.stop();}
	});
	test(`actual Mixed animated/static Opacity ${kind} drag back to first value commits both once and Undoes exactly`, async () => {
		const f=await fixture(.4);
		const scrub=f.scrubControl(kind);
		try {
			const before=f.state();
			scrub.begin();scrub.move(80);scrub.move(100);scrub.release();
			expect(f.state().resolved).toEqual([.5,.5]);
			expect(f.state().history).toBe(before.history+1);
			f.editor.command.undo();
			expect(f.state()).toEqual(before);
		} finally {scrub.close();f.editor.save.stop();}
	});
}


for (const kind of ["label", "grip"] as const) {
	test(`actual equal ${kind} drag return preserves a value more precise than the shown rounded percent`, async () => {
		const f=await fixture(.505,[.25,.76]);
		const scrub=f.scrubControl(kind);
		try {
			const before=f.state();
			expect(before.resolved).toEqual([.505,.505]);
			scrub.begin();scrub.move(80);scrub.move(100);scrub.release();
			expect(f.state()).toEqual(before);
		} finally {scrub.close();f.editor.save.stop();}
	});
	test(`ordinary one-way ${kind} drag still commits a new key and exact Undo`, async () => {
		const f=await fixture(.5);
		const scrub=f.scrubControl(kind);
		try {
			const before=f.state();
			scrub.begin();scrub.move(80);scrub.release();
			const after=f.state();
			expect(after.resolved[0]).toBeLessThan(.5);
			expect(after.resolved[0]).toBe(after.resolved[1]);
			expect(after.history).toBe(before.history+1);
			f.editor.command.undo();
			expect(f.state()).toEqual(before);
		} finally {scrub.close();f.editor.save.stop();}
	});
}
