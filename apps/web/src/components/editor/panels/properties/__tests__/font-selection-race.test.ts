import { beforeAll, expect, test } from "bun:test";
import { createElement, isValidElement, type ComponentProps, type ReactElement, type ReactNode } from "react";
import { renderToString } from "react-dom/server";
import { installOpenCutWasm } from "@/commands/__tests__/wasm-setup";

beforeAll(async () => installOpenCutWasm());

function find(node: ReactNode, predicate:(node:ReactElement)=>boolean):ReactElement|undefined {
	if(Array.isArray(node)){for(const child of node){const found=find(child,predicate);if(found)return found;}return;}
	if(!isValidElement(node))return;
	if(predicate(node))return node;
	return find((node.props as {children?:ReactNode}).children,predicate);
}

for (const [first,last,completion] of [["Montserrat","Manrope","latest-first"],["Rubik","Inter","earliest-first"]] as const) {
test(`latest actual Inspector font selection wins with ${completion} font loading`, async ()=>{
	const {EditorCore}=await import("@/core");
	const {buildDefaultScene}=await import("@/timeline/scenes");
	const {buildTextElement}=await import("@/timeline/element-utils");
	const {mediaTime}=await import("@/wasm");
	const {ParamRows,ElementParamField}=await import("../components/element-params-tab");
	const {PropertyParamField}=await import("../components/property-param-field");
	const {FontPicker}=await import("@/components/ui/font-picker");
	const {clearFontAtlasCache}=await import("@/fonts/google-fonts");
	const sec=(v:number)=>mediaTime({ticks:v*120000});
	EditorCore.reset();
	const editor=EditorCore.getInstance();
	editor.save.stop();
	const scene=buildDefaultScene({name:"Font QA",isMain:true});
	editor.project.setActiveProject({project:{
		metadata:{id:"font-race",name:"QA",createdAt:new Date(0),updatedAt:new Date(0)},
		scenes:[scene],currentSceneId:scene.id,
		settings:{fps:{numerator:30,denominator:1},canvasSize:{width:1920,height:1080},background:{type:"color",color:"#000000"}},
		version:1,
	} as never});
	editor.scenes.setScenes({scenes:[scene],activeSceneId:scene.id});
	const clip=buildTextElement({raw:{name:"Text",duration:sec(4)},startTime:sec(0)});
	editor.timeline.insertElement({element:{...clip,params:{...clip.params,fontFamily:"Arial"}},placement:{mode:"auto",trackType:"text",newTrack:true}});
	const track=editor.scenes.getActiveScene().tracks.overlay.find(tr=>tr.elements.some(el=>el.type==="text"))!;
	const ref={trackId:track.id,elementId:track.elements[0].id};
	editor.selection.setSelectedElements({elements:[ref]});
	const read=()=>editor.timeline.getElementsWithTracks({elements:[ref]})[0].element;
	const before=structuredClone(read()),depth=editor.command.depth();
	const callbacks=new Map<string,()=>unknown>();

	function Harness(){
		const row=find(ParamRows({element:read(),trackId:ref.trackId,rows:["fontFamily"]}),n=>n.type===ElementParamField)!;
		const field=ElementParamField(row.props as ComponentProps<typeof ElementParamField>);
		const property=PropertyParamField(field.props as ComponentProps<typeof PropertyParamField>);
		const control=(property.props as {children:ReactElement}).children;
		const picker=find((control.type as (props:unknown)=>ReactNode)(control.props),n=>n.type===FontPicker)!;
		const tree=FontPicker(picker.props as ComponentProps<typeof FontPicker>);
		// The actual list behind the popover's Built-in tab. Both buttons use FontPicker's same real selection handler.
		const list=find(tree,n=>typeof (n.props as {onFontSelect?:unknown}).onFontSelect==="function")!;
		const listContent=(list.type as (props:unknown)=>ReactNode)(list.props);
		for(const family of [first,last]){
			const button=find(listContent,n=>(n.props as {"data-font-family"?:string})["data-font-family"]===family);
			if(!button)throw Error("Visible font choice missing: "+family);
			callbacks.set(family,(button.props as {onClick:()=>unknown}).onClick);
		}
		return null;
	}
	renderToString(createElement(Harness));
	clearFontAtlasCache();
	// Only the FontFace platform loading primitive is replaced, not the picker, transaction, or text project.
	// Delayed bundled face reads are deterministic and no external requests are made.
	const pending=new Map<string,{promise:Promise<void>,release:()=>void}>();
	for (const family of [first,last]){
		let release!:()=>void;
		const promise=new Promise<void>(resolve=>{release=resolve});
		pending.set(family,{promise,release});
	}
	const global=globalThis as unknown as {document?:unknown;FontFace?:unknown};
	const hadDoc="document" in global,hadFace="FontFace" in global,oldDoc=global.document,oldFace=global.FontFace;
	global.document={fonts:{add(){},delete(){}}};
	global.FontFace=class {
		constructor(readonly family:string){}
		load(){return pending.get(this.family)?.promise??Promise.resolve();}
	};
	let firstDone:Promise<unknown>|undefined,lastDone:Promise<unknown>|undefined;
	try{
		// Earlier font is still loading, so the list remains interactable and the next font can be clicked.
		firstDone=Promise.resolve(callbacks.get(first)!());
		lastDone=Promise.resolve(callbacks.get(last)!());
		if (completion === "latest-first") {
			pending.get(last)!.release();await lastDone;
			expect(read().params.fontFamily).toBe(last);
			pending.get(first)!.release();await firstDone;
		} else {
			pending.get(first)!.release();await firstDone;
			expect(read()).toEqual(before);
			expect(editor.command.depth()).toBe(depth);
			pending.get(last)!.release();await lastDone;
		}
		expect({font:read().params.fontFamily,steps:editor.command.depth()-depth}).toEqual({font:last,steps:1});
		editor.command.undo();
		expect(read()).toEqual(before);
	}finally{
		for(const item of pending.values())item.release();
		await Promise.allSettled([firstDone,lastDone]);
		if(hadDoc)global.document=oldDoc;else delete global.document;
		if(hadFace)global.FontFace=oldFace;else delete global.FontFace;
		editor.save.stop();
	}
});
}

