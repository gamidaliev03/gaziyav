import { beforeAll, expect, test } from "bun:test";
import { installOpenCutWasm } from "@/commands/__tests__/wasm-setup";
import type { TProject } from "@/project/types";
import type { SceneTracks, TimelineElement } from "@/timeline/types";

let core: typeof import("@/core");
let sceneModule: typeof import("@/timeline/scenes");
let controllerModule: typeof import("../stretch-controller");
beforeAll(async () => {
	await installOpenCutWasm();
	core = await import("@/core");
	sceneModule = await import("@/timeline/scenes");
	controllerModule = await import("../stretch-controller");
});

const S = 120000;
const FPS = { numerator: 25, denominator: 1 };
const clip = (id: string, start: number, duration: number, trimEnd = 0) => ({
	id, type: "video", mediaId: id, name: id, startTime: start, duration,
	trimStart: 0, trimEnd, sourceDuration: duration + trimEnd, params: {},
}) as unknown as Extract<TimelineElement, { type: "video" }>;

function setup(bound: number) {
	core.EditorCore.reset();
	const editor = core.EditorCore.getInstance();
	editor.save.stop();
	const scene = sceneModule.buildDefaultScene({ name: "Stretch near neighbor", isMain: true });
	const selected = { ...clip("a", 0, 4*S, 2*S), isSourceAudioEnabled:false };
	const neighbor = clip("b", bound, 4*S);
	const sound = { ...selected, id:"a-sound", type:"audio", sourceType:"upload", detachedFrom:selected.id };
	const locked = {
		id:"locked-picture", type:"video", locked:true, name:"Locked layer",
		elements:[clip("untouched", 0, 2*S)],
	};
	scene.tracks = {
		main:{...scene.tracks.main, elements:[clip("main-clip",0,15*S)]},
		overlay:[locked,{id:"edit", type:"video", name:"Overlay", elements:[selected,neighbor]}],
		audio:[{id:"sound",name:"Detached sound",type:"audio",elements:[sound]}],
	} as unknown as SceneTracks;
	editor.project.setActiveProject({project:{
		metadata:{id:"stretch-neighbor", name:"Stretch neighbor", createdAt:new Date(0), updatedAt:new Date(0)},
		scenes:[scene], currentSceneId:scene.id, version:1,
		settings:{fps:FPS, canvasSize:{width:720,height:1280}, background:{type:"color",color:"#000000"}},
	} as unknown as TProject});
	editor.scenes.setScenes({scenes:[scene],activeSceneId:scene.id});
	editor.command.isRippleEnabled=false;
	editor.command.linkage={enabled:true,kinds:["audio","overlay"]};
	return {editor,selected,track:scene.tracks.overlay[1]};
}

const timing = (tracks: SceneTracks) =>
	[tracks.main,...tracks.overlay,...tracks.audio].flatMap(track => track.elements.map(element=>({
		track:track.id,id:element.id,start:Number(element.startTime),duration:Number(element.duration),
		trimStart:Number(element.trimStart),trimEnd:Number(element.trimEnd),
		rate:"retime" in element ? element.retime?.rate??1 : 1,
	}))).sort((a,b)=>a.id.localeCompare(b.id));

