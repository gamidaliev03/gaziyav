import { afterEach, beforeEach, expect, test } from "bun:test";
import { loadImageSource, releaseImageSource } from "../nodes/image-node";
import { budgetTable } from "@/platform/memory-budget";
import { signalMemory } from "@/platform/memory-pressure";
import { rememberHardware } from "@/platform/hardware-client";
const oldImage=globalThis.Image, oldCanvas=globalThis.OffscreenCanvas;
let loads=0; const urls:string[]=[];
class FakeImage {
 naturalWidth=4096;naturalHeight=4096;onload:()=>void=()=>{};onerror:()=>void=()=>{};
 set src(_url:string){loads++;queueMicrotask(()=>this.onload());}
}
class FakeCanvas{constructor(public width:number,public height:number){}getContext(){return{drawImage(){}}}}
const make=(id:string)=>{const url=`synthetic:${id}`;urls.push(url);return url;};
const used=()=>budgetTable().find(x=>x.name===("images.decoded" as string))?.used;
beforeEach(()=>{loads=0;globalThis.Image=FakeImage as unknown as typeof Image;globalThis.OffscreenCanvas=FakeCanvas as unknown as typeof OffscreenCanvas;signalMemory("foreground");signalMemory("normal");rememberHardware({chip:"synthetic",memoryGB:8,cpuCores:8,performanceCores:null,gpuCores:null,tier:"base",tierFrom:"override"});});
afterEach(()=>{for(const url of urls.splice(0))releaseImageSource(url);signalMemory("foreground");signalMemory("normal");globalThis.Image=oldImage;globalThis.OffscreenCanvas=oldCanvas;});

test("decoded full-resolution image cache is bounded in estimated bytes, not just count",async()=>{
 const a=make("a"),b=make("b"),c=make("c");const first=await loadImageSource({url:a});await loadImageSource({url:b});await loadImageSource({url:c});expect(loads).toBe(3);expect(await loadImageSource({url:b})).toBeDefined();expect(loads).toBe(3);const reloaded=await loadImageSource({url:a});expect(loads).toBe(4);expect(reloaded).not.toBe(first);expect(used()).toBeLessThanOrEqual(128<<20);
});

test("memory pressure drops cached image references but never invalidates returned image",async()=>{
 const url=make("pressure");const image=await loadImageSource({url});expect(loads).toBe(1);signalMemory("critical");expect(image.width).toBe(4096);await loadImageSource({url});expect(loads).toBe(2);expect(used()).toBe(0);signalMemory("normal");const fresh=await loadImageSource({url});expect(await loadImageSource({url})).toBe(fresh);expect(loads).toBe(3);
});

test("deduplicates same in-flight source, accounts for scaled canvas and removes released source",async()=>{
 const url=make("scaled");const a=loadImageSource({url,maxSourceSize:1024}),b=loadImageSource({url,maxSourceSize:1024});expect(a).toBe(b);const out=await a;expect([out.width,out.height]).toEqual([1024,1024]);expect(loads).toBe(1);releaseImageSource(url);await loadImageSource({url,maxSourceSize:1024});expect(loads).toBe(2);expect(used()).toBe(4<<20);releaseImageSource(url);expect(used()).toBe(0);
});

test("pressure during an in-flight decode does not let a released entry repopulate cache",async()=>{
 let finish:()=>void=()=>{};class HeldImage extends FakeImage{override set src(_url:string){loads++;finish=()=>this.onload();}}
 const url=make("held");globalThis.Image=HeldImage as unknown as typeof Image;const pending=loadImageSource({url});signalMemory("critical");finish();const source=await pending;expect(source.width).toBe(4096);expect(used()).toBe(0);signalMemory("normal");globalThis.Image=FakeImage as unknown as typeof Image;expect(await loadImageSource({url})).not.toBe(source);expect(loads).toBe(2);
});

test("one over-budget source remains usable by its caller without evicting small cached sources",async()=>{
 class LargeImage extends FakeImage{override naturalWidth=10000;override naturalHeight=10000;}
 const small=make("small"),huge=make("huge");const before=await loadImageSource({url:small,maxSourceSize:1024});globalThis.Image=LargeImage as unknown as typeof Image;const result=await loadImageSource({url:huge});expect([result.width,result.height]).toEqual([10000,10000]);expect(used()).toBe(4<<20);expect(await loadImageSource({url:small,maxSourceSize:1024})).toBe(before);expect(await loadImageSource({url:huge})).not.toBe(result);expect(used()).toBe(4<<20);
});
