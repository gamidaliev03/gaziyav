import { expect,test } from "bun:test";
import { installOpenCutWasm } from "@/commands/__tests__/wasm-setup";
import type { SceneTracks,TScene,GraphicElement,VideoTrack } from "@/timeline/types";
import { audioTrack,clip,fakeContext,sound,timeline,TICKS } from "./console-fixture";
import {setSoloScope} from "@/sound/solo";
await installOpenCutWasm();
const {flattenCompositions,COMPOSITION_DEF}=await import("@/montage/flatten");
const {OUTER_MIX,readOuterMix}=await import("@/montage/compound-sound");
const {planSliceTracksToRange}=await import("@/in-out/slice");
const {createTimelineAudioBuffer}=await import("@/media/audio");
const {mediaTime}=await import("@/wasm");
const sec=(s:number)=>mediaTime({ticks:Math.round(s*TICKS)}),SR=48000;
const holder=(id:string,sceneId:string,start:number,duration:number,p:Record<string,unknown>={})=>({
 id,type:"graphic",definitionId:COMPOSITION_DEF,name:id,startTime:sec(start),duration:sec(duration),trimStart:sec(0),trimEnd:sec(0),params:{sceneId,compound:true,alpha:true,...p}
}) as GraphicElement;
const main=(element:GraphicElement)=>timeline([], {elements:[element] as unknown as VideoTrack["elements"]});
function fixture({speed=1,innerCompound=false,outerFade=false}:{speed?:number;innerCompound?:boolean;outerFade?:boolean}={}){
 const length=4*speed;
 const raw=clip(sound(length,91,{freq:197,amp:.2}),0,length,{volume:-2,voiceRole:"no",fadeIn:innerCompound?0:2,fadeOut:innerCompound?0:2});
 const inner={id:"inner-audio",name:"Synthetic audio",isMain:false,nested:true,tracks:timeline([audioTrack("audio",[raw])])} as TScene;
 const scenes=[inner];let target=inner.id;
 if(innerCompound){
  // This child compound has its own authored fade. The outer parent does not own this fade.
  const child={id:"wrapper",name:"Child compound",isMain:false,nested:true,tracks:main(holder("child",inner.id,0,length,{fadeIn:2,fadeOut:2}))} as TScene;
  scenes.push(child);target=child.id;
 }
 const root=main(holder("outer",target,1,4,{"compound.rate":speed,fadeIn:outerFade?2:0,fadeOut:outerFade?2:0}));
 return {root,scenes,raw};
}
const mix=(tracks:SceneTracks,duration:number)=>createTimelineAudioBuffer({tracks,mediaAssets:[],duration:sec(duration),audioContext:fakeContext(),stage:"mix"});
const rms=(a:Float32Array,start:number,end:number)=>Math.sqrt(a.subarray(start,end).reduce((s,v)=>s+v*v,0)/(end-start));

test.each([
 {case:"inner audio head fade",in:1.5,out:2.5,speed:1,innerCompound:false,outerFade:false},
 {case:"inner audio tail fade",in:3.5,out:4.5,speed:1,innerCompound:false,outerFade:false},
 {case:"inner audio fade under its own outer fade",in:1.5,out:2.5,speed:1,innerCompound:false,outerFade:true},
 {case:"inner nested compound fade under outer fade",in:1.5,out:2.5,speed:1,innerCompound:true,outerFade:true},
 {case:"inner clip fade within 2x compound",in:1.5,out:2.5,speed:2,innerCompound:false,outerFade:false},
 {case:"inner nested compound fade within 2x parent",in:3.5,out:4.5,speed:2,innerCompound:true,outerFade:false},
])("marked $case retains authored PCM after flattening",async c=>{
 setSoloScope(null);
 const {root,scenes,raw}=fixture(c);
 const original=JSON.stringify(root),rawOriginal=JSON.stringify(raw.params);
 const fullTracks=flattenCompositions({tracks:root,scenes}).tracks;
 const sliced=planSliceTracksToRange({tracks:root,range:{start:sec(c.in),end:sec(c.out)}});
 const markedTracks=flattenCompositions({tracks:sliced,scenes}).tracks;
 const full=await mix(fullTracks,5),marked=await mix(markedTracks,c.out-c.in);
 expect(full).not.toBeNull();expect(marked?.length).toBe(SR);
 const start=Math.round(c.in*SR);
 let max=0;for(let ch=0;ch<2;ch++)for(let i=0;i<SR;i++)max=Math.max(max,Math.abs(marked!.getChannelData(ch)[i]-full!.getChannelData(ch)[start+i]));
 const sample=[rms(full!.getChannelData(0),start,start+4800),rms(marked!.getChannelData(0),0,4800)];
 const source=markedTracks.audio[0].elements[0];
 console.log(JSON.stringify({case:c.case,max,sample,outer:readOuterMix(source.params),params:source.params}));
 expect(max).toBeLessThan(1e-5);
 expect(readOuterMix(source.params)).toHaveLength(c.outerFade?2:1);
 expect(JSON.stringify(root)).toBe(original);expect(JSON.stringify(raw.params)).toBe(rawOriginal);
 expect(OUTER_MIX in root.main.elements[0].params).toBe(false);expect(OUTER_MIX in raw.params).toBe(false);
});


test("editable Dismiss/Flatten mode retains the existing direct inner fade and never emits a transient window marker",()=>{
 const {root,scenes}=fixture();
 const sliced=planSliceTracksToRange({tracks:root,range:{start:sec(1.5),end:sec(2.5)}});
 const edit=flattenCompositions({tracks:sliced,scenes,keepAiLayers:true}).tracks;
 const child=edit.audio[0].elements[0];
 expect(child.params.fadeIn).toBe(2);expect(child.params.fadeOut).toBe(2);
 expect(OUTER_MIX in child.params).toBe(false);
 expect(child.duration).toBe(sec(1));
});

test("ordinary trimmed compound preview and export keep the same original inner fade, without mutating the child scene",async()=>{
 setSoloScope(null);
 const {root,scenes,raw}=fixture();
 const full=await mix(flattenCompositions({tracks:root,scenes}).tracks,5);
 const source=root.main.elements[0];
 const trimmed={...root,main:{...root.main,elements:[{...source,startTime:sec(1.5),duration:sec(2),trimStart:sec(.5),trimEnd:sec(1.5)}]}};
 const childBefore=JSON.stringify(raw.params);
 const flat=flattenCompositions({tracks:trimmed,scenes}).tracks;
 const partial=await mix(flat,3.5);
 expect(partial?.length).toBe(3.5*SR);
 let max=0;for(let ch=0;ch<2;ch++)for(let i=1.5*SR;i<3.5*SR;i++)max=Math.max(max,Math.abs(partial!.getChannelData(ch)[i]-full!.getChannelData(ch)[i]));
 expect(max).toBeLessThan(1e-5);
 expect(JSON.stringify(raw.params)).toBe(childBefore);
});
