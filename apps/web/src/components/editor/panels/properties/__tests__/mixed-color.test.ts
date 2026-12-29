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

async function fixture(secondColor:string, firstColor="#ffffff") {
	const {EditorCore}=await import("@/core");
	const {buildDefaultScene}=await import("@/timeline/scenes");
	const {buildTextElement}=await import("@/timeline/element-utils");
	const {mediaTime}=await import("@/wasm");
	const {MultiParamsTab}=await import("../components/multi-params-tab");
	const {PropertyParamField}=await import("../components/property-param-field");
	const {ColorPicker,ColorPickerContent}=await import("@/components/ui/color-picker");
	const {Input}=await import("@/components/ui/input");
	const sec=(v:number)=>mediaTime({ticks:v*120000});
	EditorCore.reset();
	const editor=EditorCore.getInstance();
	editor.save.stop();
	const scene=buildDefaultScene({name:"Mixed color QA",isMain:true});
	editor.project.setActiveProject({project:{
		metadata:{id:"mixed-color",name:"QA",createdAt:new Date(0),updatedAt:new Date(0)},
		scenes:[scene],currentSceneId:scene.id,
		settings:{fps:{numerator:30,denominator:1},canvasSize:{width:1920,height:1080},background:{type:"color",color:"#000000"}},
		version:1,
	} as never});
	editor.scenes.setScenes({scenes:[scene],activeSceneId:scene.id});
	for(const [name,color] of [["A",firstColor],["B",secondColor]]){
		const clip=buildTextElement({raw:{name,duration:sec(4)},startTime:sec(0)});
		editor.timeline.insertElement({element:{...clip,params:{...clip.params,color}},placement:{mode:"auto",trackType:"text",newTrack:true}});
	}
	const refs=editor.scenes.getActiveScene().tracks.overlay.flatMap(tr=>tr.elements.filter(el=>el.type==="text").map(el=>({trackId:tr.id,elementId:el.id,name:el.name}))).sort((a,b)=>a.name.localeCompare(b.name)).map(({trackId,elementId})=>({trackId,elementId}));
	editor.selection.setSelectedElements({elements:refs});
	const read=()=>editor.timeline.getElementsWithTracks({elements:refs}).map(({element})=>element);
	const state=()=>({clips:structuredClone(read()),depth:editor.command.depth(),preview:editor.timeline.isPreviewActive()});
	const colors=()=>read().map(el=>String(el.params.color).toLowerCase());

	function control(where:"inline"|"popover"){
		let props!:ComponentProps<typeof Input>;
		let mixed=false;
		let chooseWhite: (()=>void)|undefined;
		let dismissPopover: ((event:unknown)=>void)|undefined;
		function Harness(){
			const items=editor.timeline.getElementsWithTracks({elements:refs}).map(({track,element})=>({trackId:track.id,element}));
			const row=find(MultiParamsTab({items}),n=>n.type===PropertyParamField&&(n.props as ComponentProps<typeof PropertyParamField>).param.key==="color")!;
			mixed=!!(row.props as ComponentProps<typeof PropertyParamField>).mixed;
			const property=PropertyParamField(row.props as ComponentProps<typeof PropertyParamField>);
			const paramInput=(property.props as {children:ReactElement}).children;
			const picker=find((paramInput.type as (props:unknown)=>ReactNode)(paramInput.props),n=>n.type===ColorPicker)!;
			const rendered=(ColorPicker as unknown as {render:(props:unknown,ref:null)=>ReactNode}).render(picker.props,null);
			const container=where==="inline"?rendered:ColorPickerContent(find(rendered,n=>n.type===ColorPickerContent)!.props as ComponentProps<typeof ColorPickerContent>);
			const input=find(container,n=>n.type===Input);
			if(!input)throw Error("Actual color input missing");
			props=input.props as ComponentProps<typeof Input>;
			if(where==="popover"){
				if(!isValidElement(container))throw Error("Actual popover content missing");
				dismissPopover=(container.props as {onEscapeKeyDown?:(event:unknown)=>void}).onEscapeKeyDown;
				const square=find(container,n=>n.type==="button"&&typeof (n.props as {onMouseDown?:unknown}).onMouseDown==="function")!;
				const squareProps=square.props as {ref:{current:unknown};onMouseDown:(event:unknown)=>void};
				squareProps.ref.current={getBoundingClientRect:()=>({left:0,top:0,width:100,height:100})};
				chooseWhite=()=>squareProps.onMouseDown({clientX:0,clientY:0,preventDefault(){}});
			}
			return null;
		}
		renderToString(createElement(Harness));
		const escape=()=>{
			let blurred=false;
			props.onKeyDown?.({key:"Escape",preventDefault(){},stopPropagation(){},currentTarget:{blur(){blurred=true;props.onBlur?.({} as never);}}} as never);
			return blurred;
		};
		return {escape,dismissPopover:()=>dismissPopover?.({key:"Escape"}),mixed,paste:(value:string)=>props.onPaste?.({clipboardData:{getData:()=>value},preventDefault(){}} as never),type:(value:string)=>props.onChange?.({target:{value}} as never),blur:()=>props.onBlur?.({} as never),chooseWhite};
	}
	const previewColors=()=>{const t=editor.timeline.getPreviewTracks()??editor.scenes.getActiveScene().tracks;return refs.map(ref=>[t.main,...t.overlay].find(tr=>tr.id===ref.trackId)?.elements.find(el=>el.id===ref.elementId)?.params.color).map(color=>String(color).toLowerCase());};
	return {editor,state,colors,control,previewColors};
}