for(const [change,family] of [["project copy","Unbounded"],["scene","Oswald"],["selected clip","Jost"]] as const){
	test(`pending actual Inspector font selection cannot mutate a different ${change}`,async()=>{
		const {EditorCore}=await import("@/core");
		const {buildDefaultScene}=await import("@/timeline/scenes");
		const {buildTextElement}=await import("@/timeline/element-utils");
		const {mediaTime}=await import("@/wasm");
		const {ParamRows,ElementParamField}=await import("../components/element-params-tab");
		const {PropertyParamField}=await import("../components/property-param-field");
		const {FontPicker}=await import("@/components/ui/font-picker");
		const {clearFontAtlasCache}=await import("@/fonts/google-fonts");
		const sec=(s:number)=>mediaTime({ticks:s*120000});
		EditorCore.reset();const editor=EditorCore.getInstance();editor.save.stop();
		const scene=buildDefaultScene({name:"Font owner QA",isMain:true});
		editor.project.setActiveProject({project:{
			metadata:{id:"owner-a",name:"QA A",createdAt:new Date(0),updatedAt:new Date(0)},
			scenes:[scene],currentSceneId:scene.id,
			settings:{fps:{numerator:30,denominator:1},canvasSize:{width:1920,height:1080},background:{type:"color",color:"#000000"}},
			version:1,
		} as never});
		editor.scenes.setScenes({scenes:[scene],activeSceneId:scene.id});
		for(const name of ["First","Second"]){
			const clip=buildTextElement({raw:{name,duration:sec(4)},startTime:sec(0)});
			editor.timeline.insertElement({element:{...clip,params:{...clip.params,fontFamily:"Arial"}},placement:{mode:"auto",trackType:"text",newTrack:true}});
		}
		const refs=editor.scenes.getActiveScene().tracks.overlay.flatMap(tr=>tr.elements.filter(el=>el.type==="text").map(el=>({trackId:tr.id,elementId:el.id,name:el.name}))).sort((a,b)=>a.name.localeCompare(b.name)).map(({trackId,elementId})=>({trackId,elementId}));
		const [first,second]=refs;
		editor.selection.setSelectedElements({elements:[first]});
		const read=()=>editor.timeline.getElementsWithTracks({elements:refs}).map(({element})=>element);
		const original={...editor.project.getActive(),scenes:[structuredClone(editor.scenes.getActiveScene())],currentSceneId:scene.id};
		const originalSession=editor.project.getSessionRevision();
		let select!:()=>unknown;
		function Harness(){
			const row=find(ParamRows({element:read()[0],trackId:first.trackId,rows:["fontFamily"]}),n=>n.type===ElementParamField)!;
			const field=ElementParamField(row.props as ComponentProps<typeof ElementParamField>);
			const property=PropertyParamField(field.props as ComponentProps<typeof PropertyParamField>);
			const control=(property.props as {children:ReactElement}).children;
			const picker=find((control.type as (props:unknown)=>ReactNode)(control.props),n=>n.type===FontPicker)!;
			const tree=FontPicker(picker.props as ComponentProps<typeof FontPicker>);
			const list=find(tree,n=>typeof (n.props as {onFontSelect?:unknown}).onFontSelect==="function")!;
			const choices=(list.type as (props:unknown)=>ReactNode)(list.props);
			const button=find(choices,n=>(n.props as {"data-font-family"?:string})["data-font-family"]===family)!;
			select=(button.props as {onClick:()=>unknown}).onClick;
			return null;
		}
		renderToString(createElement(Harness));clearFontAtlasCache();
		let release!:()=>void,loads=0;
		const pending=new Promise<void>(resolve=>{release=resolve});
		const global=globalThis as unknown as {document?:unknown;FontFace?:unknown};
		const hadDoc="document" in global,hadFace="FontFace" in global,oldDoc=global.document,oldFace=global.FontFace;
		global.document={fonts:{add(){},delete(){}}};
		global.FontFace=class{
			constructor(readonly family:string){}
			load(){if(this.family===family){loads++;return pending;}return Promise.resolve();}
		};
		let finished:Promise<unknown>|undefined;
		try{
			finished=Promise.resolve(select());
			expect(loads).toBeGreaterThan(0);
			expect(read()[0].params.fontFamily).toBe("Arial");
			if(change==="project copy"){
				// Duplicate Projects preserves these timeline IDs while changing metadata.id.
				const copy=structuredClone(original);copy.metadata.id="owner-b";copy.metadata.name="QA B";
				editor.project.setActiveProject({project:copy});editor.scenes.setScenes({scenes:copy.scenes,activeSceneId:copy.currentSceneId});
				editor.command.clear();editor.selection.setSelectedElements({elements:[first]});
				expect(editor.project.getSessionRevision()).not.toBe(originalSession);
			}else if(change==="scene"){
				const copy=structuredClone(original),newScene=copy.scenes[0];newScene.id="owner-scene-b";newScene.name="QA Scene B";
				editor.scenes.setScenes({scenes:[newScene],activeSceneId:newScene.id});
				editor.command.clear();editor.selection.setSelectedElements({elements:[first]});
				expect(editor.project.getSessionRevision()).toBe(originalSession);
			}else{
				editor.selection.setSelectedElements({elements:[second]});
			}
			const before=structuredClone(read()),depth=editor.command.depth();
			release();await finished;
			expect(read()).toEqual(before);
			expect(editor.command.depth()).toBe(depth);
			expect(editor.timeline.isPreviewActive()).toBe(false);
		}finally{
			release();await Promise.allSettled([finished]);
			if(hadDoc)global.document=oldDoc;else delete global.document;
			if(hadFace)global.FontFace=oldFace;else delete global.FontFace;
			editor.save.stop();
		}
	});
}

