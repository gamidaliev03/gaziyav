import { expect, test } from "bun:test";
import { installOpenCutWasm } from "@/commands/__tests__/wasm-setup";
import type { ScalarChannel } from "@/animation/types";
import type { AudioElement, GraphicElement, SceneTracks, TScene, VideoTrack } from "@/timeline/types";
import { audioTrack, clip, fakeContext, sound, timeline, TICKS } from "./console-fixture";
import { setSoloScope } from "@/sound/solo";
await installOpenCutWasm();
const { flattenCompositions, COMPOSITION_DEF } = await import("@/montage/flatten");
const { OUTER_MIX } = await import("@/montage/compound-sound");
const { planSliceTracksToRange } = await import("@/in-out/slice");
const { createTimelineAudioBuffer } = await import("@/media/audio");
const { makeClipEnvelope, envelopeGainAt } = await import("@/sounds/mix/envelope");
const { mediaTime } = await import("@/wasm");
const { EditorCore } = await import("@/core");
const { dismissCompoundClips } = await import("@/timeline/compound");
const { storageService } = await import("@/services/storage/service");
(storageService as unknown as Record<string, unknown>).saveProject = async () => {};
const sec = (s:number) => mediaTime({ ticks: Math.round(s * TICKS) });
const SR = 48000;
const holder = (id:string, sceneId:string, start:number, duration:number, volume:number, speed = 1) => ({
	id, type:"graphic", definitionId:COMPOSITION_DEF, name:id, startTime:sec(start), duration:sec(duration), trimStart:sec(0), trimEnd:sec(0), params:{ sceneId, compound:true, alpha:true, volume, "compound.rate": speed },
}) as GraphicElement;
const main = (element:GraphicElement) => timeline([], { elements:[element] as unknown as VideoTrack["elements"] });
const projectScene = (id:string, tracks:SceneTracks, isMain=false):TScene => ({ id, name:id, isMain, nested:!isMain, tracks, bookmarks:[], createdAt:new Date(0), updatedAt:new Date(0) });
function fixture(speed=1, nested=false) {
	const length=4*speed;
	const raw = { ...clip(sound(length, 17, { freq:197, amp:.16 }), 0, length, { volume:-6, voiceRole:"no" }), animations:{ volume:{ keys:[
		{ id:"v0", time:sec(0), value:-6, segmentToNext:"bezier" as const, tangentMode:"broken" as const, rightHandle:{ dt:sec(length*.3), dv:-.8 } },
		{ id:"v1", time:sec(length), value:-18, segmentToNext:"linear" as const, tangentMode:"broken" as const, leftHandle:{ dt:sec(-length*.1), dv:2 } },
	] } } } as unknown as AudioElement;
	const inner = projectScene("inner", timeline([audioTrack("audio",[raw])]));
	const scenes=[inner];let target=inner.id;
	if (nested) { const child=projectScene("nested", main(holder("child", target, 0, length, -3)));scenes.push(child);target=child.id; }
	const root=(volume:number)=>main(holder("outer",target,1,4,volume,speed));
	return {raw,scenes,root};
}
const mix = (tracks:SceneTracks,duration:number) => createTimelineAudioBuffer({ tracks, mediaAssets:[], duration:sec(duration), audioContext:fakeContext(), stage:"mix" });
const rms=(data:Float32Array,start:number,end:number)=>Math.sqrt(data.subarray(start,end).reduce((s,v)=>s+v*v,0)/(end-start));
const gain=(el:AudioElement,localTime:number)=>envelopeGainAt(makeClipEnvelope({element:el,startTime:el.startTime/TICKS,duration:el.duration/TICKS,voiceRanges:[]}),localTime);
for (const {speed,nested} of [{speed:1,nested:false},{speed:2,nested:false},{speed:1,nested:true}]) {
	test(`compound static attenuation reaches actual animated child PCM: ${speed}× nested=${nested}`,async()=>{
		setSoloScope(null);
		const {raw,scenes,root}=fixture(speed,nested);
		const original=JSON.stringify({params:raw.params,animations:raw.animations});
		const normal=flattenCompositions({tracks:root(0),scenes}).tracks, quiet=flattenCompositions({tracks:root(-12),scenes}).tracks;
		const before=await mix(normal,5),after=await mix(quiet,5);expect(before).not.toBeNull();expect(after).not.toBeNull();
		const factor=10**(-12/20), source=rms(before!.getChannelData(0),2*SR,2.1*SR), actual=rms(after!.getChannelData(0),2*SR,2.1*SR);
		let max=0;for(let ch=0;ch<2;ch++)for(let i=0;i<5*SR;i++)max=Math.max(max,Math.abs(after!.getChannelData(ch)[i]-factor*before!.getChannelData(ch)[i]));
		console.log(`${speed}× nested=${nested}: source RMS ${source}, quiet RMS ${actual}, ratio ${actual/source}, max ${max}`);
		expect(actual/source).toBeCloseTo(factor,5);expect(max).toBeLessThan(2e-6);
		const a=normal.audio[0].elements[0], b=quiet.audio[0].elements[0];
		for(const time of [0,.3,1,2,3.9]) expect(gain(b,time)).toBeCloseTo(factor*gain(a,time),6);
		const bKeys=(b.animations!.volume as ScalarChannel).keys, aKeys=(a.animations!.volume as ScalarChannel).keys;
		expect(bKeys.map(k=>({...k,value:k.value+12}))).toEqual(aKeys);
		expect(OUTER_MIX in b.params).toBe(false);
		const marked=flattenCompositions({tracks:planSliceTracksToRange({tracks:root(-12),range:{start:sec(1.5),end:sec(2.5)}}),scenes}).tracks;
		const range=await mix(marked,1);expect(range?.length).toBe(SR);
		let maxRange=0;for(let ch=0;ch<2;ch++)for(let i=0;i<SR;i++)maxRange=Math.max(maxRange,Math.abs(range!.getChannelData(ch)[i]-after!.getChannelData(ch)[i+1.5*SR]));expect(maxRange).toBeLessThan(2e-6);
		expect(JSON.stringify({params:raw.params,animations:raw.animations})).toBe(original);
	});
}

