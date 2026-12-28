import { expect, test } from "bun:test";
import { CanvasRenderer } from "../canvas-renderer";
import { SceneExporter } from "../scene-exporter";
import { BuildExporter } from "@/export/build/exporter";
import type { BuildCache } from "@/export/build/cache-client";
import { RootNode } from "../nodes/root-node";
import { TICKS_PER_SECOND } from "@/wasm";
const settings={width:2,height:2,fps:{numerator:30,denominator:1}};
const factories=[
 ["ordinary",()=>new SceneExporter({...settings,format:"webm",quality:"high"})],
 ["cached",()=>new BuildExporter({...settings,format:"mp4",quality:"high",audio:null,segments:[],cache:{} as BuildCache,kept:new Map()})],
] as const;
for(const [name,make] of factories)test(`${name} export cancels immediately while another renderer still owns the compositor`,async()=>{
 const holder=new CanvasRenderer(settings),other=new CanvasRenderer(settings),job=make();
 expect(holder.tryAcquireExclusive()).toBe(true);
 const pending=job.export({rootNode:new RootNode({duration:TICKS_PER_SECOND})});
 let timer:ReturnType<typeof setTimeout>|undefined;
 try{
  job.cancel();
  const result=await Promise.race([pending,new Promise<string>(r=>{timer=setTimeout(()=>r("still waiting"),30);})]);
  expect(result).toBeNull();
  expect(other.tryAcquireExclusive()).toBe(false);
 }finally{
  clearTimeout(timer);holder.releaseExclusive();other.releaseExclusive();await pending.catch(()=>null);
 }
 expect(other.tryAcquireExclusive()).toBe(true);other.releaseExclusive();
});
