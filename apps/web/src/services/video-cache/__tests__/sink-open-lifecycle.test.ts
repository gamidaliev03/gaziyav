import { expect, mock, test } from "bun:test";

let opens=0;
const disposed: number[]=[];
mock.module("@/services/video-cache/decoder-config",()=>({
 openVideoForDecoding:async()=>{
   const id=++opens;
   return {input:{dispose:()=>disposed.push(id)},track:{displayWidth:1920,displayHeight:1080,rotation:0},alpha:false};
 },
 reportDecodeFailure:()=>{},
}));
const {VideoCache}=await import("@/services/video-cache/service");

test("a video input opened before a sink setup failure is disposed, not leaked",async()=>{
 const cache=new VideoCache();
 const file=new File(["synthetic"],"fixture.mp4",{type:"video/mp4"});
 const f=cache as unknown as {initializeSink(x:{mediaId:string;file:File}):Promise<void>;getFrameSize(w:number,h:number):unknown;sinks:Map<string,unknown>};
 f.getFrameSize=()=>{throw new Error("synthetic allocation failure");};
 await expect(f.initializeSink({mediaId:"m",file})).rejects.toThrow("synthetic allocation failure");
 expect(f.sinks.size).toBe(0);
 expect(disposed).toEqual([1]);
 await expect(f.initializeSink({mediaId:"m",file})).rejects.toThrow("synthetic allocation failure");
 expect(disposed).toEqual([1,2]);
});
