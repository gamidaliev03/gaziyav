import { expect, test } from "bun:test";
import { audioFeeder } from "../scene-exporter";
import type { AudioSample, AudioSampleSource } from "mediabunny";

function fixture() {
 const sampleRate=48000,length=sampleRate*5,channels=[new Float32Array(length),new Float32Array(length)];
 const buffer={sampleRate,length,numberOfChannels:2,getChannelData:(i:number)=>channels[i]} as AudioBuffer;
 let release!:()=>void, entered!:()=>void;
 const blocked=new Promise<void>(r=>{release=r});
 const first=new Promise<void>(r=>{entered=r});
 const calls:AudioSample[]=[];
 const source={add:async(s:AudioSample)=>{calls.push(s);if(calls.length===1){entered();await blocked;}}} as unknown as AudioSampleSource;
 const abort=new AbortController();
 return {buffer,source,calls,abort,first,release};
}
test("cancel after an in-flight audio sample never queues the remaining full mix",async()=>{
 const f=fixture();
 const feed=audioFeeder({...f,skipSamples:0,signal:f.abort.signal} as Parameters<typeof audioFeeder>[0]);
 const complete=feed.finish();
 await f.first;f.abort.abort();f.release();
 const result=await complete.then(()=>({ok:true}),e=>({ok:false,name:e.name}));
 expect(result).toEqual({ok:false,name:"AbortError"});
 expect(f.calls).toHaveLength(1);
});
test("abort before the first chunk skips all encoder work",async()=>{
 const f=fixture();f.abort.abort();f.release();
 const feed=audioFeeder({...f,skipSamples:0,signal:f.abort.signal} as Parameters<typeof audioFeeder>[0]);
 await expect(feed.finish()).rejects.toMatchObject({name:"AbortError"});expect(f.calls).toHaveLength(0);
});
test("ordinary full mix preserves all five one-second chunks",async()=>{
 const f=fixture();f.release();
 const feed=audioFeeder({...f,skipSamples:0,signal:f.abort.signal} as Parameters<typeof audioFeeder>[0]);
 await feed.finish();expect(f.calls).toHaveLength(5);
});
