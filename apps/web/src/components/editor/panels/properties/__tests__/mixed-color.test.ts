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

	function control(where:"inline"|"popover", useLivePreview = false){
		let props!:ComponentProps<typeof Input>;
		let mixed=false;
		let pickerContainerType: ReactElement["type"] | undefined;
		let chooseWhite: (()=>void)|undefined;
		let dismissPopover: ((event:unknown)=>void)|undefined;
		const bars:Partial<Record<"hue"|"alpha",{press:(x:number)=>void;knob:string}>>={};
		function Harness(){
			const preview = useLivePreview ? editor.timeline.getPreviewTracks() : null;
			// The actual PropertiesPanel.livePairs exposes tentative clip params to the controls.
			const items=editor.timeline.getElementsWithTracks({elements:refs}).map(({track,element})=>({
				trackId:track.id,
				element: [preview?.main, ...(preview?.overlay ?? [])].find(tr=>tr?.id===track.id)?.elements.find(el=>el.id===element.id) ?? element,
			}));
			const row=find(MultiParamsTab({items}),n=>n.type===PropertyParamField&&(n.props as ComponentProps<typeof PropertyParamField>).param.key==="color")!;
			mixed=!!(row.props as ComponentProps<typeof PropertyParamField>).mixed;
			const property=PropertyParamField(row.props as ComponentProps<typeof PropertyParamField>);
			const paramInput=(property.props as {children:ReactElement}).children;
			const containerTree=(paramInput.type as (props:unknown)=>ReactNode)(paramInput.props);
			if(!isValidElement(containerTree))throw Error("Actual picker container missing");
			pickerContainerType=containerTree.type;
			const picker=find(containerTree,n=>n.type===ColorPicker)!;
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
				for(const which of ["hue","alpha"] as const){
					const bar=find(container,n=>n.type==="button"&&typeof (n.props as {onMouseDown?:unknown}).onMouseDown==="function"&&(
						which==="hue"?String((n.props as {style?:{background?:string}}).style?.background).includes("#f00 0%"):String((n.props as {className?:string}).className).includes("overflow-hidden")
					));
					if(!bar)throw Error("Actual "+which+" bar missing");
					const props=bar.props as {ref:{current:unknown};onMouseDown:(event:unknown)=>void;children?:ReactNode};
					const knob=find(props.children,n=>!!(n.props as {position?:{left?:string}}).position?.left);
					if(!knob)throw Error("Actual "+which+" knob missing");
					props.ref.current={getBoundingClientRect:()=>({left:0,top:0,width:240,height:16})};
					bars[which]={press:(x)=>props.onMouseDown({clientX:x,clientY:8,preventDefault(){}}),knob:(knob.props as {position:{left:string}}).position.left};
				}
			}
			return null;
		}
		renderToString(createElement(Harness));
		const escape=()=>{
			let blurred=false;
			props.onKeyDown?.({key:"Escape",preventDefault(){},stopPropagation(){},currentTarget:{blur(){blurred=true;props.onBlur?.({} as never);}}} as never);
			return blurred;
		};
		return {pickerContainerType,bars,escape,dismissPopover:()=>dismissPopover?.({key:"Escape"}),mixed,paste:(value:string)=>props.onPaste?.({clipboardData:{getData:()=>value},preventDefault(){}} as never),type:(value:string)=>props.onChange?.({target:{value}} as never),blur:()=>props.onBlur?.({} as never),chooseWhite};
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

for(const [which,color,ratio] of [["hue","#ff0000",0],["hue","#00ff00",1/3],["alpha","#ff0000",1],["alpha","#ff000000",0]] as const){
	test(`actual ${which} handle at its current visible ${color} knob is a no-op`,async()=>{
		const f=await fixture(color,color);
		try{
			const before=f.state(),bar=f.control("popover").bars[which]!;
			expect(bar.knob).toBe(`calc(0.5rem + (100% - 1rem) * ${ratio})`);
			bar.press(8+224*ratio);
			expect(f.previewColors()).toEqual([color,color]);
			expect(f.state()).toEqual(before);
		}finally{f.editor.timeline.discardPreview();f.editor.save.stop();}
	});
}

