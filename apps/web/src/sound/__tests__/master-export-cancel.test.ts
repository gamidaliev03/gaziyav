import { expect, test } from "bun:test";
import type { SceneTracks } from "@/timeline/types";
import { applyMasterToBuffer } from "../master";
import { applyMasterInPlace } from "../dsp/offline";
const rate=48000, seconds=30;
function data(duration=seconds) {
  const channels=[new Float32Array(rate*duration),new Float32Array(rate*duration)];
  for(let i=0;i<channels[0].length;i++){channels[0][i]=.84*Math.sin(2*Math.PI*i/113);channels[1][i]=.68*Math.sin(2*Math.PI*i/79);}
  const buffer={numberOfChannels:2,sampleRate:rate,getChannelData:(i:number)=>channels[i]} as unknown as AudioBuffer;
  return {channels,buffer};
}
const tracks={main:{master:{gainDb:6,ceilingDb:-1}}} as unknown as SceneTracks;
const run=(buffer:AudioBuffer,signal?:AbortSignal)=>applyMasterToBuffer({buffer,tracks,signal} as Parameters<typeof applyMasterToBuffer>[0] & {signal?:AbortSignal});
test("pre-aborted export master does not process or alter the PCM",async()=>{
  const c=new AbortController();c.abort();const a=data(2);const original=a.channels.map(x=>x.slice());
  await expect(run(a.buffer,c.signal)).rejects.toMatchObject({name:"AbortError"});
  for(let i=0;i<2;i++)expect(a.channels[i]).toEqual(original[i]);
});
test("Stop while the long true-peak limiter is working aborts instead of finishing the master",async()=>{
  const c=new AbortController();const a=data();const tail=a.channels.map(x=>x.slice(-rate));
  const timer=setTimeout(()=>c.abort(),0);
  try{
    await expect(run(a.buffer,c.signal)).rejects.toMatchObject({name:"AbortError"});
    expect(c.signal.aborted).toBeTrue();
    for(let i=0;i<2;i++)expect(a.channels[i].slice(-rate)).toEqual(tail[i]);
  }finally{clearTimeout(timer);}
});
test("completed master still uses identical limiter and fader across buffer blocks",async()=>{
  const a=data(3),b=data(3);await run(a.buffer);
  await applyMasterInPlace({channels:b.channels,sampleRate:rate,gainDb:6,limiterCeilingDb:-1});
  for(let i=0;i<2;i++)expect(a.channels[i]).toEqual(b.channels[i]);
});
