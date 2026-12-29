import { expect, spyOn, test } from "bun:test";
import { AudioSampleSource, Output } from "mediabunny";
import * as config from "@/export/encoder-config";
import { BuildExporter } from "../exporter";
import type { BuildCache } from "../cache-client";

test("BuildExporter cancellation stops the side encoder, releases the full buffer, never caches a partial mix",async()=>{
 const sampleRate=48000,length=sampleRate*5,channels=[new Float32Array(length),new Float32Array(length)];
 const buffer={sampleRate,length,numberOfChannels:2,getChannelData:(i:number)=>channels[i]} as AudioBuffer;
 const audio={key:"synthetic",buffer:buffer as AudioBuffer|null};
 let release!:()=>void,entered!:()=>void;const blocked=new Promise<void>(r=>{release=r}), first=new Promise<void>(r=>{entered=r});
 let adds=0, puts=0;
 const enc=spyOn(config,"audioEncodingConfig").mockResolvedValue({codec:"aac",bitrate:96000});
 const track=spyOn(Output.prototype,"addAudioTrack").mockImplementation(()=>{});
 const start=spyOn(Output.prototype,"start").mockResolvedValue(undefined);
 const cancelled=spyOn(Output.prototype,"cancel").mockImplementation(async()=>{release();});
 const finalize=spyOn(Output.prototype,"finalize").mockResolvedValue(undefined);
 const add=spyOn(AudioSampleSource.prototype,"add").mockImplementation(async()=>{adds++;if(adds===1){entered();await blocked;}});
 const close=spyOn(AudioSampleSource.prototype,"close").mockImplementation(()=>{});
 const cache={put:async()=>{puts++;return true;}} as unknown as BuildCache;
 const job=new BuildExporter({width:16,height:16,fps:{numerator:30,denominator:1},format:"mp4",quality:"high",audio,segments:[],cache,kept:new Map()});
 let feed:Awaited<ReturnType<BuildExporter["prepareSound"]>>|undefined;
 try {
  feed=await job["prepareSound"](audio,0);
  await first;job.cancel();
  const stop=(feed as unknown as {stop?:()=>Promise<void>}).stop;
  if(stop)await stop();else{release();await feed.whole().catch(()=>{});}
  expect(cancelled).toHaveBeenCalledTimes(1);expect(adds).toBe(1);expect(audio.buffer).toBeNull();expect(puts).toBe(0);expect(finalize).not.toHaveBeenCalled();
 } finally{release();await feed?.whole().catch(()=>{});close.mockRestore();add.mockRestore();finalize.mockRestore();cancelled.mockRestore();start.mockRestore();track.mockRestore();enc.mockRestore();}
});
