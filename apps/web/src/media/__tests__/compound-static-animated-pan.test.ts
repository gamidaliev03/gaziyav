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
const { panAt, buildPanAutomation } = await import("@/sounds/mix/pan");
const { mediaTime } = await import("@/wasm");
const { EditorCore } = await import("@/core");
const { dismissCompoundClips } = await import("@/timeline/compound");
const { storageService } = await import("@/services/storage/service");
(storageService as unknown as Record<string, unknown>).saveProject = async () => {};
const sec=(s:number)=>mediaTime({ticks:Math.round(s*TICKS)}), SR=48000;
const holder=(id:string, sceneId:string, start:number, duration:number, pan:number, speed=1, volume=0)=>({
	id,type:"graphic",definitionId:COMPOSITION_DEF,name:id,startTime:sec(start),duration:sec(duration),trimStart:sec(0),trimEnd:sec(0),params:{sceneId,compound:true,alpha:true,pan,volume,"compound.rate":speed},
}) as GraphicElement;
const main=(element:GraphicElement)=>timeline([], {elements:[element] as unknown as VideoTrack["elements"]});
const projectScene=(id:string, tracks:SceneTracks, isMain=false):TScene=>({id,name:id,isMain,nested:!isMain,tracks,bookmarks:[],createdAt:new Date(0),updatedAt:new Date(0)});
const scalar=(length:number,id:string,lo:number,hi:number):ScalarChannel=>({keys:[
	{id:id+"0",time:sec(0),value:lo,segmentToNext:"bezier",tangentMode:"broken",rightHandle:{dt:sec(length*.3),dv:(hi-lo)*.1}},
	{id:id+"1",time:sec(length),value:hi,segmentToNext:"linear",tangentMode:"broken",leftHandle:{dt:sec(-length*.1),dv:(lo-hi)*.15}},
]});
function fixture(speed=1,nested=false) {
	const length=4*speed;
	const raw={...clip(sound(length,81,{freq:197,amp:.12,channels:2}),0,length,{pan:-30,volume:-6,voiceRole:"no"}),animations:{pan:scalar(length,"p",-30,30),volume:scalar(length,"v",-6,-18)}} as unknown as AudioElement;
	const root=(parentPan:number, innerPan=0, volume=-6)=>{
		const inner=projectScene("inner",timeline([audioTrack("audio",[raw])]));const scenes=[inner];let target=inner.id;
		if(nested){const child=projectScene("nested",main(holder("child",target,0,length,innerPan)));scenes.push(child);target=child.id;}
		return {tracks:main(holder("outer",target,1,4,parentPan,speed,volume)),scenes};
	};
	return {raw,root};
}
const mix=(tracks:SceneTracks,duration:number)=>createTimelineAudioBuffer({tracks,mediaAssets:[],duration:sec(duration),audioContext:fakeContext(),stage:"mix"});
const rms=(a:Float32Array,start:number,end:number)=>Math.sqrt(a.subarray(start,end).reduce((s,v)=>s+v*v,0)/(end-start));
for(const {speed,nested,parentPan,innerPan} of [
	{speed:1,nested:false,parentPan:40,innerPan:0},
	{speed:2,nested:false,parentPan:-40,innerPan:0},
	{speed:1,nested:true,parentPan:40,innerPan:-10},
]) {
	test(`static compound pan shifts animated child in actual stereo PCM ${speed}× nested=${nested} pan=${parentPan}`,async()=>{
		setSoloScope(null);
		const {raw,root}=fixture(speed,nested);const original=JSON.stringify({params:raw.params,animations:raw.animations});
		const normal=flattenCompositions(root(0,0)).tracks, input=root(parentPan,innerPan), actual=flattenCompositions(input).tracks;
		const a=normal.audio[0].elements[0], b=actual.audio[0].elements[0], offset=parentPan+innerPan;
		// Independent reference: same retimed child, explicitly authored target pan values, no compound pan.
		const ref={...a,params:{...a.params,pan:Number(a.params.pan)+offset},animations:{...a.animations,pan:{...(a.animations!.pan as ScalarChannel),keys:(a.animations!.pan as ScalarChannel).keys.map(k=>({...k,value:k.value+offset}))}}};
		const expected={...normal,audio:[{...normal.audio[0],elements:[ref]}]};
		const bare=await mix(normal,5), want=await mix(expected,5), got=await mix(actual,5);expect(bare).not.toBeNull();expect(want).not.toBeNull();expect(got).not.toBeNull();
		let max=0;for(let ch=0;ch<2;ch++)for(let i=0;i<5*SR;i++)max=Math.max(max,Math.abs(got!.getChannelData(ch)[i]-want!.getChannelData(ch)[i]));
		const stereo=(buf:AudioBuffer)=>[0,1].map(ch=>rms(buf.getChannelData(ch),2*SR,2.1*SR));
		console.log(`${speed}× nested=${nested} offset=${offset}: unpanned=${stereo(bare!)} actual=${stereo(got!)} expected=${stereo(want!)} max=${max}`);
		expect(max).toBeLessThan(2e-6);
		for(const t of [0,.3,1,2,3.9]) expect(panAt(b,t)).toBeCloseTo(panAt(ref,t),5);
		expect(buildPanAutomation(b,0,4)).toEqual(buildPanAutomation(ref,0,4));
		expect(b.animations!.pan).toEqual(ref.animations!.pan);
		expect(b.animations!.volume).toEqual(a.animations!.volume); // static dB and pan updates must not overwrite each other
		const sliced=planSliceTracksToRange({tracks:input.tracks,range:{start:sec(1.5),end:sec(2.5)}});
		const marked=await mix(flattenCompositions({tracks:sliced,scenes:input.scenes}).tracks,1);expect(marked?.length).toBe(SR);
		let maxRange=0;for(let ch=0;ch<2;ch++)for(let i=0;i<SR;i++)maxRange=Math.max(maxRange,Math.abs(marked!.getChannelData(ch)[i]-got!.getChannelData(ch)[i+1.5*SR]));expect(maxRange).toBeLessThan(2e-5);
		expect(JSON.stringify({params:raw.params,animations:raw.animations})).toBe(original);
		expect(OUTER_MIX in b.params).toBe(false);
	});
}

