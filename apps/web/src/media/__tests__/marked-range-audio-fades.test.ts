import { expect, test } from "bun:test";
import { installOpenCutWasm } from "@/commands/__tests__/wasm-setup";
import { clip, fakeContext, sound, timeline, audioTrack, TICKS } from "./console-fixture";
import { setSoloScope } from "@/sound/solo";
import { OUTER_MIX, readOuterMix } from "@/montage/compound-sound";

await installOpenCutWasm();
const {createTimelineAudioBuffer}=await import("@/media/audio");
const {planSliceTracksToRange,planSplitTracksAt}=await import("@/in-out/slice");
const {mediaTime}=await import("@/wasm");
const SR=48000;
const sec=(s:number)=>mediaTime({ticks:Math.round(s*TICKS)});
const rms=(a:Float32Array,start:number,end:number)=>Math.sqrt(a.subarray(start,end).reduce((s,v)=>s+v*v,0)/(end-start));

test.each([
 {label:"head fade",fadeIn:2,fadeOut:0,in:.5,out:1.5},
 {label:"tail fade",fadeIn:0,fadeOut:2,in:2.5,out:3.5},
 {label:"overlapping authored fades",fadeIn:3,fadeOut:3,in:1.25,out:3.25},
 {label:"both boundaries inside the clip",fadeIn:2,fadeOut:2,in:.5,out:3.5},
])("marked $label uses authored gain at the original times",async c=>{
 setSoloScope(null);
 const source=timeline([audioTrack("synthetic",[clip(sound(4,7,{freq:197,amp:.2}),0,4,{volume:0,fadeIn:c.fadeIn,fadeOut:c.fadeOut})])]);
 const saved=JSON.stringify(source.audio[0].elements[0].params);
 const full=await createTimelineAudioBuffer({tracks:source,mediaAssets:[],duration:sec(4),audioContext:fakeContext(),stage:"mix"});
 const sliced=planSliceTracksToRange({tracks:source,range:{start:sec(c.in),end:sec(c.out)}});
 const marked=await createTimelineAudioBuffer({tracks:sliced,mediaAssets:[],duration:sec(c.out-c.in),audioContext:fakeContext(),stage:"mix"});
 const length=Math.round((c.out-c.in)*SR),origin=Math.round(c.in*SR);
 expect(marked?.length).toBe(length);
 let max=0;for(let ch=0;ch<2;ch++) for(let i=0;i<length;i++)max=Math.max(max,Math.abs(marked!.getChannelData(ch)[i]-full!.getChannelData(ch)[origin+i]));
 const ref=rms(full!.getChannelData(0),origin,origin+Math.round(.1*SR)),actual=rms(marked!.getChannelData(0),0,Math.round(.1*SR));
 console.log(JSON.stringify({case:c.label,max,ref,actual,param:sliced.audio[0].elements[0].params}));
 expect(max).toBeLessThan(0.00001);
 expect(JSON.stringify(source.audio[0].elements[0].params)).toBe(saved);
});

test("normal split keeps its existing edge-fade behavior, no export envelope leaked",()=>{
 const source=timeline([audioTrack("synthetic",[clip(sound(4,7),0,4,{volume:0,fadeIn:2,fadeOut:2})])]);
 const sliced=planSplitTracksAt({tracks:source,times:[sec(1)]});
 const [left,right]=sliced.audio[0].elements;
 expect(left.params.fadeOut).toBe(0);expect(right.params.fadeIn).toBe(0);
 expect(left.params.fadeIn).toBe(2);expect(right.params.fadeOut).toBe(2);
 expect(readOuterMix(left.params)).toEqual([]);expect(readOuterMix(right.params)).toEqual([]);
 expect(OUTER_MIX in source.audio[0].elements[0].params).toBe(false);
});


