import { beforeAll, expect, test } from "bun:test";
import { installOpenCutWasm } from "@/commands/__tests__/wasm-setup";
import type { TProject } from "@/project/types";
import type { ElementRef, TimelineElement } from "@/timeline/types";
import type { PlannedElementMove } from "@/timeline/group-move/types";

let core:typeof import("@/core"), utils:typeof import("@/timeline/element-utils"), scenes:typeof import("@/timeline/scenes"), wasm:typeof import("@/wasm"), alt:typeof import("@/actions/alt-drag-duplicate"), groups:typeof import("@/timeline/groups"), locks:typeof import("@/timeline/track-lock");
beforeAll(async()=>{await installOpenCutWasm();core=await import("@/core");utils=await import("@/timeline/element-utils");scenes=await import("@/timeline/scenes");wasm=await import("@/wasm");alt=await import("@/actions/alt-drag-duplicate");groups=await import("@/timeline/groups");locks=await import("@/timeline/track-lock");});
const seconds=(seconds:number)=>wasm.mediaTimeFromSeconds({seconds});
function fixture(detached=false,captionOfSound=false) {
	core.EditorCore.reset();const editor=core.EditorCore.getInstance();editor.save.stop();
	const scene=scenes.buildDefaultScene({name:"Synthetic",isMain:true});
	editor.project.setActiveProject({project:{metadata:{id:"alt-drag-owner",name:"Fixture",createdAt:new Date(0),updatedAt:new Date(0)},settings:{fps:{numerator:30,denominator:1},canvasSize:{width:1920,height:1080},background:{type:"color",color:"#000"}},version:31,timelineModel:1,scenes:[scene],currentSceneId:scene.id} as TProject});
	editor.scenes.setScenes({scenes:[scene],activeSceneId:scene.id});editor.command.isRippleEnabled=false;editor.command.linkage={enabled:true,kinds:["text","audio","overlay"]};
	editor.media.setAssets({assets:[{id:"video",name:"Synthetic video",type:"video",duration:4,hasAudio:true,file:new File(["fixture"],"synthetic.mp4",{type:"video/mp4"})}]});
	const tracks=()=>editor.scenes.getActiveScene().tracks;
	const list=()=>{const t=tracks();return [t.main,...t.overlay,...t.audio].flatMap(track=>(track.elements as TimelineElement[]).map(element=>({trackId:track.id,elementId:element.id,element})));};
	const ref=(x:{trackId:string,elementId:string}):ElementRef=>({trackId:x.trackId,elementId:x.elementId});
	editor.timeline.insertElement({element:utils.buildElementFromMedia({mediaId:"video",mediaType:"video",duration:seconds(4),name:"Picture",startTime:seconds(0)}),placement:{mode:"explicit",trackId:tracks().main.id}});
	const picture=list()[0];if(detached)editor.timeline.toggleSourceAudioSeparation(ref(picture));
	const sound=list().find(x=>x.element.type==="audio");
	const captionRef=captionOfSound?sound!:picture;
	const captionElement=utils.buildTextElement({raw:{name:"Caption",duration:seconds(1)},startTime:seconds(1)});
	editor.timeline.insertElement({element:{...captionElement,params:{...captionElement.params,"caption.style":"caption","caption.source":captionRef.elementId}},placement:{mode:"auto",trackType:"text",newTrack:true}});
	const caption=list().find(x=>x.element.name==="Caption")!;
	const drag=(refs:ElementRef[],delta:number,grouped=false,overlapTrack=false)=>{
		editor.selection.setSelectedElements({elements:refs});
		if(grouped)expect(groups.groupSelection(editor)).toBe(true);
		const prior=JSON.parse(JSON.stringify(tracks()));const depth=editor.command.depth();
		const originals=new Set(list().map(item=>item.elementId));
		const moves:PlannedElementMove[]=refs.map(r=>({sourceTrackId:r.trackId,targetTrackId:overlapTrack&&r.elementId===picture.elementId?"new-picture-row":r.trackId,elementId:r.elementId,newStartTime:seconds(list().find(item=>item.elementId===r.elementId)!.element.startTime/120000+delta)}));
		alt.moveOrDuplicateOnAltDrag({editor,moves,createTracks:overlapTrack?[{id:"new-picture-row",type:"video",index:0}]:[],duplicate:true});
		expect(editor.command.depth()).toBe(depth+1);
		const copies=list().filter(item=>!originals.has(item.elementId));
		const post=JSON.parse(JSON.stringify(tracks()));
		return {copies,prior,post,depth};
	};
	return {editor,tracks,list,picture,sound,caption,ref,drag,close:()=>core.EditorCore.reset()};
}
test.each([{delta:6,grouped:false},{delta:1,grouped:true}])("Alt-drag picture and explicit caption preserves fresh owner, alignment and one undo across placement (%j)",({delta,grouped})=>{
	const f=fixture();try{
		const result=f.drag([f.ref(f.picture),f.ref(f.caption)],delta,grouped);
		const p=result.copies.find(x=>x.element.type==="video")!,c=result.copies.find(x=>x.element.type==="text")!;
		expect(result.copies).toHaveLength(2);expect(c.element.params["caption.source"]).toBe(p.elementId);
		expect(c.element.startTime-p.element.startTime).toBe(seconds(1));expect(c.element.duration).toBe(seconds(1));
		expect(f.list().find(x=>x.elementId===f.caption.elementId)?.element.params["caption.source"]).toBe(f.picture.elementId);
		if(grouped){expect(c.element.groupId).toBe(p.element.groupId);expect(c.element.groupId).not.toBe(f.list().find(x=>x.elementId===f.picture.elementId)?.element.groupId);}
		f.editor.command.undo();expect(f.tracks()).toEqual(result.prior);f.editor.command.redo();expect(f.tracks()).toEqual(result.post);
	}finally{f.close()}
});
test("Delete original after Alt-drag does not erase copied transcript",()=>{
	const f=fixture();try{
		const result=f.drag([f.ref(f.picture),f.ref(f.caption)],6);
		const p=result.copies.find(x=>x.element.type==="video")!,c=result.copies.find(x=>x.element.type==="text")!;
		f.editor.timeline.deleteElements({elements:[f.ref(f.picture)]});
		expect(f.list().some(x=>x.elementId===p.elementId)).toBe(true);expect(f.list().find(x=>x.elementId===c.elementId)?.element.params["caption.source"]).toBe(p.elementId);
		f.editor.command.undo();expect(f.tracks()).toEqual(result.post);
	}finally{f.close()}
});
test.each([false,true])("Alt-drag selected picture + extracted sound + caption remaps both distinct owners, including caption of the sound (captionOfSound=%s)",captionOfSound=>{
	const f=fixture(true,captionOfSound);try{
		const result=f.drag([f.ref(f.picture),f.ref(f.sound!),f.ref(f.caption)],6);
		const p=result.copies.find(x=>x.element.type==="video")!,a=result.copies.find(x=>x.element.type==="audio")!,c=result.copies.find(x=>x.element.type==="text")!;
		expect(result.copies).toHaveLength(3);
		expect(a.element.type==="audio"&&a.element.sourceType==="upload"&&a.element.detachedFrom).toBe(p.elementId);
		expect(a.element.startTime).toBe(p.element.startTime);expect(c.element.params["caption.source"]).toBe(captionOfSound?a.elementId:p.elementId);
		expect(c.element.startTime-p.element.startTime).toBe(seconds(1));
		expect(f.list().find(x=>x.elementId===f.sound!.elementId)?.element).toEqual(f.sound!.element);
		f.editor.command.undo();expect(f.tracks()).toEqual(result.prior);
		f.editor.command.redo();expect(f.tracks()).toEqual(result.post);
	}finally{f.close()}
});
test("Alt-drag aligned picture/sound pair: Recover copy does not remove original's detached track",()=>{
	const f=fixture(true);try{
		const result=f.drag([f.ref(f.picture),f.ref(f.sound!)],0,false,true);
		const p=result.copies.find(x=>x.element.type==="video")!,a=result.copies.find(x=>x.element.type==="audio")!;
		f.editor.timeline.toggleSourceAudioSeparation(f.ref(p));
		const originalSound=f.list().find(x=>x.elementId===f.sound!.elementId);
		expect(originalSound?.element).toEqual(f.sound!.element);
		expect(f.list().some(x=>x.elementId===a.elementId)).toBe(false);
		f.editor.command.undo();expect(f.tracks()).toEqual(result.post);
		expect(a.element.type==="audio"&&a.element.sourceType==="upload"&&a.element.detachedFrom).toBe(p.elementId);
	}finally{f.close()}
});
test("Alt-drag standalone caption preserves original source when counterpart is not copied",()=>{
	const f=fixture();try{
		const result=f.drag([f.ref(f.caption)],6);expect(result.copies).toHaveLength(1);expect(result.copies[0].element.params["caption.source"]).toBe(f.picture.elementId);
	}finally{f.close()}
});

