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