test("ordinary Dismiss preserves materialized animated stereo pan and Undo restores authored child",async()=>{
	setSoloScope(null);const {raw,root}=fixture(), input=root(40), main=projectScene("root",input.tracks,true);
	const original=JSON.stringify(raw.animations);
	EditorCore.reset();const editor=EditorCore.getInstance();editor.save.stop();
	editor.project.setActiveProject({project:{metadata:{id:"test",name:"test",createdAt:new Date(0),updatedAt:new Date(0)},scenes:[main,...input.scenes],currentSceneId:main.id,settings:{fps:{numerator:30,denominator:1},canvasSize:{width:640,height:360},background:{type:"color",color:"#000000"}},version:1} as unknown as import("@/project/types").TProject});
	editor.scenes.setScenes({scenes:[main,...input.scenes],activeSceneId:main.id});
	const reference=await mix(flattenCompositions(input).tracks,5);expect(reference).not.toBeNull();
	editor.selection.setSelectedElements({elements:[{trackId:main.tracks.main.id,elementId:"outer"}]});expect(dismissCompoundClips(editor)).toBe("done");
	const actual=editor.scenes.getActiveScene().tracks, material=actual.audio[0].elements[0];
	expect(OUTER_MIX in material.params).toBe(false);
	expect((material.animations!.pan as ScalarChannel).keys.map(k=>[k.id,k.value])).toEqual([["p0",10],["p1",70]]);
	expect((material.animations!.volume as ScalarChannel).keys.map(k=>[k.id,k.value])).toEqual([["v0",-12],["v1",-24]]);
	const dismissed=await mix(actual,5);expect(dismissed).not.toBeNull();
	let max=0;for(let ch=0;ch<2;ch++)for(let i=0;i<5*SR;i++)max=Math.max(max,Math.abs(reference!.getChannelData(ch)[i]-dismissed!.getChannelData(ch)[i]));expect(max).toBeLessThan(2e-6);
	editor.command.undo();expect(JSON.stringify(editor.scenes.getScenes().find(s=>s.id==="inner")!.tracks.audio[0].elements[0].animations)).toBe(original);expect(JSON.stringify(raw.animations)).toBe(original);
});
