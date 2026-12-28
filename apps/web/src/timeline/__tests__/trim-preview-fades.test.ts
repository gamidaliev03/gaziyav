import { beforeAll, expect, test } from "bun:test";
import { installOpenCutWasm } from "@/commands/__tests__/wasm-setup";
import type { VideoElement } from "@/timeline/types";

let core: typeof import("@/core");
let preview: typeof import("@/timeline/group-resize/preview");
let wasm: typeof import("@/wasm");
let fades: typeof import("@/sounds/mix/fades");
beforeAll(async () => {
	await installOpenCutWasm();
	core=await import("@/core");
	preview=await import("@/timeline/group-resize/preview");
	wasm=await import("@/wasm");
	fades=await import("@/sounds/mix/fades");
});
const time=(seconds:number)=>wasm.mediaTime({ticks:seconds*wasm.TICKS_PER_SECOND});

function setup() {
	core.EditorCore.reset();
	const editor=core.EditorCore.getInstance();editor.save.stop();
	const scene=(require("@/timeline/scenes") as typeof import("@/timeline/scenes")).buildDefaultScene({name:"trim fade fixture",isMain:true});
	const clip:VideoElement={id:"c",type:"video",mediaId:"fixture",name:"clip",startTime:time(0),duration:time(8),trimStart:time(0),trimEnd:time(0),sourceDuration:time(8),params:{fadeIn:3,fadeOut:4,volume:-3,opacity:.72}};
	const input={...scene,tracks:{...scene.tracks,main:{...scene.tracks.main,elements:[clip]}}};
	editor.project.setActiveProject({project:{metadata:{id:"fade-test",name:"fade-test",createdAt:new Date(0),updatedAt:new Date(0)},scenes:[input],currentSceneId:input.id,settings:{fps:{numerator:25,denominator:1},canvasSize:{width:480,height:270},background:{type:"color",color:"#000000"}},version:1} as unknown as import("@/project/types").TProject});
	editor.scenes.setScenes({scenes:[input],activeSceneId:input.id});
	const update=(seconds:number)=>[{trackId:input.tracks.main.id,elementId:clip.id,patch:{startTime:time(0),duration:time(seconds),trimStart:time(0),trimEnd:time(8-seconds)}}];
	const tracks=()=>editor.scenes.getActiveScene().tracks;
	const live=()=>editor.timeline.getPreviewTracks()?.main.elements[0]??tracks().main.elements[0];
	const drag=(seconds:number)=>editor.timeline.previewElements({updates:preview.buildTrimPreviewUpdates(tracks(),update(seconds))});
	const commit=(seconds:number)=>{editor.timeline.discardPreview();editor.timeline.updateElements({updates:update(seconds)});};
	return {editor,track:tracks,live,drag,commit};
}

test("while shortening a clip, live fades and audio envelope must equal the actual command after release",()=>{
	const {editor,live,drag,commit,track}=setup();
	drag(4);
	const before={duration:live().duration,params:{...live().params},mix:fades.readMixSettings(live())};
	expect(before.duration).toBe(time(4));
	expect(fades.readMixSettings(track().main.elements[0])).toEqual({fadeIn:3,fadeOut:4,duck:false}); // preview has not edited the project
	commit(4);
	const after={duration:live().duration,params:{...live().params},mix:fades.readMixSettings(live())};
	expect(before).toEqual(after);
	for(const at of [.2,1,2.8,3.8]) expect(fades.fadeGainAt(before.mix,at,4)).toBeCloseTo(fades.fadeGainAt(after.mix,at,4),8);
	expect(after.mix).toEqual({fadeIn:3,fadeOut:1,duck:false});
	editor.command.undo();
	expect(live().params.fadeOut).toBe(4);
	expect(live().duration).toBe(time(8));
});
test("move the edge back before releasing: both fades restore in live preview, no unrelated params changed",()=>{
	const {editor,live,drag,track}=setup();
	drag(2);
	expect(fades.readMixSettings(live())).toEqual({fadeIn:2,fadeOut:0,duck:false});
	drag(8);
	expect(fades.readMixSettings(live())).toEqual({fadeIn:3,fadeOut:4,duck:false});
	expect(live().params.opacity).toBe(.72);
	expect(live().params.volume).toBe(-3);
	editor.timeline.discardPreview();
	expect(live()).toBe(track().main.elements[0]);
});

test("a clip with no audio fades does not get a params overlay during trimming",()=>{
	const {editor,track}=setup();
	const clip=track().main.elements[0];
	editor.timeline.updateElements({updates:[{trackId:track().main.id,elementId:clip.id,patch:{params:{fadeIn:0,fadeOut:0}}}]});
	const fields=preview.buildTrimPreviewUpdates(track(),[{trackId:track().main.id,elementId:clip.id,patch:{startTime:time(0),duration:time(5),trimStart:time(0),trimEnd:time(3)}}]);
	expect(fields[0].updates.params).toBeUndefined();
});
