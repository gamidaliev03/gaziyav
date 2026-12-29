import { beforeAll, expect, test } from "bun:test";
import { installOpenCutWasm } from "@/commands/__tests__/wasm-setup";
import { createElement, isValidElement, type ReactNode } from "react";
import { renderToString } from "react-dom/server";
import type { RowValueClipboard } from "../components/row-value-menu";

beforeAll(async () => {
	await installOpenCutWasm();
});

async function fixture({ interpolated = false, targetAnimated = false } = {}) {
	const { EditorCore } = await import("@/core");
	const { buildDefaultScene } = await import("@/timeline/scenes");
	const { buildElementFromMedia } = await import("@/timeline/element-utils");
	const { MultiParamsTab } = await import("../components/multi-params-tab");
	const { PropertyParamField } =
		await import("../components/property-param-field");
	const { resolveAnimationPathValueAtTime } = await import("@/animation");
	const { mediaTime } = await import("@/wasm");
	const sec = (s: number) => mediaTime({ ticks: s * 120000 });
	EditorCore.reset();
	const editor = EditorCore.getInstance();
	editor.save.stop();
	const scene = buildDefaultScene({ name: "Row clipboard", isMain: true });
	editor.project.setActiveProject({
		project: {
			metadata: {
				id: "row-clipboard",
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
		[0, 0.2],
		[1, 0.4],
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
	const clips = () =>
		editor.timeline.getElementsWithTracks({ elements: refs() });
	const [animated, target] = refs();
	editor.timeline.upsertKeyframes({
		keyframes: [
			...(interpolated ? [
				{ ...animated, propertyPath: "opacity", time: sec(0), value: 0.2 },
				{ ...animated, propertyPath: "opacity", time: sec(2), value: 0.8 },
			] : [{ ...animated, propertyPath: "opacity", time: sec(1), value: 0.7 }]),
			...(targetAnimated ? [
				{ ...target, propertyPath: "opacity", time: sec(0), value: 0.2 },
				{ ...target, propertyPath: "opacity", time: sec(2), value: 0.6 },
			] : []),
		],
	});
	editor.playback.seek({ time: sec(1) });
	editor.selection.setSelectedElements({ elements: refs() });
	const atPlayhead = () =>
		clips().map(({ element }) =>
			resolveAnimationPathValueAtTime({
				animations: element.animations,
				propertyPath: "opacity",
				localTime: sec(1),
				fallbackValue: element.params.opacity ?? 1,
			}),
		);
	function row() {
		// Render the actual multi-inspector to obtain the real opacity row's callback.
		// The fixture/bridge does not substitute the row's resolved value, paste callback, or selection.
		let clipboard: RowValueClipboard | null = null;
		let shown: unknown;
		function visit(node: ReactNode) {
			if (Array.isArray(node)) {
				node.forEach(visit);
				return;
			}
			if (!isValidElement(node)) return;
			const props = node.props as {
				param?: { key: string };
				value?: unknown;
				mixed?: boolean;
				children?: ReactNode;
			};
			if (node.type === PropertyParamField && props.param?.key === "opacity") {
				shown = { value: props.value, mixed: props.mixed };
				const field = PropertyParamField(
					node.props as Parameters<typeof PropertyParamField>[0],
				);
				clipboard = field.props.valueClipboard;
				return;
			}
			visit(props.children);
		}
		function Harness() {
			const view = MultiParamsTab({
				items: clips().map(({ track, element }) => ({
					trackId: track.id,
					element,
				})),
			});
			visit(view);
			return null;
		}
		renderToString(createElement(Harness));
		if (!clipboard) throw Error("Actual mixed opacity row not rendered");
		return { clipboard: clipboard as RowValueClipboard, shown };
	}
	return { editor, clips, refs, atPlayhead, row };
}

test("copy from mixed animated opacity uses the first playhead value, not its hidden base", async () => {
	const f = await fixture();
	try {
		expect(f.atPlayhead()).toEqual([0.7, 0.4]);
		const { shown, clipboard } = f.row();
		expect(shown).toEqual({ value: 0.7, mixed: true });
		const copied = clipboard.copy();
		expect(copied?.values.opacity).toBe(0.7);
		expect(f.clips()[0].element.params.opacity).toBe(0.2);
	} finally {
		f.editor.save.stop();
	}
});

test("pasting a numeric value into percent opacity clamps in stored units for both clips; Undo restores both", async () => {
	const f = await fixture();
	try {
		const before = f.editor.command.depth();
		const { clipboard } = f.row();
		const copied = {
			values: { "transform.positionX": 60 },
			type: "number" as const,
			label: "Position X",
		};
		expect(clipboard.canPaste(copied)).toBe(true);
		clipboard.paste(copied);
		expect(f.atPlayhead()).toEqual([1, 1]);
		expect(f.clips()[1].element.params.opacity).toBe(1);
		expect(f.editor.command.depth()).toBe(before + 1);
		f.editor.command.undo();
		expect(f.atPlayhead()).toEqual([0.7, 0.4]);
		expect(f.editor.command.depth()).toBe(before);
	} finally {
		f.editor.save.stop();
	}
});

test("ordinary copied opacity and unscaled numbers retain their original stored values", async () => {
	const f = await fixture();
	try {
		const copied = {
			values: { opacity: 0.6 },
			type: "number" as const,
			label: "Opacity",
		};
		f.row().clipboard.paste(copied);
		expect(f.atPlayhead()).toEqual([0.6, 0.6]);
		const { pastableValue } = await import("@/params/value-clipboard");
		expect(
			pastableValue(
				{
					key: "rotate",
					label: "Rotation",
					type: "number",
					default: 0,
					min: -360,
					max: 360,
					step: 1,
				},
				{ values: { value: -75 }, label: "Other angle", type: "number" },
			),
		).toBe(-75);
	} finally {
		f.editor.save.stop();
	}
});

async function groupedClipboardFixture({
	rowId = "position",
	label = "Position",
	paths = ["transform.positionX", "transform.positionY"],
	base = [10, 20],
	key = [100, 200],
	interpolated = false,
	equalTargetLastAxis = false,
} = {}) {
	const f = await fixture();
	const { RowValueMenu } = await import("../components/row-value-menu");
	const { mediaTime } = await import("@/wasm");
	const { resolveAnimationPathValueAtTime } = await import("@/animation");
	const time = mediaTime({ ticks: 120000 });
	const [animated, target] = f.refs();
	const element = f.clips()[0].element;
	f.editor.timeline.updateElements({
		updates: [
			{
				...animated,
				patch: {
					params: {
						...element.params,
						...Object.fromEntries(paths.map((path, i) => [path, base[i]])),
					},
				},
			},
		],
	});
	const delta = rowId === "scale" ? .25 : 20;
	const endpoints = (ref: typeof animated, propertyPath: string, value: number) => [
		{ ...ref, propertyPath, value: value - delta, time: mediaTime({ ticks: 0 }) },
		{ ...ref, propertyPath, value: value + delta, time: mediaTime({ ticks: 240000 }) },
	];
	f.editor.timeline.upsertKeyframes({
		keyframes: [
			...paths.flatMap((propertyPath, i) => interpolated ? endpoints(animated, propertyPath, key[i]) : [{
				...animated, propertyPath, value: key[i], time,
			}]),
			...(equalTargetLastAxis ? endpoints(target, paths[paths.length-1], key[key.length-1]) : []),
		],
	});
	// The fallback clipboard callback used by the actual rendered Position row.
	// RowValueMenu itself has no hooks; the menu's content retains its real actions.
	const row = RowValueMenu({
		rowId,
		label,
		children: createElement("div"),
	});
	function findActions(node: ReactNode): RowValueClipboard | undefined {
		if (Array.isArray(node)) {
			for (const child of node) {
				const found = findActions(child);
				if (found) return found;
			}
			return;
		}
		if (!isValidElement(node)) return;
		const { actions, children } = node.props as {
			actions?: RowValueClipboard;
			children?: ReactNode;
		};
		return actions ?? findActions(children);
	}
	const actions = findActions(row);
	if (!actions) throw Error("Expected actual grouped row menu");
	const current = () =>
		f.clips().map(({ element }) =>
			paths.map((propertyPath) =>
				resolveAnimationPathValueAtTime({
					animations: element.animations,
					propertyPath,
					localTime: time,
					fallbackValue: element.params[propertyPath],
				}),
			),
		);
	return { ...f, actions, current };
}

test("grouped Position Copy value reads current animated axes", async () => {
	const f = await groupedClipboardFixture();
	try {
		expect(f.current()).toEqual([
			[100, 200],
			[0, 0],
		]);
		expect(f.actions.copy()?.values).toEqual({
			"transform.positionX": 100,
			"transform.positionY": 200,
		});
	} finally {
		f.editor.save.stop();
	}
});

test("grouped Position Paste value adjusts actual keys and static axes, in one reversible action", async () => {
	const f = await groupedClipboardFixture();
	try {
		const original = f.editor.command.depth();
		const value = {
			label: "Position",
			values: { "transform.positionX": 80, "transform.positionY": 90 },
		};
		expect(f.actions.canPaste(value)).toBe(true);
		f.actions.paste(value);
		expect(f.current()).toEqual([
			[80, 90],
			[80, 90],
		]);
		expect(f.clips()[0].element.params["transform.positionX"]).toBe(10);
		expect(f.clips()[0].element.params["transform.positionY"]).toBe(20);
		expect(f.atPlayhead()).toEqual([0.7, 0.4]);
		expect(f.editor.command.depth()).toBe(original + 1);
		f.editor.command.undo();
		expect(f.current()).toEqual([
			[100, 200],
			[0, 0],
		]);
		expect(f.editor.command.depth()).toBe(original);
		f.editor.command.redo();
		expect(f.current()).toEqual([
			[80, 90],
			[80, 90],
		]);
	} finally {
		f.editor.save.stop();
	}
});

test("grouped Scale clipboard keeps the mirror sign and both animated axes", async () => {
	const f = await groupedClipboardFixture({
		rowId: "scale",
		label: "Scale",
		paths: ["transform.scaleX", "transform.scaleY"],
		base: [-1, 1],
		key: [-1.25, 1.5],
	});
	try {
		expect(f.actions.copy()?.values).toEqual({
			"transform.scaleX": -1.25,
			"transform.scaleY": 1.5,
		});
		const value = {
			label: "Scale",
			values: { "transform.scaleX": -1.5, "transform.scaleY": 2 },
		};
		f.actions.paste(value);
		expect(f.current()).toEqual([
			[-1.5, 2],
			[-1.5, 2],
		]);
		f.editor.command.undo();
		expect(f.current()).toEqual([
			[-1.25, 1.5],
			[1, 1],
		]);
	} finally {
		f.editor.save.stop();
	}
});

test("Rotation row copies a keyed angle and pastes a new key rather than hidden base", async () => {
	const f = await groupedClipboardFixture({
		rowId: "rotation",
		label: "Rotate",
		paths: ["transform.rotate"],
		base: [15],
		key: [45],
	});
	try {
		expect(f.actions.copy()?.values).toEqual({ "transform.rotate": 45 });
		f.actions.paste({ label: "Rotate", values: { "transform.rotate": 90 } });
		expect(f.current()).toEqual([[90], [90]]);
		expect(f.clips()[0].element.params["transform.rotate"]).toBe(15);
		f.editor.command.undo();
		expect(f.current()).toEqual([[45], [0]]);
	} finally {
		f.editor.save.stop();
	}
});

for(const scope of ["selected","track"] as const){
	test(`actual Apply to ${scope} row menu edits the second clip's visible animation while leaving source keys and base intact`,async()=>{
		const f=await fixture();
		const { RowValueMenu }=await import("../components/row-value-menu");
		const { mediaTime }=await import("@/wasm");
		const { buildElementFromMedia }=await import("@/timeline/element-utils");
		const sec=(s:number)=>mediaTime({ticks:s*120000});
		const [source,target]=f.refs();
		// The second clip animates too, but its current 40% is only interpolated between keys.
		f.editor.timeline.upsertKeyframes({keyframes:[
			{...target,propertyPath:"opacity",time:sec(0),value:.2},
			{...target,propertyPath:"opacity",time:sec(2),value:.6},
		]});
		// A later, non-selected clip on the source track is outside this playhead.
		const later=buildElementFromMedia({mediaId:"later",mediaType:"video",name:"Later",duration:sec(2),startTime:sec(8)});
		f.editor.timeline.insertElement({element:{...later,params:{...later.params,opacity:.25}},placement:{mode:"explicit",trackId:source.trackId}});
		// Insertion selects the new clip; restore the actual two targets before opening the menu.
		f.editor.selection.setSelectedElements({elements:[source,target]});
		const getLater=()=>f.editor.scenes.getActiveScene().tracks.main.elements.find(element=>element.name==="Later")!;
		const laterBefore=structuredClone(getLater());
		expect(laterBefore.startTime).toBeGreaterThan(sec(1));
		const before=f.clips().map(({element})=>structuredClone(element));
		const depth=f.editor.command.depth();
		expect(f.atPlayhead()).toEqual([.7,.4]);
		const row=RowValueMenu({rowId:"opacity",label:"Opacity",clipboard:f.row().clipboard,children:createElement("div")});
		function find(node:ReactNode,predicate:(element:import("react").ReactElement)=>boolean):import("react").ReactElement|undefined{
			if(Array.isArray(node)){for(const child of node){const result=find(child,predicate);if(result)return result;}return;}
			if(!isValidElement(node))return;
			return predicate(node)?node:find((node.props as {children?:ReactNode}).children,predicate);
		}
		const menu=find(row,n=>typeof (n.props as {actions?:unknown}).actions==="object")!;
		let apply!:()=>void;
		function Harness(){
			const items=(menu.type as (props:unknown)=>ReactNode)(menu.props);
			const item=find(items,n=>(n.props as {"data-apply-scope"?:string})["data-apply-scope"]===scope)!;
			const props=item.props as {disabled?:boolean;onSelect:()=>void};
			expect(props.disabled).toBe(false);
			apply=props.onSelect;
			return null;
		}
		renderToString(createElement(Harness));
		try{
			apply();
			expect(f.atPlayhead()).toEqual([.7,.7]);
			const after=f.clips().map(({element})=>element);
			expect(after[0]).toEqual(before[0]); // no new key or hidden base change on the source
			expect(after[1].params.opacity).toBe(before[1].params.opacity);
			expect(after[1].animations?.opacity).not.toEqual(before[1].animations?.opacity);
			expect(getLater().params.opacity).toBe(scope==="track"?.7:.25);
			expect(getLater().animations).toEqual(laterBefore.animations);
			expect(f.editor.command.depth()).toBe(depth+1);
			const afterOnce=structuredClone(f.clips().map(({element})=>element));
			const laterOnce=structuredClone(getLater());
			apply(); // applying the already visible value cannot generate a redundant key or Undo
			expect(f.clips().map(({element})=>element)).toEqual(afterOnce);
			expect(getLater()).toEqual(laterOnce);
			expect(f.editor.command.depth()).toBe(depth+1);
			f.editor.command.undo();
			expect(f.clips().map(({element})=>element)).toEqual(before);
			expect(getLater()).toEqual(laterBefore);
			expect(f.editor.command.depth()).toBe(depth);
		}finally{f.editor.save.stop();}
	});
}

async function separateScaleFixture(axis:"X"|"Y"){
	const f=await fixture();
	const {TransformSection}=await import("../sections/transform");
	const {InspectorRow}=await import("../components/inspector-ui");
	const {RowValueMenu}=await import("../components/row-value-menu");
	const {mediaTime}=await import("@/wasm");
	const {resolveAnimationPathValueAtTime}=await import("@/animation");
	const time=mediaTime({ticks:120000});
	const refs=f.refs();
	const paths=["transform.scaleX","transform.scaleY"];
	const base=[[-1,-1],[1.2,1]];
	const key=[[-1.5,-.75],[.8,.5]];
	f.editor.timeline.updateElements({updates:f.clips().map(({element},i)=>({
		...refs[i],patch:{params:{...element.params,...Object.fromEntries(paths.map((path,j)=>[path,base[i][j]]))}},
	}))});
	f.editor.timeline.upsertKeyframes({keyframes:refs.flatMap((ref,i)=>paths.map((propertyPath,j)=>({
		...ref,propertyPath,time,value:key[i][j],
	})))});
	const rowId="transform.scale"+axis;
	type El=import("react").ReactElement;
	function find(node:ReactNode,predicate:(element:El)=>boolean):El|undefined{
		if(Array.isArray(node)){for(const child of node){const result=find(child,predicate);if(result)return result;}return;}
		if(!isValidElement(node))return;
		return predicate(node)?node:find((node.props as {children?:ReactNode}).children,predicate);
	}
	const actualMenu=(index:number)=>{
		f.editor.selection.setSelectedElements({elements:[refs[index]]});
		let actions!:RowValueClipboard;
		function Harness(){
			const row=find(TransformSection({element:f.clips()[index].element,trackId:refs[index].trackId}),n=>n.type===InspectorRow&&(n.props as {rowId?:string}).rowId===rowId);
			if(!row)throw Error("Actual separate Scale "+axis+" row missing");
			const props=row.props as Parameters<typeof InspectorRow>[0];
			const menu=RowValueMenu({rowId:props.rowId,label:String(props.label),clipboard:props.valueClipboard,children:createElement("div")});
			const items=find(menu,n=>!!(n.props as {actions?:RowValueClipboard}).actions);
			if(!items)throw Error("Actual Scale axis row menu missing");
			actions=(items.props as {actions:RowValueClipboard}).actions;
			return null;
		}
		renderToString(createElement(Harness));
		return actions;
	};
	const visible=(index:number,path:string)=>{
		const element=f.clips()[index].element;
		return resolveAnimationPathValueAtTime({animations:element.animations,propertyPath:path,localTime:time,fallbackValue:element.params[path]});
	};
	return {...f,actualMenu,visible,rowId,otherId:axis==="X"?paths[1]:paths[0],expected:axis==="X"?-1.5:-.75};
}

for(const axis of ["X","Y"] as const){
	test(`actual separate Scale ${axis} Copy uses animated signed value, not hidden base`,async()=>{
		const f=await separateScaleFixture(axis);
		try{
			const visible=f.visible(0,f.rowId);
			expect(visible).toBe(f.expected);
			const copied=f.actualMenu(0).copy();
			expect(copied?.values[f.rowId]).toBe(visible);
			expect(f.clips()[0].element.params[f.rowId]).toBe(-1);
		}finally{f.editor.save.stop();}
	});
	test(`actual separate Scale ${axis} Paste changes target key with sign, not base or other axis; one Undo`,async()=>{
		const f=await separateScaleFixture(axis);
		try{
			const before=f.clips().map(({element})=>structuredClone(element));
			const depth=f.editor.command.depth(),other=f.visible(1,f.otherId);
			const menu=f.actualMenu(1),copied={label:"Scale "+axis,values:{[f.rowId]:f.expected}};
			expect(menu.canPaste(copied)).toBe(true);
			menu.paste(copied);
			expect(f.visible(1,f.rowId)).toBe(f.expected);
			expect(f.visible(1,f.otherId)).toBe(other);
			const after=f.clips().map(({element})=>element);
			expect(after[0]).toEqual(before[0]);
			expect(after[1].params).toEqual(before[1].params);
			expect(after[1].animations?.[f.otherId]).toEqual(before[1].animations?.[f.otherId]);
			expect(f.editor.command.depth()).toBe(depth+1);
			const afterOnce=structuredClone(after);
			menu.paste(copied);
			expect(f.clips().map(({element})=>element)).toEqual(afterOnce);
			expect(f.editor.command.depth()).toBe(depth+1);
			f.editor.command.undo();
			expect(f.clips().map(({element})=>element)).toEqual(before);
			expect(f.editor.command.depth()).toBe(depth);
		}finally{f.editor.save.stop();}
	});
}

for (const targetAnimated of [false, true]) {
	test(`actual direct Mixed row Copy/Paste updates ${targetAnimated ? "the other animation" : "the other static clip"} without adding a key to an already-visible source`, async () => {
		const f = await fixture({ interpolated: true, targetAnimated });
		try {
			const before = f.clips().map(({ element }) => structuredClone(element));
			const depth = f.editor.command.depth();
			expect(f.atPlayhead()).toEqual([.5,.4]);
			const { clipboard, shown } = f.row();
			expect(shown).toEqual({ value: .5, mixed: true });
			const copied = clipboard.copy()!;
			expect(copied.values.opacity).toBe(.5);
			clipboard.paste(copied);
			expect(f.atPlayhead()).toEqual([.5,.5]);
			expect(f.clips()[0].element).toEqual(before[0]);
			expect(f.editor.command.depth()).toBe(depth+1);
			const target = f.clips()[1].element;
			if (targetAnimated) {
				expect(target.params).toEqual(before[1].params);
				const keys = target.animations?.opacity?.keys;
				const originalKeys = before[1].animations?.opacity?.keys;
				if (!Array.isArray(keys) || !Array.isArray(originalKeys)) throw Error("Expected scalar opacity animation keys");
				expect(keys).toHaveLength(3);
				expect(keys.filter(key=>key.time!==120000)).toEqual(originalKeys);
			} else expect(target.params.opacity).toBe(.5);
			const after = f.clips().map(({ element }) => structuredClone(element));
			f.row().clipboard.paste(copied);
			expect(f.clips().map(({ element }) => element)).toEqual(after);
			expect(f.editor.command.depth()).toBe(depth+1);
			f.editor.command.undo();
			expect(f.clips().map(({ element }) => element)).toEqual(before);
			expect(f.editor.command.depth()).toBe(depth);
		} finally { f.editor.timeline.discardPreview(); f.editor.save.stop(); }
	});
}

for (const row of [
	{ rowId:"position", label:"Position", paths:["transform.positionX","transform.positionY"], base:[10,20], key:[100,200], equalTargetLastAxis:true },
	{ rowId:"scale", label:"Scale", paths:["transform.scaleX","transform.scaleY"], base:[-1,1], key:[-1.25,1.5], equalTargetLastAxis:false },
	{ rowId:"rotation", label:"Rotate", paths:["transform.rotate"], base:[15], key:[45], equalTargetLastAxis:false },
]) {
	test(`actual grouped ${row.label} Copy/Paste skips already-visible source and matching axes at an unkeyed frame`, async () => {
		const f = await groupedClipboardFixture({ ...row, interpolated:true });
		try {
			const depth = f.editor.command.depth();
			const before = f.clips().map(({element})=>structuredClone(element));
			expect(f.current()[0]).toEqual(row.key);
			const copied = f.actions.copy()!;
			expect(copied.values).toEqual(Object.fromEntries(row.paths.map((key,i)=>[key,row.key[i]])));
			f.actions.paste(copied);
			expect(f.current()).toEqual([row.key,row.key]);
			expect(f.clips()[0].element).toEqual(before[0]);
			if(row.equalTargetLastAxis) {
				const last = row.paths[row.paths.length-1];
				expect(f.clips()[1].element.animations?.[last]).toEqual(before[1].animations?.[last]);
			}
			expect(f.editor.command.depth()).toBe(depth+1);
			const once = f.clips().map(({element})=>structuredClone(element));
			f.actions.paste(copied);
			expect(f.clips().map(({element})=>element)).toEqual(once);
			expect(f.editor.command.depth()).toBe(depth+1);
			f.editor.command.undo();
			expect(f.clips().map(({element})=>element)).toEqual(before);
			expect(f.editor.command.depth()).toBe(depth);
		} finally { f.editor.save.stop(); }
	});
}

async function singleOpacityRow(f: Awaited<ReturnType<typeof fixture>>, index = 0) {
	const { ElementParamField } = await import("../components/element-params-tab");
	const { PropertyParamField } = await import("../components/property-param-field");
	const { getElementParams } = await import("@/params/registry");
	const { getElementPlayhead } = await import("../hooks/use-element-playhead");
	const ref = f.refs()[index];
	f.editor.selection.setSelectedElements({elements:[ref]});
	let clipboard!:RowValueClipboard;
	let shown:unknown;
	function Harness() {
		const element=f.clips()[index].element;
		const param=getElementParams({element}).find(p=>p.key==="opacity")!;
		const props=ElementParamField({element,trackId:ref.trackId,param,baseValue:element.params.opacity,
			...getElementPlayhead({playheadTime:f.editor.playback.getCurrentTime(),startTime:element.startTime,duration:element.duration}),
		}).props;
		shown=props.value;
		clipboard=PropertyParamField(props).props.valueClipboard;
		return null;
	}
	renderToString(createElement(Harness));
	return {clipboard,shown};
}

test("actual single Opacity row Paste at an unkeyed visible midpoint is a no-op for the same value",async()=>{
	const f=await fixture({interpolated:true});
	try {
		const original=f.clips().map(({element})=>structuredClone(element)),depth=f.editor.command.depth();
		const row=await singleOpacityRow(f);
		expect(row.shown).toBe(.5);
		const copied=row.clipboard.copy()!;
		expect(copied.values.opacity).toBe(.5);
		row.clipboard.paste(copied);
		expect(f.clips().map(({element})=>element)).toEqual(original);
		expect(f.editor.command.depth()).toBe(depth);
		const other={label:"Opacity",type:"number" as const,values:{opacity:.6}};
		row.clipboard.paste(other);
		expect(f.atPlayhead()).toEqual([.6,.4]);
		const after=f.clips().map(({element})=>structuredClone(element));
		expect(after[0].params).toEqual(original[0].params);
		expect(after[1]).toEqual(original[1]);
		const keys=after[0].animations?.opacity?.keys,oldKeys=original[0].animations?.opacity?.keys;
		if(!Array.isArray(keys)||!Array.isArray(oldKeys))throw Error("Expected opacity keys");
		expect(keys).toHaveLength(3);
		expect(keys.filter(k=>k.time!==120000)).toEqual(oldKeys);
		expect(f.editor.command.depth()).toBe(depth+1);
		(await singleOpacityRow(f)).clipboard.paste(other);
		expect(f.clips().map(({element})=>element)).toEqual(after);
		expect(f.editor.command.depth()).toBe(depth+1);
		f.editor.command.undo();
		expect(f.clips().map(({element})=>element)).toEqual(original);
		expect(f.editor.command.depth()).toBe(depth);
	}finally{f.editor.save.stop();}
});

test("an old single-row Paste action cannot edit either clip after its selection changes",async()=>{
	const f=await fixture({interpolated:true});
	try {
		const original=f.clips().map(({element})=>structuredClone(element)),depth=f.editor.command.depth();
		const old=await singleOpacityRow(f,0);
		await singleOpacityRow(f,1);
		old.clipboard.paste({label:"Opacity",type:"number",values:{opacity:.6}});
		expect(f.clips().map(({element})=>element)).toEqual(original);
		expect(f.editor.command.depth()).toBe(depth);
	}finally{f.editor.save.stop();}
});
