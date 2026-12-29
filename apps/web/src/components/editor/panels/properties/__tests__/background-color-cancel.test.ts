import { beforeAll, expect, test } from "bun:test";
import { createElement, isValidElement, type ComponentProps, type ReactElement, type ReactNode } from "react";
import { renderToString } from "react-dom/server";
import { installOpenCutWasm } from "@/commands/__tests__/wasm-setup";

beforeAll(async () => installOpenCutWasm());

function find(node: ReactNode, predicate: (node: ReactElement) => boolean): ReactElement | undefined {
	if (Array.isArray(node)) {
		for (const child of node) { const found=find(child,predicate); if(found)return found; }
		return;
	}
	if(!isValidElement(node))return;
	return predicate(node)?node:find((node.props as {children?:ReactNode}).children,predicate);
}
const named=(name:string)=>(node:ReactElement)=>typeof node.type==="function"&&node.type.name===name;
function component(node: ReactElement|undefined): ReactNode {
	if(!node||typeof node.type!=="function")throw Error("Expected actual background component");
	return (node.type as (props:unknown)=>ReactNode)(node.props);
}

type Surface="canvas"|"background"|"project-settings";

async function fixture() {
	const {EditorCore}=await import("@/core");
	const {buildDefaultScene}=await import("@/timeline/scenes");
	const {CanvasSection}=await import("../sections/canvas");
	const {BackgroundContent}=await import("@/components/editor/panels/assets/views/settings/background");
	const {ProjectBackgroundContent}=await import("@/components/editor/panels/assets/views/settings");
	const {ColorPicker,ColorPickerContent}=await import("@/components/ui/color-picker");
	const {Input}=await import("@/components/ui/input");
	EditorCore.reset();const editor=EditorCore.getInstance();editor.save.stop();
	let trackId="";
	function open(id:string,color:string){
		const scene=buildDefaultScene({name:id,isMain:true});
		editor.project.setActiveProject({project:{
			metadata:{id,name:id,createdAt:new Date(0),updatedAt:new Date(0)},
			scenes:[scene],currentSceneId:scene.id,
			settings:{fps:{numerator:30,denominator:1},canvasSize:{width:1920,height:1080},background:{type:"color",color}},version:1,
		} as never});
		editor.scenes.setScenes({scenes:[scene],activeSceneId:scene.id});
		trackId=scene.tracks.main.id;
	}
	open("background-A","#ff0000");
	const read=()=>editor.project.getActive().settings.background;
	const color=()=>{const bg=read();return bg.type==="color"?bg.color.toLowerCase():null;};
	function control(surface:Surface) {
		let press!:()=>void,escape!:()=>void,paste!:(value:string)=>void;
		function Harness(){
			let tree:ReactNode;
			if(surface==="canvas"){
				const rows=component(find(CanvasSection({trackId}),named("CanvasRows")));
				const picker=find(rows,n=>n.type===ColorPicker);
				if(!picker)throw Error("Actual Canvas color picker missing");
				tree=(ColorPicker as unknown as {render:(props:unknown,ref:null)=>ReactNode}).render(picker.props,null);
			}else if(surface==="background"){
				tree=component(find(BackgroundContent(),named("CustomColorPreview")));
			}else tree=ProjectBackgroundContent();
			const picker=find(tree,n=>n.type===ColorPickerContent);
			if(!picker)throw Error("Actual background color popover missing: "+surface);
			const popup=ColorPickerContent(picker.props as ComponentProps<typeof ColorPickerContent>);
			if(!isValidElement(popup))throw Error("Actual popup element missing");
			escape=()=>(popup.props as {onEscapeKeyDown:(event:unknown)=>void}).onEscapeKeyDown({key:"Escape"});
			const hue=find(popup,n=>n.type==="button"&&String((n.props as {style?:{background?:string}}).style?.background).includes("#f00 0%"));
			if(!hue)throw Error("Actual hue bar missing");
			const h=hue.props as {ref:{current:unknown};onMouseDown:(event:unknown)=>void};
			h.ref.current={getBoundingClientRect:()=>({left:0,top:0,width:240,height:16})};
			press=()=>h.onMouseDown({clientX:120,clientY:8,preventDefault(){}});
			const input=find(popup,n=>n.type===Input);
			if(!input)throw Error("Actual color value input missing");
			paste=value=>(input.props as ComponentProps<typeof Input>).onPaste?.({clipboardData:{getData:()=>value},preventDefault(){}} as never);
			return null;
		}
		renderToString(createElement(Harness));
		return {press,escape,paste};
	}
	return {editor,read,color,open,control};
}

for(const surface of ["canvas","background","project-settings"] as const) {
	test(`actual ${surface} hue Escape restores original project background without hidden history, next edit uses one Undo`,async()=>{
		const f=await fixture();
		try {
			const depth=f.editor.command.depth(),picker=f.control(surface);
			picker.press();
			expect(f.color()).toBe("#00ffff");
			expect(f.editor.command.depth()).toBe(depth);
			picker.escape();
			expect(f.color()).toBe("#ff0000");
			expect(f.editor.command.depth()).toBe(depth);
			f.control(surface).paste("#00ff00");
			expect(f.color()).toBe("#00ff00");
			expect(f.editor.command.depth()).toBe(depth+1);
			f.editor.command.undo();
			expect(f.color()).toBe("#ff0000");
			expect(f.editor.command.depth()).toBe(depth);
		}finally{f.editor.save.stop();}
	});
}

test("old actual Canvas gesture cannot restore or save anything into a newly opened project",async()=>{
	const f=await fixture();
	try{
		const picker=f.control("canvas");
		picker.press();expect(f.color()).toBe("#00ffff");
		f.open("background-B","#0000ff");
		const depth=f.editor.command.depth();
		picker.escape();
		expect(f.color()).toBe("#0000ff");
		// Even a retained old event must not mutate the new project.
		picker.paste("#ffff00");
		expect(f.color()).toBe("#0000ff");
		expect(f.editor.command.depth()).toBe(depth);
		f.control("canvas").paste("#00ff00");
		expect(f.color()).toBe("#00ff00");
		f.editor.command.undo();expect(f.color()).toBe("#0000ff");
	}finally{f.editor.save.stop();}
});

test("Escape on an old Canvas preview does not replace a newer background choice from another settings surface",async()=>{
	const f=await fixture();
	try{
		const picker=f.control("canvas");picker.press();
		expect(f.color()).toBe("#00ffff");
		f.control("project-settings").paste("#ffff00");
		expect(f.color()).toBe("#ffff00");
		const depth=f.editor.command.depth();
		picker.escape();
		expect(f.color()).toBe("#ffff00");
		expect(f.editor.command.depth()).toBe(depth);
	}finally{f.editor.save.stop();}
});
