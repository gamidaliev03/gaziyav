import { expect, test } from "bun:test";
import { audioKey, videoKeys, type TracksLike, type AssetLike } from "../key";
const ticks=120000;
function fixture(n=1200) {
 const assets:AssetLike[]=Array.from({length:n},(_,i)=>({id:`id-${i.toString(36).padStart(8,'0')}-media`}));
 const elements=Array.from({length:n},(_,i)=>({id:`e-${i}`,type:"audio",startTime:i*ticks,duration:ticks,mediaId:"none",params:{volume:.5}}));
 const tracks:TracksLike={main:{id:"main",type:"video",elements:[]},overlay:[],audio:[{id:"a",type:"audio",elements}]};
 return {assets,elements,tracks,ranges:[{start:0,frames:30}],ticksPerFrame:4000,ticksPerSecond:ticks,global:{}};
}
test("Stop cancels video-key dependency preparation even when no media blob is referenced",async()=>{
 const c=new AbortController();const f=fixture();const t=setTimeout(()=>c.abort(),0);
 try{await expect(videoKeys({...f,signal:c.signal})).rejects.toMatchObject({name:"AbortError"});expect(c.signal.aborted).toBeTrue();}finally{clearTimeout(t);}
});
test("Stop cancels audio-key reference scanning without waiting for a blob hash",async()=>{
 const c=new AbortController();const f=fixture();const t=setTimeout(()=>c.abort(),0);
 try{await expect(audioKey({...f,signal:c.signal})).rejects.toMatchObject({name:"AbortError"});expect(c.signal.aborted).toBeTrue();}finally{clearTimeout(t);}
});
test("uncancelled optional cache keys are identical when signal is present",async()=>{
 const f=fixture(80);const sig=new AbortController().signal;
 expect(await videoKeys({...f,signal:sig})).toEqual(await videoKeys(f));
 expect(await audioKey({...f,signal:sig})).toEqual(await audioKey(f));
});
