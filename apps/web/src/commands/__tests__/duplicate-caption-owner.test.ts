import { beforeAll, expect, test } from "bun:test";
import { installOpenCutWasm } from "./wasm-setup";
import type { TProject } from "@/project/types";
import type { ElementRef, TimelineElement } from "@/timeline/types";
let core:typeof import("@/core"), utils:typeof import("@/timeline/element-utils"), scenes:typeof import("@/timeline/scenes"), wasm:typeof import("@/wasm"), groups:typeof import("@/timeline/groups"), locks:typeof import("@/timeline/track-lock");
beforeAll(async()=>{await installOpenCutWasm();core=await import("@/core");utils=await import("@/timeline/element-utils");scenes=await import("@/timeline/scenes");wasm=await import("@/wasm");groups=await import("@/timeline/groups");locks=await import("@/timeline/track-lock");});
const sec=(seconds:number)=>wasm.mediaTimeFromSeconds({seconds});
function fixture({magnet=false, sequence=false, obstacle=false, lockedCaption=false, audioOwner=false, detachedOwner=false}: {magnet?:boolean;sequence?:boolean;obstacle?:boolean;lockedCaption?:boolean;audioOwner?:boolean;detachedOwner?:boolean}={}) {
	core.EditorCore.reset();const editor=core.EditorCore.getInstance();editor.save.stop();
	const scene=scenes.buildDefaultScene({name:"Synthetic",isMain:true});
	editor.project.setActiveProject({project:{metadata:{id:"duplicate-caption-owner",name:"Fixture",createdAt:new Date(0),updatedAt:new Date(0)},settings:{fps:{numerator:30,denominator:1},canvasSize:{width:1920,height:1080},background:{type:"color",color:"#000"}},version:31,timelineModel:1,scenes:[scene],currentSceneId:scene.id} as TProject});
	editor.scenes.setScenes({scenes:[scene],activeSceneId:scene.id});editor.command.isRippleEnabled=magnet; editor.command.linkage={enabled:true,kinds:["overlay","text","audio","sticker","effect"]};
	editor.media.setAssets({assets:[{id:"video",name:"Synthetic video",type:"video",duration:4,hasAudio:true,file:new File(["fixture"],"video.mp4",{type:"video/mp4"})},{id:"voice",name:"Synthetic voice",type:"audio",duration:4,file:new File(["fixture"],"voice.wav",{type:"audio/wav"})}]});
	const tracks=()=>editor.scenes.getActiveScene().tracks;
	const list=()=>{const t=tracks();return [t.main,...t.overlay,...t.audio].flatMap(track=>(track.elements as TimelineElement[]).map(element=>({trackId:track.id,elementId:element.id,element})));};
	const byName=(name:string)=>list().find(x=>x.element.name===name)!;
	const ref=(name:string):ElementRef=>{const {trackId,elementId}=byName(name);return {trackId,elementId}};
	const picture=(name:string,at:number)=>editor.timeline.insertElement({element:utils.buildElementFromMedia({mediaId:"video",mediaType:"video",duration:sec(4),name,startTime:sec(at)}),placement:{mode:"explicit",trackId:tracks().main.id}});
	picture("A",0);
	let owner=ref("A"), selectedOwner=owner;
	if(audioOwner){editor.timeline.insertElement({element:utils.buildElementFromMedia({mediaId:"voice",mediaType:"audio",duration:sec(4),name:"Voice A",startTime:sec(0)}),placement:{mode:"auto",trackType:"audio",newTrack:true}});owner=selectedOwner=ref("Voice A");}
	if(detachedOwner){editor.timeline.toggleSourceAudioSeparation(owner);const sound=list().find(x=>x.element.type==="audio"&&x.element.sourceType==="upload"&&x.element.detachedFrom===owner.elementId)!;owner={trackId:sound.trackId,elementId:sound.elementId};}
	const addCaption=(name:string,ownerId:string,at:number)=>{const c=utils.buildTextElement({raw:{name,duration:sec(1)},startTime:sec(at)});editor.timeline.insertElement({element:{...c,params:{...c.params,"caption.style":"caption","caption.source":ownerId}},placement:{mode:"auto",trackType:"text",newTrack:true}});};
	addCaption("Caption A",owner.elementId,1);
	if(sequence){picture("B",4);addCaption("Caption B",ref("B").elementId,5);}
	if(obstacle){editor.timeline.insertElement({element:utils.buildTextElement({raw:{name:"Obstacle",duration:sec(1)},startTime:sec(5)}),placement:{mode:"explicit",trackId:ref("Caption A").trackId}});editor.command.linkage={enabled:false,kinds:[]};}
	if(lockedCaption)locks.toggleTrackLock(editor,ref("Caption A").trackId);
	const snapshot=()=>JSON.parse(JSON.stringify(tracks()));
	return {editor,list,byName,ref,owner,selectedOwner,tracks,snapshot,close:()=>core.EditorCore.reset()};
}