for (const [label,bound] of [["off-grid boundary from an older project",6.03*S],["on-grid control",6.04*S]] as const) {
	test(`rate stretch next to a ${label}: held preview stays in the same row, respects the neighbor and exact detached sound; one Undo`,()=>{
		const {editor,selected,track}=setup(bound);
		const before=editor.scenes.getActiveScene().tracks;
		const depth=editor.command.depth();
		const oldDocument=globalThis.document;
		const target=Object.assign(new EventTarget(),{documentElement:{setAttribute(){},removeAttribute(){},toggleAttribute(){}}});
		const controller=new controllerModule.RateStretchController({current:{
			editor,getZoomLevel:()=>1,getScrollLeft:()=>0,isSnapping:()=>false,
		}});
		const fire=(type:string,x:number)=>target.dispatchEvent(Object.assign(new Event(type),{clientX:x,clientY:10,buttons:type==="mouseup"?0:1}));
		try {
			(globalThis as unknown as {document:unknown}).document=target;
			expect(controller.start({event:{button:0,clientX:200,stopPropagation(){},preventDefault(){}} as never,element:selected,track,side:"right"})).toBe(true);
			// Drag farther than the gap. The next clip's exact start is the bound, not a rounded-up frame.
			fire("mousemove",350);
			const live=editor.timeline.getPreviewTracks()!;
			expect(editor.scenes.getActiveScene().tracks).toBe(before);
			expect(editor.command.depth()).toBe(depth);
			fire("mouseup",350);
			const committed=editor.scenes.getActiveScene().tracks;
			expect(editor.command.depth()).toBe(depth+1);
			const shape=timing(committed);
			const a=shape.find(e=>e.id==="a")!,sound=shape.find(e=>e.id==="a-sound")!;
			expect(a.track).toBe("edit");
			expect(a.duration).toBe(bound);
			expect([sound.start,sound.duration,sound.trimStart,sound.trimEnd,sound.rate]).toEqual([a.start,a.duration,a.trimStart,a.trimEnd,a.rate]);
			expect(committed.overlay.find(t=>t.id==="locked-picture")).toEqual(before.overlay[0]);
			expect(timing(live)).toEqual(shape);
			editor.command.undo();
			expect(editor.scenes.getActiveScene().tracks).toEqual(before);
		} finally {
			controller.destroy();
			if(oldDocument===undefined)delete (globalThis as unknown as {document?:unknown}).document;
			else (globalThis as unknown as {document:unknown}).document=oldDocument;
		}
	});
}

/** Actual editor, real stretch controller, and a stand-in document for its normal DOM input handlers. */
function withStretchInput(snapping: boolean, run: (fixture: {
	fire: (type:string, x:number, extra?:Record<string,unknown>)=>void;
	setScroll: (px:number)=>void; setSnapping: (enabled:boolean)=>void;
	preview: ()=>ReturnType<typeof timing>; guide: ()=>number|null;
	commit: (expected:number)=>void;
})=>void) {
	const { editor, selected, track }=setup(12*S);
	const before=editor.scenes.getActiveScene().tracks, depth=editor.command.depth();
	const oldDocument=globalThis.document;
	const listeners=new Map<string,Set<(event:unknown)=>void>>();
	let scroll=0, snap=snapping, guide:number|null=null;
	const fakeDoc={
		documentElement:{setAttribute(){},removeAttribute(){},toggleAttribute(){}},
		addEventListener(type:string,fn:(event:unknown)=>void){const set=listeners.get(type)??new Set();set.add(fn);listeners.set(type,set);},
		removeEventListener(type:string,fn:(event:unknown)=>void){listeners.get(type)?.delete(fn);},
	};
	const controller=new controllerModule.RateStretchController({current:{
		editor,getZoomLevel:()=>1,getScrollLeft:()=>scroll,isSnapping:()=>snap,onSnapPointChange:(point)=>{guide=point?.time??null;},
	}});
	const fire=(type:string,x:number,extra:Record<string,unknown>={})=>{for(const fn of [...(listeners.get(type)??[])])fn({type,clientX:x,clientY:10,buttons:type==="mouseup"?0:1,...extra});};
	const preview=()=>{
		expect(editor.scenes.getActiveScene().tracks).toBe(before);
		expect(editor.command.depth()).toBe(depth);
		return timing(editor.timeline.getPreviewTracks()??before);
	};
	const commit=(expected:number)=>{
		expect(controller.isActive).toBe(false);
		const committed=editor.scenes.getActiveScene().tracks, shape=timing(committed);
		const a=shape.find(e=>e.id==="a")!,sound=shape.find(e=>e.id==="a-sound")!;
		expect(a.duration).toBe(expected);
		expect([sound.start,sound.duration,sound.trimStart,sound.trimEnd,sound.rate]).toEqual([a.start,a.duration,a.trimStart,a.trimEnd,a.rate]);
		expect(committed.overlay.find(t=>t.id==="locked-picture")).toEqual(before.overlay[0]);
		expect(editor.command.depth()).toBe(depth+1);
		editor.command.undo();expect(editor.scenes.getActiveScene().tracks).toEqual(before);
	};
	try {
		(globalThis as unknown as {document:unknown}).document=fakeDoc;
		editor.playback.seek({time:Math.round(5.2*S) as never});
		expect(controller.start({event:{button:0,clientX:200,stopPropagation(){},preventDefault(){}} as never,element:selected,track,side:"right"})).toBe(true);
		run({fire,setScroll:(px)=>{scroll=px;},setSnapping:(enabled)=>{snap=enabled;},preview,guide:()=>guide,commit});
	}finally{
		controller.destroy();
		if(oldDocument===undefined)delete (globalThis as unknown as {document?:unknown}).document;
		else (globalThis as unknown as {document:unknown}).document=oldDocument;
	}
}