test("a delayed clip and partial fade keep silence before the clip and do not double-apply gain",async()=>{
 setSoloScope(null);
 const source=timeline([audioTrack("synthetic",[clip(sound(4,7),.75,4,{volume:0,fadeIn:2,fadeOut:2})])]);
 const full=await createTimelineAudioBuffer({tracks:source,mediaAssets:[],duration:sec(5),audioContext:fakeContext(),stage:"mix"});
 const sliced=planSliceTracksToRange({tracks:source,range:{start:sec(.5),end:sec(4)}});
 const marked=await createTimelineAudioBuffer({tracks:sliced,mediaAssets:[],duration:sec(3.5),audioContext:fakeContext(),stage:"mix"});
 expect(marked?.length).toBe(3.5*SR);
 let max=0;for(let ch=0;ch<2;ch++)for(let i=0;i<3.5*SR;i++)max=Math.max(max,Math.abs(marked!.getChannelData(ch)[i]-full!.getChannelData(ch)[.5*SR+i]));
 expect(max).toBeLessThan(.00001);
 expect(sliced.audio[0].elements[0].params.fadeIn).toBe(0);
 expect(readOuterMix(sliced.audio[0].elements[0].params)).toHaveLength(1);
 expect(OUTER_MIX in source.audio[0].elements[0].params).toBe(false);
});

test("embedded video audio uses the same effective fade window as detached sound",async()=>{
 setSoloScope(null);
 const buffer=sound(4,11);
 const {buildDefaultScene}=await import("@/timeline/scenes");
 const {buildElementFromMedia}=await import("@/timeline/element-utils");
 const scene=buildDefaultScene({name:"Synthetic video",isMain:true});
 const element={...buildElementFromMedia({mediaId:"sfx-video",mediaType:"video",name:"Synthetic",duration:sec(4),startTime:sec(0)}),id:"video",sourceDuration:sec(4),isSourceAudioEnabled:true,params:{volume:0,fadeIn:2,fadeOut:2,voiceRole:"no"}} as import("@/timeline/types").VideoElement;
 scene.tracks.main.elements=[element];
 const assets=[{id:"sfx-video",type:"video",name:"Synthetic",file:new File(["synthetic"],"synthetic.mp4",{type:"video/mp4"}),hasAudio:true,duration:4}] as import("@/media/types").MediaAsset[];
 const clipReader=()=>({read:async()=>({buffer:buffer as unknown as AudioBuffer,from:0}),dispose:()=>{}});
 const full=await createTimelineAudioBuffer({tracks:scene.tracks,mediaAssets:assets,duration:sec(4),audioContext:fakeContext(),clipReader,stage:"mix"});
 const sliced=planSliceTracksToRange({tracks:scene.tracks,range:{start:sec(.75),end:sec(3.25)}});
 const marked=await createTimelineAudioBuffer({tracks:sliced,mediaAssets:assets,duration:sec(2.5),audioContext:fakeContext(),clipReader,stage:"mix"});
 expect(marked?.length).toBe(2.5*SR);
 let max=0;for(let ch=0;ch<2;ch++)for(let i=0;i<2.5*SR;i++)max=Math.max(max,Math.abs(marked!.getChannelData(ch)[i]-full!.getChannelData(ch)[.75*SR+i]));
 expect(max).toBeLessThan(.00001);
 expect(OUTER_MIX in element.params).toBe(false);
});

test("existing audio cache identity distinguishes an authored range fade from the old silently flattened fade",async()=>{
 const {audioKey}=await import("@/export/build/key");
 const source=timeline([audioTrack("synthetic",[clip(sound(4,7),0,4,{volume:0,fadeIn:2,fadeOut:0})])]);
 const sliced=planSliceTracksToRange({tracks:source,range:{start:sec(.5),end:sec(1.5)},newId:()=>"test-range-id"});
 const element=sliced.audio[0].elements[0];
 const { [OUTER_MIX]:_old, ...params }=element.params as Record<string,unknown>;
 const oldElement={...element,params};
 const oldTracks={...sliced,audio:[{...sliced.audio[0],elements:[oldElement]}]};
 type Input=Parameters<typeof audioKey>[0];
 const key=await audioKey({elements:[element] as unknown as Input["elements"],tracks:sliced as unknown as Input["tracks"],assets:[],global:{duration:TICKS}});
 const old=await audioKey({elements:[oldElement] as unknown as Input["elements"],tracks:oldTracks as unknown as Input["tracks"],assets:[],global:{duration:TICKS}});
 expect(key).not.toBe(old);
});