test("font owner guard rejects a removed/replaced mask and a returned project session with identical IDs",async()=>{
	const {EditorCore}=await import("@/core");
	const {buildDefaultScene}=await import("@/timeline/scenes");
	const {buildElementFromMedia}=await import("@/timeline/element-utils");
	const {buildDefaultMaskInstance}=await import("@/masks");
	const {mediaTime}=await import("@/wasm");
	const {captureFontChoiceOwner}=await import("../hooks/font-choice-owner");
	const sec=(s:number)=>mediaTime({ticks:s*120000});
	EditorCore.reset();const editor=EditorCore.getInstance();editor.save.stop();
	const scene=buildDefaultScene({name:"Mask owner QA",isMain:true});
	editor.project.setActiveProject({project:{
		metadata:{id:"mask-owner-a",name:"QA Mask A",createdAt:new Date(0),updatedAt:new Date(0)},
		scenes:[scene],currentSceneId:scene.id,
		settings:{fps:{numerator:30,denominator:1},canvasSize:{width:1920,height:1080},background:{type:"color",color:"#000000"}},
		version:1,
	} as never});
	editor.scenes.setScenes({scenes:[scene],activeSceneId:scene.id});
	const mask=buildDefaultMaskInstance({maskType:"text",elementSize:{width:1920,height:1080}});
	const clip=buildElementFromMedia({mediaId:"qa",mediaType:"video",name:"QA",duration:sec(4),startTime:sec(0)});
	if(clip.type!=="video")throw Error("Expected maskable video fixture");
	editor.timeline.insertElement({element:{...clip,masks:[mask]},placement:{mode:"explicit",trackId:scene.tracks.main.id}});
	const ref={trackId:scene.tracks.main.id,elementId:editor.scenes.getActiveScene().tracks.main.elements[0].id};
	editor.selection.setSelectedElements({elements:[ref]});
	const original={...editor.project.getActive(),scenes:[structuredClone(editor.scenes.getActiveScene())],currentSceneId:scene.id};
	const maskOwner=captureFontChoiceOwner(mask.id);
	expect(maskOwner()).toBe(true);
	const replacement={...buildDefaultMaskInstance({maskType:"rectangle",elementSize:{width:1920,height:1080}}),id:mask.id};
	editor.timeline.updateElements({updates:[{...ref,patch:{masks:[replacement]}}]});
	expect(maskOwner()).toBe(false);
	editor.command.undo();expect(maskOwner()).toBe(true);
	const copy=structuredClone(original);copy.metadata.id="mask-owner-b";
	editor.project.setActiveProject({project:copy});
	editor.scenes.setScenes({scenes:copy.scenes,activeSceneId:copy.currentSceneId});
	editor.project.setActiveProject({project:original});
	editor.scenes.setScenes({scenes:original.scenes,activeSceneId:original.currentSceneId});
	editor.selection.setSelectedElements({elements:[ref]});
	expect(maskOwner()).toBe(false); // same project, scene and element IDs but different session
	expect(captureFontChoiceOwner(mask.id)()).toBe(true);
	editor.save.stop();
});
