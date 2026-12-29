import { beforeAll, expect, test } from "bun:test";
import { installOpenCutWasm } from "@/commands/__tests__/wasm-setup";
import type { AudioClipSource } from "@/media/audio";
beforeAll(installOpenCutWasm);

async function fixture(sink: unknown) {
 const { AudioManager } = await import("../audio-manager");
 const manager = Object.create(AudioManager.prototype) as InstanceType<typeof AudioManager>;
 const clip = { id:"fixture",startTime:0,duration:4,trimStart:0,trimEnd:0,volume:1 } as AudioClipSource;
 const clipIterators = new Map();
 Object.assign(manager,{
   ensureAudioContext:()=>({currentTime:0}),
   editor:{playback:{getIsPlaying:()=>true}},getAudioSink:async()=>sink,getPlaybackTime:()=>0,
   playbackSessionId:1,clipIterators,
 });
 const run = (manager as unknown as {runClipIterator(x:{clip:AudioClipSource;startTime:number;sessionId:number}):Promise<void>}).runClipIterator.bind(manager);
 return {manager,clip,clipIterators,run};
}

test("audio iterator construction error does not reject detached playback scheduling",async()=>{
 const f=await fixture({buffers(){throw new Error("synthetic decoder construction failure");}});
 await expect(f.run({clip:f.clip,startTime:0,sessionId:1})).resolves.toBeUndefined();
 expect(f.clipIterators.size).toBe(0);
});

test("failed audio read unregisters and closes only that iterator",async()=>{
 let closed=0;
 const iterator={ [Symbol.asyncIterator](){return this;}, next:async()=>{throw new Error("synthetic decoder read failure");},return:async()=>{closed++;return {done:true,value:undefined};}};
 const f=await fixture({buffers:()=>iterator});
 await f.run({clip:f.clip,startTime:0,sessionId:1});
 expect(f.clipIterators.size).toBe(0);
 expect(closed).toBe(1);
});

test("an old audio iterator finishing after seek never deletes the newer iterator for the same clip",async()=>{
 let ready!:()=>void;let done!:(value:IteratorResult<unknown>)=>void;
 const entered=new Promise<void>(r=>ready=r);
 const old={ [Symbol.asyncIterator](){return this;},next(){ready();return new Promise<IteratorResult<unknown>>(r=>done=r);},return:async()=>({done:true,value:undefined})};
 const f=await fixture({buffers:()=>old});
 const running=f.run({clip:f.clip,startTime:0,sessionId:1});
 await entered;
 const replacement={};
 Object.assign(f.manager,{playbackSessionId:2});
 f.clipIterators.set(f.clip.id,replacement);
 done({done:true,value:undefined});
 await running;
 expect(f.clipIterators.get(f.clip.id)).toBe(replacement);
});
