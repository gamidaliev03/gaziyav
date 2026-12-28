import { beforeAll, expect, test } from "bun:test";
import { installOpenCutWasm } from "@/commands/__tests__/wasm-setup";
import type { AudioClipSource } from "@/media/audio";
beforeAll(installOpenCutWasm);

test("stale decoded audio buffers never allocate or connect an unscheduled Web Audio node", async () => {
 const { AudioManager } = await import("../audio-manager");
 const manager = Object.create(AudioManager.prototype) as InstanceType<typeof AudioManager>;
 let sources=0,gains=0,connections=0;
 const started: Array<[number,number]> = []; const stopped: number[] = [];
 const context={
  currentTime:2,sampleRate:48000,
  createBufferSource(){sources++;return {context,buffer:null,playbackRate:{value:1},connect(){connections++;},start(when:number,offset:number){started.push([when,offset]);},stop(when:number){stopped.push(when);},addEventListener(){},disconnect(){}};},
  createGain(){gains++;return {gain:{value:0},connect(){connections++;},disconnect(){}};}
 };
 const buffer={duration:.02,sampleRate:48000};
 const sink={async *buffers(){yield {buffer,timestamp:0};yield {buffer,timestamp:1.99};yield {buffer,timestamp:2.5};}};
 Object.assign(manager,{
  editor:{playback:{getIsPlaying:()=>true}},ensureAudioContext:()=>context,
  getAudioSink:async()=>sink,getPlaybackTime:()=>2,
  playbackSessionId:1,playbackStartTime:0,playbackStartContextTime:0,playbackLatencyCompensationSeconds:0,
  clipIterators:new Map(),queuedSources:new Set(),clipOut:()=>({}),openBus:()=>{},trackGain:()=>{},waitUntilCaughtUp:async()=>{}
 });
 const clip={id:"fixture",startTime:0,duration:4,trimStart:0,trimEnd:0,volume:1} as AudioClipSource;
 await (manager as unknown as {runClipIterator(x:{clip:AudioClipSource;startTime:number;sessionId:number}):Promise<void>}).runClipIterator({clip,startTime:2,sessionId:1});
 expect(started).toHaveLength(2);
 expect(started[0][0]).toBe(2);
 expect(started[0][1]).toBeCloseTo(.01);
 expect(stopped).toHaveLength(1);
 expect(stopped[0]).toBeCloseTo(2.01);
 expect(started[1]).toEqual([2.5,0]);
 expect(sources).toBe(2);
 expect(gains).toBe(2);
 expect(connections).toBe(4);
});
