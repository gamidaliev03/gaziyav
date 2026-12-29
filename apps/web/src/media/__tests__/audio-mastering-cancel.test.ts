import { expect, test } from "bun:test";
import { applyAudioMasteringToBuffer, limitAudioBufferInPlace } from "../audio-mastering";
function buffer(length=2_000_000,rate=1000,peak=1.3) {
 const data=[new Float32Array(length),new Float32Array(length)];
 for(let i=0;i<length;i++){data[0][i]=Math.sin(i*.033)*peak;data[1][i]=Math.cos(i*.017)*peak*.7;}
 return {length,numberOfChannels:2,sampleRate:rate,duration:length/rate,getChannelData:(c:number)=>data[c]} as AudioBuffer;
}
test("long quiet peak scan yields to a cancel task before returning a mix",async()=>{
 const b=buffer(2_000_000,1000,.5);const ac=new AbortController();
 const timer=setTimeout(()=>ac.abort(),0);
 try {await expect(applyAudioMasteringToBuffer({audioBuffer:b,signal:ac.signal} as Parameters<typeof applyAudioMasteringToBuffer>[0])).rejects.toMatchObject({name:"AbortError"});expect(ac.signal.aborted).toBe(true);}
 finally{clearTimeout(timer);}
});
test("already cancelled mastering never scans or changes the PCM",async()=>{
 const b=buffer(1024,1,1.3),original=b.getChannelData(0).slice();const ac=new AbortController();ac.abort();
 await expect(applyAudioMasteringToBuffer({audioBuffer:b,signal:ac.signal} as Parameters<typeof applyAudioMasteringToBuffer>[0])).rejects.toMatchObject({name:"AbortError"});
 expect(b.getChannelData(0)).toEqual(original);
});
test("cooperative long limiter keeps exactly the existing PCM, including chunk boundaries",async()=>{
 const a=buffer(700_000,1000,1.3),b=buffer(700_000,1000,1.3);limitAudioBufferInPlace({audioBuffer:a});
 const out=await applyAudioMasteringToBuffer({audioBuffer:b});expect(out).toBe(b);
 for(let c=0;c<2;c++){const x=a.getChannelData(c),y=b.getChannelData(c);let diff=0;for(let i=0;i<x.length;i++)diff=Math.max(diff,Math.abs(x[i]-y[i]));expect(diff).toBe(0);}
});
