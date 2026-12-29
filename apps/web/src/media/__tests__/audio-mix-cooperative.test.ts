import { expect, test } from "bun:test";
import { installOpenCutWasm } from "@/commands/__tests__/wasm-setup";
import { audioTrack, clip, FakeAudioBuffer, fakeContext, TICKS, timeline } from "./console-fixture";
await installOpenCutWasm();
const {createTimelineAudioBuffer}=await import("@/media/audio");
const seconds=30,rate=48000;
function makeTracks(pan=false){
 const b=new FakeAudioBuffer(2,seconds*rate,rate);b.getChannelData(0).fill(.25);b.getChannelData(1).fill(-.125);
 return timeline([audioTrack("synthetic",[clip(b,0,seconds,pan?{pan:20,volume:0}:{volume:0})])]);
}
for(const pan of [false,true]){
 test(`cancel task interrupts a long ${pan?"panned":"straight"} mix window before returning PCM`,async()=>{
  const c=new AbortController();const tracks=makeTracks(pan); const t=setTimeout(()=>c.abort(),0);
  try{await expect(createTimelineAudioBuffer({tracks,mediaAssets:[],duration:seconds*TICKS,audioContext:fakeContext(),stage:"mix",signal:c.signal})).rejects.toMatchObject({name:"AbortError"});expect(c.signal.aborted).toBeTrue();}
  finally{clearTimeout(t);}
 });
}
test("normal long straight mix keeps exact output across work block boundaries",async()=>{
 const mixed=await createTimelineAudioBuffer({tracks:makeTracks(),mediaAssets:[],duration:seconds*TICKS,audioContext:fakeContext(),stage:"mix"});
 expect(mixed?.length).toBe(seconds*rate);for(const i of [0,1,262143,262144,524287,524288,seconds*rate-1]){expect(mixed!.getChannelData(0)[i]).toBe(.25);expect(mixed!.getChannelData(1)[i]).toBe(-.125);}
});
