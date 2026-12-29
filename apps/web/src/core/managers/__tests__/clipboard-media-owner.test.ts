import { beforeAll, expect, test } from "bun:test";
import { installOpenCutWasm } from "@/commands/__tests__/wasm-setup";
import type { TProject } from "@/project/types";
import type { MediaAsset } from "@/media/types";
import type { GraphicElement, TimelineElement, TScene } from "@/timeline/types";

let core: typeof import("@/core");
let scenes: typeof import("@/timeline/scenes");
let utils: typeof import("@/timeline/element-utils");
let wasm: typeof import("@/wasm");
let composition: typeof import("@/montage/compositions");
let action: typeof import("@/actions/cut-selection");
beforeAll(async()=>{
	await installOpenCutWasm();
	core=await import("@/core"); scenes=await import("@/timeline/scenes");utils=await import("@/timeline/element-utils");wasm=await import("@/wasm");
	composition=await import("@/montage/compositions");action=await import("@/actions/cut-selection");
});
const sec=(seconds:number)=>wasm.mediaTimeFromSeconds({seconds});
const asset=(id:string):MediaAsset=>({id,name:id+".mp4",type:"video",duration:2,hasAudio:false,file:new File([id],id+".mp4",{type:"video/mp4"})});
function createProject(id:string,main:TScene,others:TScene[]=[]):TProject {
	return {metadata:{id,name:id,createdAt:new Date(0),updatedAt:new Date(0)},settings:{fps:{numerator:30,denominator:1},canvasSize:{width:1920,height:1080},background:{type:"color",color:"#000"}},version:31,timelineModel:1,scenes:[main,...others],currentSceneId:main.id} as TProject;
}
function fixture(nested=false,copyKind:"copy"|"cut"="copy",destinationHasSource=false,copyOffline=false) {
	core.EditorCore.reset();const editor=core.EditorCore.getInstance();editor.save.stop();
	const source=asset("source-a"),destination=asset("destination-b"),unused=asset("unused-c");
	const a=scenes.buildDefaultScene({name:"Source",isMain:true});
	const b=scenes.buildDefaultScene({name:"Destination",isMain:true});
	const leaf=scenes.buildDefaultScene({name:"Leaf",isMain:false});
	const inner=scenes.buildDefaultScene({name:"Inner",isMain:false});
	const clip=(id:string,name:string,at=0)=>({...utils.buildElementFromMedia({mediaId:id,mediaType:"video",name,duration:sec(2),startTime:sec(at)}),id:name}) as typeof a.tracks.main.elements[number];
	const comp=(id:string,sceneId:string):GraphicElement=>({type:"graphic",id,name:id,definitionId:composition.COMPOSITION_DEF,startTime:sec(0),duration:sec(2),trimStart:sec(0),trimEnd:sec(0),params:{sceneId,compound:true,alpha:true}});
	if(nested){
		leaf.nested=true;inner.nested=true;
		leaf.tracks.main.elements=[clip(source.id,"source-clip")];
		inner.tracks.overlay=[{id:"inner-row",name:"Inner",type:"graphic",hidden:false,elements:[comp("inner-comp",leaf.id)]}];
		a.tracks.overlay=[{id:"source-row",name:"Source",type:"graphic",hidden:false,elements:[comp("outer-comp",inner.id)]}];
		b.tracks.overlay=[{id:"destination-row",name:"Destination",type:"graphic",hidden:false,elements:[{...comp("dest-graphic",leaf.id),definitionId:"ai.Text"}]}];
	}else a.tracks.main.elements=[clip(source.id,"source-clip")];
	b.tracks.main.elements=[clip(destination.id,"dest-clip")];
	const ap=createProject("project-a",a,nested?[inner,leaf]:[]),bp=createProject("project-b",b);
	const open=(p:TProject,assets:MediaAsset[])=>{
		editor.project.setActiveProject({project:p});editor.scenes.setScenes({scenes:p.scenes,activeSceneId:p.currentSceneId});
		editor.media.setAssets({assets});editor.selection.clearSelection();editor.command.isRippleEnabled=false;
	};
	open(ap,[...(copyOffline?[]:[source]),unused]);
	editor.selection.setSelectedElements({elements:[nested?{trackId:"source-row",elementId:"outer-comp"}:{trackId:a.tracks.main.id,elementId:"source-clip"}]});
	expect(copyKind==="copy"?editor.clipboard.copy():action.cutSelectedClips(editor)).toBe(true);
	const cb=editor.clipboard.getEntry(),revision=editor.clipboard.getRevision();
	open(bp,[destination,...(destinationHasSource?[source]:[])]);
	const targetTrackId=nested?"destination-row":b.tracks.main.id;
	editor.selection.setSelectedElements({elements:[{trackId:targetTrackId,elementId:nested?"dest-graphic":"dest-clip"}]});
	const snapshot=()=>JSON.stringify(editor.scenes.getScenes().map(({id,tracks,bookmarks})=>({id,tracks,bookmarks})));
	const allElements=()=>editor.scenes.getScenes().flatMap(sc=>[sc.tracks.main,...sc.tracks.overlay,...sc.tracks.audio].flatMap(t=>t.elements as TimelineElement[]));
	return {editor,source,destination,unused,ap,open,targetTrackId,cb,revision,snapshot,allElements,close:()=>core.EditorCore.reset()};
}
test.each([["copy","insert"],["copy","over"],["copy","replace-range"],["cut","over"]] as const)("known source from another project cannot %s/Paste %s over or alongside destination with no media", (kind,mode)=>{
	const f=fixture(false,kind);try{
		const tracks=f.snapshot(),selection=f.editor.selection.getSelectedElements(),depth=f.editor.command.depth(),redo=f.editor.command.canRedo();
		const status=f.editor.clipboard.pasteWithStatus({time:sec(0),mode,targetTrackId:f.targetTrackId});
		if(status!=="rejected") console.info("Paste result:",status,"remaining",f.allElements().map(el=>({name:el.name,mediaId:"mediaId" in el?el.mediaId:null})));
		expect(status).toBe("rejected");
		expect(f.snapshot()).toBe(tracks);expect(f.editor.command.depth()).toBe(depth);expect(f.editor.command.canRedo()).toBe(redo);
		expect(f.editor.selection.getSelectedElements()).toEqual(selection);expect(f.editor.clipboard.getEntry()).toBe(f.cb);expect(f.editor.clipboard.getRevision()).toBe(f.revision);
		expect(f.allElements()).toEqual(expect.arrayContaining([expect.objectContaining({id:"dest-clip",mediaId:f.destination.id})]));
	}finally{f.close()}
});
test("cannot hatch impossible Overwrite or advertise explicit track-gap paste",()=>{
	const f=fixture();try{
		expect(f.editor.clipboard.previewOverwrite({time:sec(0),targetTrackId:f.targetTrackId})).toEqual([]);
		expect(f.editor.clipboard.canPasteIntoTrackGap(f.targetTrackId,sec(4))).toBe(false);
		expect(f.editor.clipboard.commitActiveOverwritePreview()).toBe("unchanged");
	}finally{f.close()}
});
test("nested composition with known unavailable leaf media cannot clone scenes or replace target",()=>{
	const f=fixture(true);try{
		const before=f.snapshot(),depth=f.editor.command.depth();
		expect(f.editor.clipboard.pasteWithStatus({time:sec(0),mode:"over",targetTrackId:f.targetTrackId})).toBe("rejected");
		expect(f.snapshot()).toBe(before);expect(f.editor.command.depth()).toBe(depth);expect(f.editor.clipboard.getEntry()).toBe(f.cb);
	}finally{f.close()}
});
test("destination already owning exact known source media permits cross-project Overwrite, Undo and Redo (unrelated source pool files not required)",()=>{
	const f=fixture(false,"copy",true);try{
		const before=f.snapshot(),depth=f.editor.command.depth();
		expect(f.editor.clipboard.pasteWithStatus({time:sec(0),mode:"over",targetTrackId:f.targetTrackId})).toBe("committed");
		expect(f.allElements()).toEqual(expect.arrayContaining([expect.objectContaining({mediaId:f.source.id})]));
		const after=f.snapshot();expect(f.editor.command.depth()).toBe(depth+1);
		f.editor.command.undo();expect(f.snapshot()).toBe(before);f.editor.command.redo();expect(f.snapshot()).toBe(after);
	}finally{f.close()}
});
test("nested copy is still independent across projects with the matching leaf asset",()=>{
	const f=fixture(true,"copy",true);try{
		expect(f.editor.clipboard.pasteWithStatus({time:sec(0),mode:"over",targetTrackId:f.targetTrackId})).toBe("committed");
		expect(f.editor.scenes.getScenes()).toHaveLength(3);expect(f.allElements()).toEqual(expect.arrayContaining([expect.objectContaining({mediaId:f.source.id})]));
	}finally{f.close()}
});
test("intentionally already-offline source reference keeps legacy paste behavior",()=>{
	const f=fixture(false,"copy",false,true);try{
		expect(f.editor.clipboard.pasteWithStatus({time:sec(3),mode:"insert",targetTrackId:f.targetTrackId})).toBe("committed");
	}finally{f.close()}
});
test("changing the clipboard to source-independent text drops previous source media requirements",()=>{
	const f=fixture();try{
		const ed=f.editor;ed.timeline.insertElement({element:utils.buildTextElement({raw:{name:"Synthetic text",duration:sec(1)},startTime:sec(1)}),placement:{mode:"auto",trackType:"text",newTrack:true}});
		const tr=ed.scenes.getActiveScene().tracks.overlay.find(t=>t.type==="text")!;
		ed.selection.setSelectedElements({elements:[{trackId:tr.id,elementId:tr.elements[0].id}]});
		expect(ed.clipboard.copy()).toBe(true);
		expect(ed.clipboard.paste({time:sec(3),mode:"insert"})).toBe(true);
	}finally{f.close()}
});

