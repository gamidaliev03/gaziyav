import { expect,test } from "bun:test";
import { installOpenCutWasm } from "@/commands/__tests__/wasm-setup";
import type { SceneTracks,TScene,TimelineElement,GraphicElement } from "@/timeline/types";
import { audioTrack,clip,fakeContext,sound,timeline,TICKS } from "./console-fixture";
import { setSoloScope } from "@/sound/solo";
await installOpenCutWasm();
const {flattenCompositions,COMPOSITION_DEF}=await import("@/montage/flatten");
const {OUTER_MIX,readOuterMix}=await import("@/montage/compound-sound");
const {planSliceTracksToRange,planSplitTracksAt}=await import("@/in-out/slice");
const {createTimelineAudioBuffer}=await import("@/media/audio");
const {mediaTime}=await import("@/wasm");
const sec=(s:number)=>mediaTime({ticks:Math.round(s*TICKS)}), SR=48000;
const holder=(id:string,sceneId:string,start:number,duration:number,params:Record<string,unknown>={})=>({
 id,type:"graphic",definitionId:COMPOSITION_DEF,name:id,startTime:sec(start),duration:sec(duration),trimStart:sec(0),trimEnd:sec(0),params:{sceneId,compound:true,alpha:true,...params}
}) as GraphicElement;
function fixture({speed=1,nested=false,volume=0}:{speed?:number;nested?:boolean;volume?:number}={}){
 const innerLength=4*speed;
 const inner={id:"inner-audio",name:"Synthetic audio",isMain:false,nested:true,tracks:timeline([audioTrack("audio",[clip(sound(innerLength,7,{freq:197,amp:.2}),0,innerLength,{volume:-2,voiceRole:"no"})])])} as TScene;
 const scenes=[inner];
 let target=inner.id;
 if(nested){
  // A real nested compound without its own fade, not an extra flattened fake track.
  const child={id:"inner-wrapper",name:"Nested compound",isMain:false,nested:true,tracks:timeline([], {elements:[holder("child",inner.id,0,innerLength)] as unknown as import("@/timeline/types").VideoTrack["elements"]})} as TScene;
  scenes.push(child);target=child.id;
 }
 const root=timeline([], {elements:[holder("outer",target,1,4,{volume,fadeIn:2,fadeOut:2,"compound.rate":speed})] as unknown as import("@/timeline/types").VideoTrack["elements"]});
 return {root,scenes};
}
const mix=(tracks:SceneTracks,duration:number)=>createTimelineAudioBuffer({tracks,mediaAssets:[],duration:sec(duration),audioContext:fakeContext(),stage:"mix"});
const rms=(a:Float32Array,start:number,end:number)=>Math.sqrt(a.subarray(start,end).reduce((s,v)=>s+v*v,0)/(end-start));
test.each([
 {case:"head of direct compound at 1s",in:1.5,out:2.5,speed:1,nested:false,volume:0},
 {case:"tail of direct compound, volume also set",in:3.5,out:4.5,speed:1,nested:false,volume:-3},
 {case:"outer fade over nested compound",in:1.5,out:2.5,speed:1,nested:true,volume:0},
 {case:"compound's own fade remains parent-time when speed2",in:1.5,out:2.5,speed:2,nested:false,volume:0},
])("marked $case matches the actual full flattened mix",async c=>{
 setSoloScope(null);
 const {root,scenes}=fixture(c);
 const original=JSON.stringify(root);
 const fullTracks=flattenCompositions({tracks:root,scenes}).tracks;
 const sliced=planSliceTracksToRange({tracks:root,range:{start:sec(c.in),end:sec(c.out)}});
 const markedTracks=flattenCompositions({tracks:sliced,scenes}).tracks;
 const full=await mix(fullTracks,5), marked=await mix(markedTracks,c.out-c.in);
 expect(full).not.toBeNull();expect(marked?.length).toBe(SR);
 const start=Math.round(c.in*SR);
 let max=0;for(let ch=0;ch<2;ch++)for(let i=0;i<SR;i++)max=Math.max(max,Math.abs(marked!.getChannelData(ch)[i]-full!.getChannelData(ch)[start+i]));
 const sample=[rms(full!.getChannelData(0),start,start+4800),rms(marked!.getChannelData(0),0,4800)];
 const source=markedTracks.audio[0].elements[0];
 console.log(JSON.stringify({case:c.case,max,sample,outer:readOuterMix(source.params),markedParent:sliced.main.elements[0].params}));
 expect(max).toBeLessThan(1e-5);
 expect(readOuterMix(source.params)).toHaveLength(1);
 expect(JSON.stringify(root)).toBe(original);
 expect(OUTER_MIX in root.main.elements[0].params).toBe(false);
});
test("ordinary compound split does not invent transient range envelope",()=>{
 const {root}=fixture();
 const split=planSplitTracksAt({tracks:root,times:[sec(2)]});
 expect(split.main.elements).toHaveLength(2);
 expect(split.main.elements[0].params.fadeOut).toBe(0);
 expect(split.main.elements[1].params.fadeIn).toBe(0);
 expect(split.main.elements.every(e=>!(OUTER_MIX in e.params))).toBe(true);
});


test("outer gain and local child fade multiply exactly once when the child lies fully inside marks",async()=>{
 setSoloScope(null);
 const {root,scenes}=fixture();
 const child=clip(sound(1,19,{freq:271}),1,1,{volume:-2,fadeIn:.3,fadeOut:.4,voiceRole:"no"});
 scenes[0].tracks.audio=[audioTrack("audio",[child])];
 const childParams=JSON.stringify(child.params);
 const full=await mix(flattenCompositions({tracks:root,scenes}).tracks,5);
 const sliced=planSliceTracksToRange({tracks:root,range:{start:sec(1.5),end:sec(3.5)}});
 const flattened=flattenCompositions({tracks:sliced,scenes}).tracks;
 const marked=await mix(flattened,2);
 expect(marked?.length).toBe(2*SR);
 let max=0;for(let ch=0;ch<2;ch++)for(let i=0;i<2*SR;i++)max=Math.max(max,Math.abs(marked!.getChannelData(ch)[i]-full!.getChannelData(ch)[1.5*SR+i]));
 expect(max).toBeLessThan(1e-5);
 expect(flattened.audio[0].elements[0].params.fadeIn).toBe(.3);
 expect(flattened.audio[0].elements[0].params.fadeOut).toBe(.4);
 expect(readOuterMix(flattened.audio[0].elements[0].params)).toHaveLength(1);
 expect(JSON.stringify(child.params)).toBe(childParams);
});

test("the flattened marked compound audio cache key includes its carried outer fade",async()=>{
 const {audioKey}=await import("@/export/build/key");
 const {root,scenes}=fixture();
 const sliced=planSliceTracksToRange({tracks:root,range:{start:sec(1.5),end:sec(2.5)},newId:()=>"stable-marked-compound"});
 const tracks=flattenCompositions({tracks:sliced,scenes}).tracks;
 const element=tracks.audio[0].elements[0];
 const {[OUTER_MIX]:_old,...params}=element.params as Record<string,unknown>;
 const oldElement={...element,params};
 const oldTracks={...tracks,audio:[{...tracks.audio[0],elements:[oldElement]}]};
 type Input=Parameters<typeof audioKey>[0];
 const global={duration:TICKS};
 const key=await audioKey({elements:[element] as unknown as Input["elements"],tracks:tracks as unknown as Input["tracks"],assets:[],global});
 const old=await audioKey({elements:[oldElement] as unknown as Input["elements"],tracks:oldTracks as unknown as Input["tracks"],assets:[],global});
 expect(key).not.toBe(old);
});
