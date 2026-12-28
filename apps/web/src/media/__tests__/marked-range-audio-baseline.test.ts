import { expect, test } from "bun:test";
import { installOpenCutWasm } from "@/commands/__tests__/wasm-setup";
import { clip, fakeContext, sound, timeline, audioTrack, TICKS } from "./console-fixture";
import { setSoloScope } from "@/sound/solo";

await installOpenCutWasm();
const {createTimelineAudioBuffer}=await import("@/media/audio");
const {planSliceTracksToRange}=await import("@/in-out/slice");
const SR=48000;

test("ordinary marked audio keeps exact sample count and same source samples (no envelope edit)",async()=>{
 setSoloScope(null);
 const source=timeline([audioTrack("synthetic",[clip(sound(4,7,{freq:197,amp:.2}),0,4,{volume:0})])]);
 const full=await createTimelineAudioBuffer({tracks:source,mediaAssets:[],duration:4*TICKS,audioContext:fakeContext(),stage:"mix"});
 const sliced=planSliceTracksToRange({tracks:source,range:{start:1.5*TICKS,end:2.5*TICKS}});
 const marked=await createTimelineAudioBuffer({tracks:sliced,mediaAssets:[],duration:TICKS,audioContext:fakeContext(),stage:"mix"});
 expect(marked?.length).toBe(SR);expect(marked?.duration).toBe(1);
 expect(full).not.toBeNull();
 let max=0;for(let ch=0;ch<2;ch++)for(let i=0;i<SR;i++)max=Math.max(max,Math.abs(marked!.getChannelData(ch)[i]-full!.getChannelData(ch)[1.5*SR+i]));
 expect(max).toBeLessThan(1e-6);
});
