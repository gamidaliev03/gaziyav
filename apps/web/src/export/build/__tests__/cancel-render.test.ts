import { expect, spyOn, test } from "bun:test";
import { BuildExporter } from "../exporter";
import type { BuildCache } from "../cache-client";
import { CanvasRenderer } from "@/services/renderer/canvas-renderer";
import { RootNode } from "@/services/renderer/nodes/root-node";
import { TICKS_PER_SECOND } from "@/wasm";

test("cached exporter cancellation reaches the initial frame decode and returns without fallback", async () => {
 const acquire=spyOn(CanvasRenderer.prototype,"acquireExclusive").mockResolvedValue(undefined);
 const release=spyOn(CanvasRenderer.prototype,"releaseExclusive").mockImplementation(()=>{});
 const output=spyOn(CanvasRenderer.prototype,"getOutputCanvas").mockReturnValue({width:16,height:16} as HTMLCanvasElement);
 let started!:()=>void;
 const entered=new Promise<void>(resolve=>{started=resolve});
 let unblock!:()=>void;
 let signalSeen:AbortSignal|undefined;
 const render=spyOn(CanvasRenderer.prototype,"render").mockImplementation(({signal})=>new Promise<boolean>((resolve,reject)=>{
  signalSeen=signal;unblock=()=>resolve(true);started();
  if(signal?.aborted)reject(new DOMException("Cancelled","AbortError"));
  else signal?.addEventListener("abort",()=>reject(new DOMException("Cancelled","AbortError")),{once:true});
 }));
 const job=new BuildExporter({width:16,height:16,fps:{numerator:30,denominator:1},format:"mp4",quality:"high",audio:null,segments:[{key:"test",start:0,frames:30}],cache:{} as BuildCache,kept:new Map()});
 const pending=job.export({rootNode:new RootNode({duration:TICKS_PER_SECOND})});
 let timer:ReturnType<typeof setTimeout>|undefined;
 try {
  await entered;job.cancel();
  const result=await Promise.race([pending,new Promise<string>(r=>{timer=setTimeout(()=>r("still waiting"),40)})]);
  expect(signalSeen?.aborted).toBe(true);
  expect(result).toBeNull();expect(release).toHaveBeenCalledTimes(1);
 } finally {clearTimeout(timer);unblock?.();await pending.catch(()=>null);render.mockRestore();output.mockRestore();release.mockRestore();acquire.mockRestore();}
});