test.each([{magnet:false,grouped:false,sequence:false,obstacle:false},{magnet:true,grouped:true,sequence:true,obstacle:false},{magnet:false,grouped:false,sequence:false,obstacle:true}])("Duplicate an explicitly selected caption and source preserves owner-relative layout and original caption (%j)",({grouped,...options})=>{
	const f=fixture(options);
	try {
		const {editor,selectedOwner}=f; const original=f.byName("Caption A").element;
		editor.selection.setSelectedElements({elements:[selectedOwner,f.ref("Caption A")]});
		if(grouped)expect(groups.groupSelection(editor)).toBe(true);
		const before=f.snapshot(),depth=editor.command.depth();
		const refs=editor.timeline.duplicateElements({elements:editor.selection.getSelectedElements()});
		expect(refs).toHaveLength(2);
		const picture=f.byName("A (copy)").element, caption=f.byName("Caption A (copy)").element;
		expect(caption.params["caption.source"]).toBe(picture.id);
		expect(caption.startTime-picture.startTime).toBe(sec(1));expect(caption.duration).toBe(original.duration);
		expect(f.byName("Caption A").element.params["caption.source"]).toBe(selectedOwner.elementId);
		if (options.obstacle) expect(f.byName("Caption A (copy)").trackId).not.toBe(f.ref("Caption A").trackId);
		if (options.sequence) expect(f.byName("Caption B").element.startTime-f.byName("B").element.startTime).toBe(sec(1));
		if(grouped){expect(caption.groupId).toBe(picture.groupId);expect(caption.groupId).not.toBe(f.byName("A").element.groupId);}
		expect(editor.command.depth()).toBe(depth+1);
		const after=f.snapshot();editor.command.undo();expect(f.snapshot()).toEqual(before);editor.command.redo();expect(f.snapshot()).toEqual(after);
	} finally {f.close()}
});

test("Removing the source after Duplicate must not delete the copied transcript belonging to the fresh picture",()=>{
	const f=fixture();
	try {
		const {editor,selectedOwner}=f;
		editor.timeline.duplicateElements({elements:[selectedOwner,f.ref("Caption A")]});
		const copy=f.byName("A (copy)").element, subtitle=f.byName("Caption A (copy)").element;
		const before=f.snapshot();
		editor.timeline.deleteElements({elements:[selectedOwner]});
		expect(f.list().find(e=>e.elementId===copy.id)).toBeDefined();
		expect(f.list().find(e=>e.elementId===subtitle.id)?.element.params["caption.source"]).toBe(copy.id);
		expect(Number(f.list().find(e=>e.elementId===subtitle.id)?.element.startTime)).toBe(copy.startTime+sec(1));
		editor.command.undo();expect(f.snapshot()).toEqual(before);
	} finally {f.close()}
});

test("Read-only locked caption row stays unchanged while explicit pair duplicate uses a free unlocked row",()=>{
	const f=fixture({lockedCaption:true});
	try {
		const originalRow=f.tracks().overlay.find(t=>t.id===f.ref("Caption A").trackId);
		expect(originalRow?.locked).toBe(true);
		f.editor.timeline.duplicateElements({elements:[f.selectedOwner,f.ref("Caption A")]});
		const caption=f.byName("Caption A (copy)")!,picture=f.byName("A (copy)")!;
		expect(caption).toBeDefined();expect(caption.element.params["caption.source"]).toBe(picture.element.id);
		expect(caption.element.startTime-picture.element.startTime).toBe(sec(1));
		expect(f.tracks().overlay.find(t=>t.id===originalRow?.id)).toEqual(originalRow);
		expect(f.tracks().overlay.find(t=>t.id===caption.trackId)?.locked).not.toBe(true);
	} finally {f.close()}
});

test.each([{audioOwner:true,detachedOwner:false},{audioOwner:false,detachedOwner:true}])("Explicit caption of copied audio follows the copied speech (including auto-carried extracted sound) (%j)",options=>{
	const f=fixture(options);
	try {
		const originalOwner=f.list().find(x=>x.elementId===f.owner.elementId)!.element;
		f.editor.timeline.duplicateElements({elements:[f.selectedOwner,f.ref("Caption A")]});
		const caption=f.byName("Caption A (copy)").element;
		const owner=f.list().find(x=>x.element.type==="audio" && x.element.name===originalOwner.name+" (copy)")!.element;
		expect(caption.params["caption.source"]).toBe(owner.id);expect(caption.startTime-owner.startTime).toBe(sec(1));
	} finally {f.close()}
});

test("Duplicating one standalone tagged caption without selecting its source leaves the source reference alone",()=>{
	const f=fixture();try {f.editor.timeline.duplicateElements({elements:[f.ref("Caption A")]});expect(f.byName("Caption A (copy)").element.params["caption.source"]).toBe(f.owner.elementId);}finally {f.close()}
});


test("Multiple blocked copied captions reuse a single free text row without losing relative timing",()=>{
	const f=fixture({obstacle:true});
	try {
		const capTrack=f.ref("Caption A").trackId;
		const c=utils.buildTextElement({raw:{name:"Caption A2",duration:sec(1)},startTime:sec(2)});
		f.editor.timeline.insertElement({element:{...c,params:{...c.params,"caption.style":"caption","caption.source":f.owner.elementId}},placement:{mode:"explicit",trackId:capTrack}});
		f.editor.timeline.insertElement({element:utils.buildTextElement({raw:{name:"Obstacle 2",duration:sec(1)},startTime:sec(6)}),placement:{mode:"explicit",trackId:capTrack}});
		const before=f.snapshot(),depth=f.editor.command.depth();
		f.editor.timeline.duplicateElements({elements:[f.selectedOwner,f.ref("Caption A"),f.ref("Caption A2")]});
		const owner=f.byName("A (copy)").element, a=f.byName("Caption A (copy)"), b=f.byName("Caption A2 (copy)");
		expect(a.trackId).not.toBe(capTrack);expect(b.trackId).toBe(a.trackId);
		expect(a.element.params["caption.source"]).toBe(owner.id);expect(b.element.params["caption.source"]).toBe(owner.id);
		expect(a.element.startTime-owner.startTime).toBe(sec(1));expect(b.element.startTime-owner.startTime).toBe(sec(2));
		expect(f.editor.command.depth()).toBe(depth+1);f.editor.command.undo();expect(f.snapshot()).toEqual(before);
	} finally {f.close()}
});