test("ordinary Dismiss materializes the adjusted volume curve without hidden render parameters, and undo preserves the child", async()=>{
	setSoloScope(null);
	const {raw,scenes,root}=fixture();const main=projectScene("root",root(-12),true);
	const before=JSON.stringify(raw.animations);
	EditorCore.reset();const editor=EditorCore.getInstance();editor.save.stop();
	editor.project.setActiveProject({project:{metadata:{id:"test",name:"test",createdAt:new Date(0),updatedAt:new Date(0)},scenes:[main,...scenes],currentSceneId:main.id,settings:{fps:{numerator:30,denominator:1},canvasSize:{width:640,height:360},background:{type:"color",color:"#000000"}},version:1} as unknown as import("@/project/types").TProject});
	editor.scenes.setScenes({scenes:[main,...scenes],activeSceneId:main.id});
	const live=flattenCompositions({tracks:main.tracks,scenes}).tracks;
	const reference=await mix(live,5);expect(reference).not.toBeNull();
	editor.selection.setSelectedElements({elements:[{trackId:main.tracks.main.id,elementId:"outer"}]});
	expect(dismissCompoundClips(editor)).toBe("done");
	const actual=editor.scenes.getActiveScene().tracks, material=actual.audio[0].elements[0];
	expect(OUTER_MIX in material.params).toBe(false);
	expect((material.animations!.volume as ScalarChannel).keys.map(k=>[k.id,k.value])).toEqual([["v0",-18],["v1",-30]]);
	const dismissed=await mix(actual,5);expect(dismissed).not.toBeNull();
	let max=0;for(let ch=0;ch<2;ch++)for(let i=0;i<5*SR;i++)max=Math.max(max,Math.abs(reference!.getChannelData(ch)[i]-dismissed!.getChannelData(ch)[i]));expect(max).toBeLessThan(2e-6);
	editor.command.undo();expect(JSON.stringify(editor.scenes.getScenes().find(s=>s.id==="inner")!.tracks.audio[0].elements[0].animations)).toBe(before);expect(JSON.stringify(raw.animations)).toBe(before);
});
