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
	return predicate(node) ? node : find((node.props as {children?: ReactNode}).children, predicate);
}

async function fixture(beforeClip: boolean) {
	const { EditorCore } = await import("@/core");
	const { buildDefaultScene } = await import("@/timeline/scenes");
	const { buildElementFromMedia } = await import("@/timeline/element-utils");
	const { mediaTime } = await import("@/wasm");
	const { TransformSection } = await import("../sections/transform");
	const { InspectorRow } = await import("../components/inspector-ui");
	const { NumberParamField } = await import("../components/property-param-field");
	const { RowValueMenu } = await import("../components/row-value-menu");
	const sec = (v:number)=>mediaTime({ticks:v*120000});
	EditorCore.reset(); const editor=EditorCore.getInstance(); editor.save.stop();
	const scene=buildDefaultScene({name:"Outside transform QA",isMain:true});
	editor.project.setActiveProject({project:{
		metadata:{id:"outside-transform",name:"QA",createdAt:new Date(0),updatedAt:new Date(0)},
		scenes:[scene],currentSceneId:scene.id,
		settings:{fps:{numerator:30,denominator:1},canvasSize:{width:1920,height:1080},background:{type:"color",color:"#000000"}},version:1,
	} as never});
	editor.scenes.setScenes({scenes:[scene],activeSceneId:scene.id});
	for(const [i,name] of (beforeClip ? ["B","A"]:["A","B"]).entries()){
		const clip=buildElementFromMedia({mediaId:name,mediaType:"video",name,duration:sec(4),startTime:sec(i*4)});
		editor.timeline.insertElement({element:{...clip,params:{...clip.params,
			"transform.positionX":40,"transform.positionY":20,"transform.rotate":10,"transform.scaleX":-1,"transform.scaleY":.5,
		}},placement:{mode:"explicit",trackId:scene.tracks.main.id}});
	}
	const main=editor.scenes.getActiveScene().tracks.main;
	const ref={trackId:main.id,elementId:main.elements.find(el=>el.name==="A")!.id};
	editor.selection.setSelectedElements({elements:[ref]});
	editor.timeline.upsertKeyframes({keyframes:[
		{...ref,propertyPath:"transform.positionX",time:sec(0),value:20},
		{...ref,propertyPath:"transform.positionX",time:sec(2),value:80},
		{...ref,propertyPath:"transform.rotate",time:sec(0),value:30},
		{...ref,propertyPath:"transform.rotate",time:sec(2),value:60},
		{...ref,propertyPath:"transform.scaleX",time:sec(0),value:-.8},
		{...ref,propertyPath:"transform.scaleX",time:sec(2),value:-1.2},
	]});
	editor.playback.seek({time:sec(beforeClip?1:5)});
	const read=(live=false)=>{
		const tracks=(live&&editor.timeline.getPreviewTracks())||editor.scenes.getActiveScene().tracks;
		return tracks.main.elements.find(el=>el.id===ref.elementId)!;
	};
	const state=()=>({clip:structuredClone(read()),depth:editor.command.depth(),preview:editor.timeline.isPreviewActive()});
	function control(path:string,rowId:string) {
		let props!:ComponentProps<typeof NumberParamField>;
		let clipboard!:RowValueClipboard;
		let keyDisabled:boolean|undefined;
		function Harness() {
			const row=find(TransformSection({element:read(true),trackId:ref.trackId}),n=>n.type===InspectorRow&&(n.props as ComponentProps<typeof InspectorRow>).rowId===rowId);
			if(!row)throw Error("Actual Transform row missing: "+rowId);
			const rowProps=row.props as ComponentProps<typeof InspectorRow>;
			keyDisabled=rowProps.keyframe?.isDisabled;
			const field=find(rowProps.children,n=>n.type===NumberParamField&&(n.props as ComponentProps<typeof NumberParamField>).param.key===path);
			if(!field)throw Error("Actual Transform field missing: "+path);
			props=field.props as ComponentProps<typeof NumberParamField>;
			const menu=RowValueMenu({rowId:rowProps.rowId,label:String(rowProps.label),clipboard:rowProps.valueClipboard,children:createElement("div")});
			const items=find(menu,n=>!!(n.props as {actions?:RowValueClipboard}).actions);
			if(!items)throw Error("Actual Transform row menu missing");
			clipboard=(items.props as {actions:RowValueClipboard}).actions;
			return null;
		}
		renderToString(createElement(Harness));
		return {props,clipboard,keyDisabled};
	}
	const seekInside=()=>editor.playback.seek({time:sec(beforeClip?5:1)});
	return {editor,read,state,control,seekInside};
}

for(const beforeClip of [false,true]) for(const spec of [
	{path:"transform.positionX",rowId:"position",base:40,display:40,edited:60,after:60,inside:50,insideCopy:50},
	{path:"transform.rotate",rowId:"rotation",base:10,display:10,edited:15,after:15,inside:45,insideCopy:45},
	{path:"transform.scaleX",rowId:"transform.scaleX",base:-1,display:100,edited:150,after:-1.5,inside:100,insideCopy:-1},
]) {
	test(`actual ${spec.rowId} Inspector outside (${beforeClip?"before start":"after end"}) displays the base it really edits and copies, not an endpoint key`,async()=>{
		const f=await fixture(beforeClip);
		try {
			const original=f.state(),field=f.control(spec.path,spec.rowId);
			expect(field.props.value).toBe(spec.display);
			expect(field.clipboard.copy()?.values[spec.path]).toBe(spec.base);
			expect(field.keyDisabled).toBe(true);
			field.props.onPreview(spec.edited);
			expect(f.control(spec.path,spec.rowId).props.value).toBe(spec.edited);
			field.props.onCommit();
			const after=f.control(spec.path,spec.rowId);
			expect(after.props.value).toBe(spec.edited);
			expect(after.clipboard.copy()?.values[spec.path]).toBe(spec.after);
			expect(f.read().params[spec.path]).toBe(spec.after);
			expect(f.read().animations).toEqual(original.clip.animations);
			expect(f.state().depth).toBe(original.depth+1);
			f.seekInside();
			const inside=f.control(spec.path,spec.rowId);
			expect(inside.props.value).toBe(spec.inside);
			expect(inside.clipboard.copy()?.values[spec.path]).toBe(spec.insideCopy);
			expect(inside.keyDisabled).toBe(false);
			f.editor.command.undo();
			expect(f.state()).toEqual(original);
		} finally { f.editor.timeline.discardPreview(); f.editor.save.stop(); }
	});
}
