import { expect, spyOn, test } from "bun:test";
import { Output, CanvasSource } from "mediabunny";
import { SceneExporter } from "../scene-exporter";
import { RootNode } from "../nodes/root-node";
import { CanvasRenderer } from "../canvas-renderer";
import { TICKS_PER_SECOND } from "@/wasm";

const settings = { width: 2, height: 2, fps: { numerator: 30, denominator: 1 }, quality: "high" as const };
const frame = TICKS_PER_SECOND/30;
test("ordinary encoder samples original picture ticks while file timestamps and frame spans remain zero-origin",async()=>{
 const originalCanvas=globalThis.OffscreenCanvas;
 const fakeCanvas=class {width=2;height=2};
 Object.defineProperty(globalThis,"OffscreenCanvas",{configurable:true,writable:true,value:fakeCanvas});
 const times:number[]=[];
 const acquire=spyOn(CanvasRenderer.prototype,"acquireExclusive").mockResolvedValue(undefined);
 const release=spyOn(CanvasRenderer.prototype,"releaseExclusive").mockImplementation(()=>{});
 const canvas=spyOn(CanvasRenderer.prototype,"getOutputCanvas").mockImplementation(()=>new fakeCanvas() as unknown as HTMLCanvasElement);
 const render=spyOn(CanvasRenderer.prototype,"render").mockImplementation(async({time})=>{times.push(time);return true});
 const pts:Array<[number,number|undefined]>=[];
 const add=spyOn(CanvasSource.prototype,"add").mockImplementation(async(time,duration)=>{pts.push([time,duration])});
 const close=spyOn(CanvasSource.prototype,"close").mockImplementation(()=>{});
 const start=spyOn(Output.prototype,"start").mockImplementation(async function(this:Output){this.state="started"});
 const finalize=spyOn(Output.prototype,"finalize").mockImplementation(async function(this:Output){this.state="finalized"});
 try{
  for(const offset of [0,2*TICKS_PER_SECOND+frame]){
   times.length=0;pts.length=0;
   const exporter=new SceneExporter({...settings,format:"webm",sourceTimeOffset:offset,toFile:{write:async()=>{}}});
   expect(await exporter.export({rootNode:new RootNode({duration:3*frame})})).toEqual({bytes:0});
   expect(times).toEqual([offset,offset+frame,offset+2*frame]);
   expect(pts).toEqual([[0,1/30],[1/30,1/30],[2/30,1/30]]);
  }
 } finally{
  acquire.mockRestore();release.mockRestore();canvas.mockRestore();render.mockRestore();add.mockRestore();close.mockRestore();start.mockRestore();finalize.mockRestore();
  Object.defineProperty(globalThis,"OffscreenCanvas",{configurable:true,writable:true,value:originalCanvas});
 }
});

test("transparent encoder preserves exactly the marked length and local timestamps while sampling the authored picture",async()=>{
 const times:number[]=[];let startFrames=0,writes=0;
 const acquire=spyOn(CanvasRenderer.prototype,"acquireExclusive").mockResolvedValue(undefined);
 const release=spyOn(CanvasRenderer.prototype,"releaseExclusive").mockImplementation(()=>{});
 const alphaRelease=spyOn(CanvasRenderer.prototype,"releaseAlphaFrames").mockImplementation(()=>{});
 const render=spyOn(CanvasRenderer.prototype,"renderWithAlpha").mockImplementation(async(_root,t)=>{times.push(t);return new Uint8Array(16)});
 try{
  const exporter=new SceneExporter({...settings,sourceTimeOffset:5*TICKS_PER_SECOND,format:"mov",alpha:{
   start:async({frames})=>{startFrames=frames},write:async()=>{writes++},finish:async()=>16*3,cancel:async()=>{}
  }});
  expect(await exporter.export({rootNode:new RootNode({duration:3*frame})})).toEqual({bytes:48});
  expect(startFrames).toBe(3);expect(writes).toBe(3);
  expect(times).toEqual([5*TICKS_PER_SECOND,5*TICKS_PER_SECOND+frame,5*TICKS_PER_SECOND+2*frame]);
 }finally{acquire.mockRestore();release.mockRestore();alphaRelease.mockRestore();render.mockRestore();}
});