for(const [which,beforeColor,x,expected] of [["hue","#ff0000",120,"#00ffff"],["alpha","#ff0000",8,"#ff000000"],["alpha","#ff000040",232,"#ff0000"],["alpha","#ff0000",0,"#ff000000"],["alpha","#ff000040",240,"#ff0000"]] as const){
	test(`actual ${which} pointer at x=${x} reaches the position represented by the visible track`,async()=>{
		const f=await fixture(beforeColor,beforeColor);
		try{
			const before=f.state();
			f.control("popover").bars[which]!.press(x);
			expect(f.previewColors()).toEqual([expected,expected]);
			expect(f.state().preview).toBe(true);
			expect(f.state().depth).toBe(before.depth);
			f.editor.timeline.discardPreview();
			expect(f.state()).toEqual(before);
		}finally{f.editor.timeline.discardPreview();f.editor.save.stop();}
	});
}

for (const [which, first, second, x, expected] of [
	["hue", "#ff0000", "#00ff00", 120, "#00ffff"],
	["alpha", "#ff0000", "#ff000040", 8, "#ff000000"],
	["hue", "#ff0000", "#ff0000", 120, "#00ffff"],
] as const) {
	test(`Escape discards the actual held ${which} gesture (${first}/${second}) without changing history`, async () => {
		const f = await fixture(second, first);
		try {
			const before = f.state(), picker = f.control("popover");
			picker.bars[which]!.press(x);
			expect(f.previewColors()).toEqual([expected, expected]);
			expect(f.state().preview).toBe(true);
			expect(f.state().depth).toBe(before.depth);
			picker.dismissPopover();
			picker.blur();
			expect(f.state()).toEqual(before);
			expect(f.previewColors()).toEqual([first, second]);
			// A subsequent deliberate action still commits once.
			f.control("popover").paste("#0000ff");
			expect(f.colors()).toEqual(["#0000ff", "#0000ff"]);
			expect(f.state().depth).toBe(before.depth + 1);
			f.editor.command.undo();
			expect(f.state()).toEqual(before);
		} finally { f.editor.timeline.discardPreview(); f.editor.save.stop(); }
	});
}

test("Escape cancels a Mixed saturation square gesture even when choosing the first clip's color", async () => {
	const f = await fixture("#ff0000");
	try {
		const before = f.state(), picker = f.control("popover");
		picker.chooseWhite!();
		expect(f.previewColors()).toEqual(["#ffffff", "#ffffff"]);
		expect(f.state().preview).toBe(true);
		picker.dismissPopover();
		expect(f.state()).toEqual(before);
		expect(f.previewColors()).toEqual(["#ffffff", "#ff0000"]);
	} finally { f.editor.timeline.discardPreview(); f.editor.save.stop(); }
});

test("Mixed color picker keeps its mounted component ancestry when a held preview temporarily makes both values equal", async () => {
	const f = await fixture("#00ff00", "#ff0000");
	try {
		const before = f.state(), initial = f.control("popover", true);
		expect(initial.mixed).toBe(true);
		initial.bars.hue!.press(120);
		expect(f.previewColors()).toEqual(["#00ffff", "#00ffff"]);
		expect(f.state().preview).toBe(true);
		const during = f.control("popover", true);
		expect(during.mixed).toBe(false);
		// React reconciles by type/key/position. A different enclosing
		// component unmounts the active ColorPicker (including its popover and
		// document drag handlers) immediately when the preview unifies values.
		expect(during.pickerContainerType).toBe(initial.pickerContainerType);
		initial.dismissPopover();
		expect(f.state()).toEqual(before);
		const restored = f.control("popover", true);
		expect(restored.mixed).toBe(true);
		expect(restored.pickerContainerType).toBe(initial.pickerContainerType);
	} finally { f.editor.timeline.discardPreview(); f.editor.save.stop(); }
});