test("Alt-drag standalone extracted sound does not retag its noncopied picture",()=>{
	const f=fixture(true);try{
		const result=f.drag([f.ref(f.sound!)],6);expect(result.copies).toHaveLength(1);
		const sound=result.copies[0].element;
		expect(sound.type==="audio"&&sound.sourceType==="upload"&&sound.detachedFrom).toBe(f.picture.elementId);
		expect(f.list().find(x=>x.elementId===f.sound!.elementId)?.element).toEqual(f.sound!.element);
	}finally{f.close()}
});

test.each([{delta:6,layer:false,linked:true},{delta:6,layer:false,linked:false},{delta:0,layer:true,linked:true},{delta:1,layer:false,linked:true}])(
	"ordinary Alt-copy of only detached picture carries matching audio across lane placement (%j)",
	({delta,layer,linked})=>{
	const f=fixture(true);try{
		f.editor.command.linkage={enabled:linked,kinds:linked?["audio","text","overlay"]:[]};
		const result=f.drag([f.ref(f.picture)],delta,false,layer);
		const p=result.copies.find(x=>x.element.type==="video")!,a=result.copies.find(x=>x.element.type==="audio")!;
		expect(result.copies).toHaveLength(2);
		expect(a.element.type==="audio"&&a.element.sourceType==="upload"&&a.element.detachedFrom).toBe(p.elementId);
		expect(a.element.startTime).toBe(p.element.startTime);expect(a.element.duration).toBe(p.element.duration);
		expect(f.list().find(x=>x.elementId===f.sound!.elementId)?.element).toEqual(f.sound!.element);
		expect(f.list().find(x=>x.elementId===f.caption.elementId)?.element).toEqual(f.caption.element);
		f.editor.command.undo();expect(f.tracks()).toEqual(result.prior);f.editor.command.redo();expect(f.tracks()).toEqual(result.post);
	}finally{f.close()}
});
test("ordinary Alt-copy picture and transcript of implicit attached sound remaps speech to fresh audio without auto-copying any other caption",()=>{
	const f=fixture(true,true);try{
		const result=f.drag([f.ref(f.picture),f.ref(f.caption)],6);
		const p=result.copies.find(x=>x.element.type==="video")!,a=result.copies.find(x=>x.element.type==="audio")!,c=result.copies.find(x=>x.element.type==="text")!;
		expect(result.copies).toHaveLength(3);
		expect(a.element.type==="audio"&&a.element.sourceType==="upload"&&a.element.detachedFrom).toBe(p.elementId);
		expect(c.element.params["caption.source"]).toBe(a.elementId);expect(c.element.startTime-a.element.startTime).toBe(seconds(1));
		f.editor.timeline.deleteElements({elements:[f.ref(f.picture)]});
		expect(f.list().find(x=>x.elementId===c.elementId)?.element.params["caption.source"]).toBe(a.elementId);
	}finally{f.close()}
});
test("ordinary Alt-copy with locked detached row creates a new row and keeps original locked sound untouched",()=>{
	const f=fixture(true);try{
		locks.toggleTrackLock(f.editor,f.sound!.trackId);
		const originalRow=f.tracks().audio.find(t=>t.id===f.sound!.trackId)!;
		const result=f.drag([f.ref(f.picture)],6);
		const copied=result.copies.find(x=>x.element.type==="audio")!;
		expect(copied).toBeDefined();expect(copied.trackId).not.toBe(originalRow.id);
		expect(f.tracks().audio.find(t=>t.id===originalRow.id)).toEqual(originalRow);
		f.editor.command.undo();expect(f.tracks()).toEqual(result.prior);
	}finally{f.close()}
});
test("ordinary Alt-copy of a picture with normal built-in sound does not invent detached sound",()=>{
	const f=fixture();try{
		const result=f.drag([f.ref(f.picture)],6);
		expect(result.copies).toHaveLength(1);
		expect(result.copies[0].element.type==="video"&&result.copies[0].element.isSourceAudioEnabled).toBe(true);
	}finally{f.close()}
});
