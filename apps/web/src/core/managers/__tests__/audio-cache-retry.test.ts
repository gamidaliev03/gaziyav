import { beforeAll, expect, test } from "bun:test";
import { installOpenCutWasm } from "@/commands/__tests__/wasm-setup";
import { LruBytes } from "@/platform/lru-bytes";
import type { AudioClipSource } from "@/media/audio";
beforeAll(installOpenCutWasm);

test("a transient failed decode is retried on the next playback instead of caching silence", async()=>{
 const {AudioManager}=await import("../audio-manager");
 const manager=Object.create(AudioManager.prototype) as InstanceType<typeof AudioManager>;
 const decodedBuffers=new LruBytes<string,Promise<AudioBuffer|null>>();
 const preparedClipBuffers=new LruBytes<string,Promise<AudioBuffer|null>>();
 const buffer={length:48000,numberOfChannels:2} as AudioBuffer;
 let calls=0;
 Object.assign(manager,{decodedBuffers,preparedClipBuffers,decodeClipBuffer:async()=>++calls===1?null:buffer,budgets:[{name:"audio.prepared",used:()=>preparedClipBuffers.bytes,shrink:()=>{}},{name:"audio.decoded",used:()=>decodedBuffers.bytes,shrink:()=>{}}]});
 const f=manager as unknown as {getDecodedBuffer(x:{clip:AudioClipSource}):Promise<AudioBuffer|null>};
 const clip={sourceKey:"fixture"} as AudioClipSource;
 expect(await f.getDecodedBuffer({clip})).toBeNull();
 expect(await f.getDecodedBuffer({clip})).toBe(buffer);
 expect(calls).toBe(2);
 expect(decodedBuffers.bytes).toBe(48000*2*4);
});

test("a stale decoded completion cannot resize or erase a replacement cache entry", async()=>{
 const {AudioManager}=await import("../audio-manager");
 const manager=Object.create(AudioManager.prototype) as InstanceType<typeof AudioManager>;
 const cache=new LruBytes<string,Promise<AudioBuffer|null>>();
 const member={name:"audio.decoded",used:()=>cache.bytes,shrink:()=>{}};
 const keep=(manager as unknown as {keepSized(c:typeof cache,k:string,p:Promise<AudioBuffer|null>,m:typeof member):void}).keepSized.bind(manager);
 let finish!: (b: AudioBuffer|null)=>void;
 const old=new Promise<AudioBuffer|null>(r=>finish=r);
 keep(cache,"fixture",old,member);
 cache.clear();
 const replacement=new Promise<AudioBuffer|null>(()=>{});
 keep(cache,"fixture",replacement,member);
 finish({length:12345,numberOfChannels:2} as AudioBuffer);
 await old;await Promise.resolve();
 expect(cache.get("fixture")).toBe(replacement);
 expect(cache.bytes).toBe(0);
});