for (const key of ["Shift","Meta"]) {
	test(`rate stretch: ${key} while primary held at a stationary pointer immediately removes/restores snap and commits exact free destination`,()=>{
		withStretchInput(true, ({fire,setSnapping,preview,guide,commit})=>{
			fire("mousemove",256);
			expect(preview().find(e=>e.id==="a")!.duration).toBe(Math.round(5.2*S));expect(guide()).toBe(Math.round(5.2*S));
			setSnapping(false);fire("keydown",256,{key});
			const free=preview();expect(free.find(e=>e.id==="a")!.duration).toBe(Math.round(5.12*S));expect(guide()).toBeNull();
			setSnapping(true);fire("keyup",256,{key});
			expect(preview().find(e=>e.id==="a")!.duration).toBe(Math.round(5.2*S));expect(guide()).toBe(Math.round(5.2*S));
			setSnapping(false);fire("keydown",256,{key});
			expect(preview()).toEqual(free);
			fire("mouseup",256);commit(Math.round(5.12*S));
		});
	});
}

test("rate stretch: a same-x release re-reads the active snap mode even if its modifier key event was lost",()=>{
	withStretchInput(true, ({fire,setSnapping,preview,commit})=>{
		fire("mousemove",256);expect(preview().find(e=>e.id==="a")!.duration).toBe(Math.round(5.2*S));
		setSnapping(false);fire("mouseup",256);commit(Math.round(5.12*S));
	});
});

test("rate stretch: a stationary scroll changes the preview and same-x release, including linked audio",()=>{
	withStretchInput(false, ({fire,setScroll,preview,commit})=>{
		fire("mousemove",250);expect(preview().find(e=>e.id==="a")!.duration).toBe(5*S);
		setScroll(10);fire("scroll",250);
		const p=preview();expect(p.find(e=>e.id==="a")!.duration).toBe(Math.round(5.2*S));expect(p.find(e=>e.id==="a-sound")!.duration).toBe(Math.round(5.2*S));
		fire("mouseup",250);commit(Math.round(5.2*S));
	});
});

test("rate stretch: scrolling timeline under a held edge without mouse movement is not mistaken for click selection",()=>{
	withStretchInput(false, ({fire,setScroll,preview,commit})=>{
		setScroll(25);fire("scroll",200);expect(preview().find(e=>e.id==="a")!.duration).toBe(Math.round(4.52*S));
		fire("mouseup",200);commit(Math.round(4.52*S));
	});
});

test("rate stretch: trusted mouse movement recovering a lost mouseup uses its current coordinates",()=>{
	withStretchInput(false, ({fire,preview,commit})=>{
		fire("mousemove",250);expect(preview().find(e=>e.id==="a")!.duration).toBe(5*S);
		fire("mousemove",275,{buttons:0,isTrusted:true});commit(Math.round(5.52*S));
	});
});
