import { expect, test } from "bun:test";
import { installOpenCutWasm } from "@/commands/__tests__/wasm-setup";
import type { ScalarChannel } from "@/animation/types";
import type { AudioElement, GraphicElement, SceneTracks, TScene, VideoTrack } from "@/timeline/types";
import { audioTrack, clip, fakeContext, sound, timeline, TICKS } from "./console-fixture";
import { setSoloScope } from "@/sound/solo";
await installOpenCutWasm();
const { flattenCompositions, COMPOSITION_DEF } = await import("@/montage/flatten");
const { OUTER_MIX } = await import("@/montage/compound-sound");
const { planSliceTracksToRange } = await import("@/in-out/slice");
const { createTimelineAudioBuffer } = await import("@/media/audio");
const { panAt, buildPanAutomation } = await import("@/sounds/mix/pan");
const { mediaTime } = await import("@/wasm");
const { EditorCore } = await import("@/core");
const { dismissCompoundClips } = await import("@/timeline/compound");
const { storageService } = await import("@/services/storage/service");
(storageService as unknown as Record<string, unknown>).saveProject = async () => {};
const sec=(s:number)=>mediaTime({ticks:Math.round(s*TICKS)}), SR=48000;
const keys:ScalarChannel={keys:[
 {id:"parent0",time:sec(0),value:0,segmentToNext:"bezier",tangentMode:"broken",rightHandle:{dt:sec(.6),dv:12}},
 {id:"parent1",time:sec(4),value:60,segmentToNext:"linear",tangentMode:"broken",leftHandle:{dt:sec(-.4),dv:-8}},
]};
const main=(e:GraphicElement)=>timeline([], {elements:[e] as unknown as VideoTrack["elements"]});
const scene=(id:string, tracks:SceneTracks, isMain=false):TScene=>({id,name:id,isMain,nested:!isMain,tracks,bookmarks:[],createdAt:new Date(0),updatedAt:new Date(0)});
const fixture=(rate=1, childStart=0, trim=.0, childPan=0)=>{
 const childLength=4*rate;
 const raw=clip(sound(childLength,86,{freq:211,amp:.12,channels:2}),childStart*rate,childLength,{pan:childPan,voiceRole:"no"}) as unknown as AudioElement;
 const inner=scene("inner",timeline([audioTrack("audio",[raw])]));
 const compound={id:"outer",type:"graphic",definitionId:COMPOSITION_DEF,name:"outer",startTime:sec(1),duration:sec(4),trimStart:sec(trim),trimEnd:sec(0),params:{sceneId:"inner",compound:true,alpha:true,pan:0,"compound.rate":rate},animations:{pan:keys}} as GraphicElement;
 return {raw,inner,compound,tracks:main(compound),scenes:[inner]};
};
const mix=(tracks:SceneTracks,length=5)=>createTimelineAudioBuffer({tracks,mediaAssets:[],duration:sec(length),audioContext:fakeContext(),stage:"mix"});
const rms=(a:Float32Array)=>Math.sqrt(a.reduce((sum,v)=>sum+v*v,0)/a.length);
const maxDiff=(a:AudioBuffer,b:AudioBuffer,offset=0)=>{let max=0;for(let c=0;c<2;c++)for(let i=0;i<b.length;i++)max=Math.max(max,Math.abs(a.getChannelData(c)[i+offset]-b.getChannelData(c)[i]));return max;};
for(const f of [{rate:1,start:0,trim:0,pan:0},{rate:1,start:1,trim:0,pan:12},{rate:2,start:1.5,trim:.5,pan:-10}]) test(`animated parent Balance follows the child's placed clock in actual PCM (${JSON.stringify(f)})`,async()=>{
 setSoloScope(null);const input=fixture(f.rate,f.start,f.trim,f.pan), original=JSON.stringify(input);
 const normal=flattenCompositions({...input,tracks:main({...input.compound,animations:undefined})}).tracks;
 const a=normal.audio[0].elements[0], expectedChannel={...keys,keys:keys.keys.map(k=>({...k,value:k.value+f.pan,time:sec(k.time/TICKS+1-a.startTime/TICKS)}))};
 const ref={...a,params:{...a.params,pan:f.pan},animations:{...a.animations,pan:expectedChannel}};
 const reference={...normal,audio:[{...normal.audio[0],elements:[ref]}]};
 const actual=flattenCompositions(input).tracks,b=actual.audio[0].elements[0];
 const want=await mix(reference),got=await mix(actual);expect(want).not.toBeNull();expect(got).not.toBeNull();
 const max=maxDiff(want!,got!); console.log(`parent pan ${JSON.stringify(f)} actualRMS=${[0,1].map(c=>rms(got!.getChannelData(c)))} expectedRMS=${[0,1].map(c=>rms(want!.getChannelData(c)))} max=${max}`);expect(max).toBeLessThan(2e-6);
 expect(b.animations?.pan).toEqual(expectedChannel);
 expect(OUTER_MIX in b.params).toBe(false);
 for(const t of [0,.25,1,2,2.5])expect(panAt(b,t)).toBeCloseTo(panAt(ref,t),5);
 expect(buildPanAutomation(b,0,2.5)).toEqual(buildPanAutomation(ref,0,2.5));
 const sliced=planSliceTracksToRange({tracks:input.tracks,range:{start:sec(2.5),end:sec(3.5)}});
 const range=await mix(flattenCompositions({tracks:sliced,scenes:input.scenes}).tracks,1);expect(range?.length).toBe(SR);expect(maxDiff(want!,range!,2.5*SR)).toBeLessThan(2e-4);
 expect(JSON.stringify(input)).toBe(original);
});
test("Dismiss materializes parent's animated Balance on static child; Undo preserves source",async()=>{
 setSoloScope(null);const input=fixture(1,0,0,10),root=scene("root",input.tracks,true),original=JSON.stringify(input.raw),parentOriginal=JSON.stringify(input.compound.animations);
 EditorCore.reset();const editor=EditorCore.getInstance();editor.save.stop();
 editor.project.setActiveProject({project:{metadata:{id:"test",name:"test",createdAt:new Date(0),updatedAt:new Date(0)},scenes:[root,...input.scenes],currentSceneId:root.id,settings:{fps:{numerator:30,denominator:1},canvasSize:{width:640,height:360},background:{type:"color",color:"#000000"}},version:1} as unknown as import("@/project/types").TProject});
 editor.scenes.setScenes({scenes:[root,...input.scenes],activeSceneId:root.id});
 const reference=await mix(flattenCompositions(input).tracks);expect(reference).not.toBeNull();
 editor.selection.setSelectedElements({elements:[{trackId:root.tracks.main.id,elementId:input.compound.id}]});expect(dismissCompoundClips(editor)).toBe("done");
 const actual=editor.scenes.getActiveScene().tracks,material=actual.audio[0].elements[0];
 expect((material.animations?.pan as ScalarChannel)?.keys.map(k=>[k.id,k.value])).toEqual([["parent0",10],["parent1",70]]);
 expect(OUTER_MIX in material.params).toBe(false);
 const dismissed=await mix(actual);expect(dismissed).not.toBeNull();expect(maxDiff(reference!,dismissed!)).toBeLessThan(2e-6);
 editor.command.undo();expect(JSON.stringify(editor.scenes.getScenes().find(s=>s.id==="inner")!.tracks.audio[0].elements[0])).toBe(original);expect(JSON.stringify(editor.scenes.getActiveScene().tracks.main.elements[0].animations)).toBe(parentOriginal);
});