for(const where of ["inline","popover"] as const){
	test(`pasting first clip's color into genuinely Mixed ${where} picker applies it to both clips once`,async ()=>{
		const f=await fixture("#ff0000");
		try{
			const before=f.state(),picker=f.control(where);
			expect(picker.mixed).toBe(true);
			picker.paste("#ffffff");
			expect(f.colors()).toEqual(["#ffffff","#ffffff"]);
			expect(f.state().depth).toBe(before.depth+1);
			f.editor.command.undo();
			expect(f.state()).toEqual(before);
		}finally{f.editor.save.stop();}
	});
	test(`equal selected colors do not create history on identical ${where} paste; a different color still commits once`,async ()=>{
		const f=await fixture("#ffffff");
		try{
			const before=f.state(),picker=f.control(where);
			expect(picker.mixed).toBe(false);
			picker.paste("#ffffff");
			expect(f.state()).toEqual(before);
			picker.paste("#00ff00");
			expect(f.colors()).toEqual(["#00ff00","#00ff00"]);
			expect(f.state().depth).toBe(before.depth+1);
			f.editor.command.undo();
			expect(f.state()).toEqual(before);
		}finally{f.editor.save.stop();}
	});
	test(`typing away then back to the first color in Mixed ${where} field explicitly unifies both once`,async ()=>{
		const f=await fixture("#ff0000");
		try{
			const before=f.state(),picker=f.control(where);
			picker.type("000000");picker.type("FFFFFF");picker.blur();
			expect(f.colors()).toEqual(["#ffffff","#ffffff"]);
			expect(f.state().depth).toBe(before.depth+1);
			f.editor.command.undo();expect(f.state()).toEqual(before);
		}finally{f.editor.save.stop();}
	});
	test(`merely leaving an untouched Mixed ${where} input does not unify clips`,async ()=>{
		const f=await fixture("#ff0000");
		try{const before=f.state();f.control(where).blur();expect(f.state()).toEqual(before);}
		finally{f.editor.save.stop();}
	});
}


test("explicitly choosing the first color in the actual Mixed saturation square previews both; equal selection still does nothing",async ()=>{
	for(const other of ["#ff0000","#ffffff"]){
		const f=await fixture(other);
		try{
			const before=f.state();
			f.control("popover").chooseWhite!();
			expect(f.previewColors()).toEqual(["#ffffff","#ffffff"]);
			expect(f.state().preview).toBe(other==="#ff0000");
			expect(f.state().depth).toBe(before.depth);
			f.editor.timeline.discardPreview();expect(f.state()).toEqual(before);
		}finally{f.editor.save.stop();}
	}
});

for(const where of ["inline","popover"] as const){
	test(`explicit fully opaque RGBA pasted into ${where} color overrides old opacity and Undoes exactly`,async ()=>{
		const f=await fixture("#ffffff80","#ffffff80");
		try{
			const before=f.state(),picker=f.control(where);
			for(const [pasted,expected] of [["#112233FF","#112233"],["#1234","#11223344"],["#112233","#11223380"]]){
				picker.paste(pasted);
				const colors=f.colors().map(value=>value.endsWith("ff")&&value.length===9?value.slice(0,-2):value);
				expect(colors).toEqual([expected,expected]);
				expect(f.state().depth).toBe(before.depth+1);
				f.editor.command.undo();expect(f.state()).toEqual(before);
			}
		}finally{f.editor.save.stop();}
	});
}

for(const where of ["inline","popover"] as const){
	test(`Escape cancels a real Mixed ${where} draft; delayed blur cannot commit it`,async ()=>{
		const f=await fixture("#ff0000");
		try{
			const before=f.state(),picker=f.control(where);
			picker.type("000000");picker.type("FFFFFF");
			const blurred=picker.escape();
			picker.blur(); // later focus change cannot save an explicitly cancelled edit
			expect(f.state()).toEqual(before);
			expect(blurred).toBe(true);
			// The next explicit edit really works: cancellation is not sticky.
			const next=f.control(where);
			next.type("000000");next.type("FFFFFF");next.blur();
			expect(f.colors()).toEqual(["#ffffff","#ffffff"]);
			expect(f.state().depth).toBe(before.depth+1);
			f.editor.command.undo();expect(f.state()).toEqual(before);
		}finally{f.editor.save.stop();}
	});
}
test("popover's own Escape dismissal cancels pending color before a close-induced blur",async ()=>{
	const f=await fixture("#ff0000");
	try{
		const before=f.state(),picker=f.control("popover");
		picker.type("000000");picker.type("FFFFFF");
		picker.dismissPopover();picker.blur();
		expect(f.state()).toEqual(before);
	}finally{f.editor.save.stop();}
});

for(const where of ["inline","popover"] as const){
	test(`committed paste after a typed draft is not overwritten by the following ${where} blur`,async ()=>{
		const f=await fixture("#ff0000");
		try{
			const before=f.state(),picker=f.control(where);
			picker.type("000000");picker.paste("#00ff00");picker.blur();
			expect(f.colors()).toEqual(["#00ff00","#00ff00"]);
			expect(f.state().depth).toBe(before.depth+1);
			f.editor.command.undo();expect(f.state()).toEqual(before);
		}finally{f.editor.save.stop();}
	});
}
