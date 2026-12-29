import { expect, mock, test } from "bun:test";
import { installOpenCutWasm } from "@/commands/__tests__/wasm-setup";
import type { SceneTracks } from "@/timeline";
await installOpenCutWasm();
let current:AudioBuffer|null=null, observedSignal:AbortSignal|undefined;
mock.module("@/media/audio",()=>({createTimelineAudioBuffer:async({signal}:{signal?:AbortSignal})=>{observedSignal=signal;return current;}}));
const {extractTimelineAudio}=await import("@/media/mediabunny");
const tracks={main:{elements:[]},overlay:[],audio:[]} as unknown as SceneTracks;
const rate=44100;
function fixture(channels:Float32Array[]){
 let calls=0;
 const buffer={numberOfChannels:channels.length,length:channels[0].length,sampleRate:rate,getChannelData:(i:number)=>{calls++;return channels[i];}} as unknown as AudioBuffer;
 return {buffer,calls:()=>calls};
}
const run=(signal?:AbortSignal,onProgress?:(v:number)=>void)=>extractTimelineAudio({tracks,mediaAssets:[],totalDuration:120000,onProgress,signal} as Parameters<typeof extractTimelineAudio>[0]&{signal?:AbortSignal});
function pcm(x:number){const v=Math.max(-1,Math.min(1,x));return Math.trunc(v<0?v*0x8000:v*0x7fff);}
test("stereo extraction reads each AudioBuffer channel once and encodes exact PCM16 bytes",async()=>{
 const f=fixture([Float32Array.from([1,-1,.125,-.125]),Float32Array.from([-.5,.5,2,-2])]);current=f.buffer;const bytes=await (await run()).arrayBuffer(),view=new DataView(bytes);
 expect(f.calls()).toBeLessThanOrEqual(2);expect(view.getUint16(22,true)).toBe(2);expect(view.getUint32(24,true)).toBe(rate);expect(view.getUint32(40,true)).toBe(16);
 expect(Array.from({length:8},(_,i)=>view.getInt16(44+2*i,true))).toEqual([1,-.5,-1,.5,.125,2,-.125,-2].map(pcm));
});
test("mono duplicates the same channel without repeated getChannelData",async()=>{
 const f=fixture([Float32Array.from([.25,-.25,.9])]);current=f.buffer;const view=new DataView(await (await run()).arrayBuffer());
 expect(f.calls()).toBeLessThanOrEqual(1);expect(Array.from({length:6},(_,i)=>view.getInt16(44+2*i,true))).toEqual([.25,.25,-.25,-.25,.9,.9].map(x=>pcm(Math.fround(x))));
});
test("already cancelled extraction rejects without decoding or reporting completion",async()=>{
 const f=fixture([new Float32Array(20),new Float32Array(20)]);current=f.buffer;observedSignal=undefined;const c=new AbortController();c.abort();const progress:number[]=[];
 await expect(run(c.signal,v=>progress.push(v))).rejects.toMatchObject({name:"AbortError"});expect(observedSignal).toBeUndefined();expect(f.calls()).toBe(0);expect(progress).not.toContain(100);
});
test("stop during long WAV preparation is observed before progress100",async()=>{
 const f=fixture([new Float32Array(rate*10).fill(.25),new Float32Array(rate*10).fill(-.5)]);current=f.buffer;const c=new AbortController();const progress:number[]=[];const timer=setTimeout(()=>c.abort(),0);
 try{await expect(run(c.signal,v=>progress.push(v))).rejects.toMatchObject({name:"AbortError"});expect(observedSignal).toBe(c.signal);expect(progress).not.toContain(100);expect(f.calls()).toBeLessThanOrEqual(2);}finally{clearTimeout(timer);}
});