test("a preview made while matching media existed is rejected if the asset disappears before confirmation",()=>{
	const f=fixture(false,"copy",true);try{
		const before=f.snapshot(),depth=f.editor.command.depth();
		expect(f.editor.clipboard.previewOverwrite({time:sec(0),targetTrackId:f.targetTrackId})).toHaveLength(1);
		f.editor.media.setAssets({assets:[f.destination]});
		expect(f.editor.clipboard.commitActiveOverwritePreview()).toBe("rejected");
		expect(f.snapshot()).toBe(before);expect(f.editor.command.depth()).toBe(depth);
		expect(f.editor.clipboard.getEntry()).toBe(f.cb);expect(f.editor.clipboard.getRevision()).toBe(f.revision);
	}finally{f.close()}
});
test("returning to the original project after a rejected cross-project paste allows the original clipboard",()=>{
	const f=fixture();try{
		const ed=f.editor;expect(ed.clipboard.pasteWithStatus({time:sec(0),mode:"over",targetTrackId:f.targetTrackId})).toBe("rejected");
		f.open(f.ap,[f.source,f.unused]);const depth=ed.command.depth();
		expect(ed.clipboard.paste({time:sec(3),mode:"insert"})).toBe(true);
		expect(f.allElements().filter(e=>"mediaId" in e&&e.mediaId===f.source.id)).toHaveLength(2);
		expect(ed.command.depth()).toBe(depth+1);expect(ed.clipboard.getEntry()).toBe(f.cb);
	}finally{f.close()}
});
