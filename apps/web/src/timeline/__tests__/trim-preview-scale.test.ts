import { beforeAll, expect, test } from "bun:test";
import { installOpenCutWasm } from "@/commands/__tests__/wasm-setup";
import type { GroupResizeUpdate } from "@/timeline/group-resize/types";
import type { SceneTracks, TimelineElement, VideoElement } from "@/timeline/types";

let preview: typeof import("@/timeline/group-resize/preview");
let pipeline: typeof import("@/timeline/update-pipeline");
let wasm: typeof import("@/wasm");
beforeAll(async () => {
	await installOpenCutWasm();
	preview = await import("@/timeline/group-resize/preview");
	pipeline = await import("@/timeline/update-pipeline");
	wasm = await import("@/wasm");
});

const F=4800;
const tick=(n:number)=>wasm.mediaTime({ticks:n});
const row=(elements:TimelineElement[])=>({main:{id:"m",type:"video",elements},overlay:[],audio:[]} as unknown as SceneTracks);
function make(id:string,start:number):VideoElement{
	return {id,type:"video",mediaId:"fixture",name:id,startTime:tick(start),duration:tick(3*F),trimStart:tick(F),trimEnd:tick(5*F),sourceDuration:tick(9*F),params:{}};
}
function fixture(n:number){
	let reads=0;
	const clips=Array.from({length:n},(_,i)=>{
		const clip=make("c"+i,5*F*i);
		const id=clip.id,start=clip.startTime;
		Object.defineProperties(clip,{id:{get(){reads++;return id;}},startTime:{get(){reads++;return start;}}});
		return clip;
	});
	const updates=(delta:number):GroupResizeUpdate[]=>Array.from({length:n/2},(_,i)=>({
		trackId:"m",elementId:"c"+2*i,patch:{startTime:tick(10*F*i),duration:tick(3*F+delta),
			trimStart:tick(F),trimEnd:tick(5*F-delta)}
	}));
	return {tracks:row(clips),updates,reads:()=>reads};
}
test("live drag of 600 selected clips: four separate pointer previews don't rescan all 1200 starts per clip",()=>{
	const {tracks,updates,reads}=fixture(1200);
	const elapsed:number[]=[];
	for(const delta of [F,2*F,F,0]){
		const start=performance.now();
		const result=preview.buildTrimPreviewUpdates(tracks,updates(delta));
		elapsed.push(performance.now()-start);
		expect(result.length).toBe(600);
		expect(result.map(r=>[r.elementId,Number(r.updates.startTime),Number(r.updates.duration),Number(r.updates.trimEnd)])).toEqual(updates(delta).map(r=>[r.elementId,Number(r.patch.startTime),Number(r.patch.duration),Number(r.patch.trimEnd)]));
	}
	console.log("TRIM_LIVE_PREVIEW_SCALE",JSON.stringify({row:1200,selected:600,moves:4,reads:reads(),ms:elapsed}));
	expect(reads()).toBeLessThan(80000);
});
test("optimized preview matches the actual ordinary pipeline for unsorted starts, equal positions, duplicates, empty rows, and missing refs",()=>{
	let seed=47;
	const rnd=(n:number)=>(seed=(Math.imul(seed,1664525)+1013904223)>>>0)%n;
	for(let trial=0;trial<70;trial++){
		const clips=Array.from({length:trial%3===0?0:trial%3===1?1:16},(_,i)=>make("c"+(i===6?5:i),rnd(8)*F));
		const tracks=row(clips),updates=Array.from({length:24},()=>({trackId:"m",elementId:"c"+rnd(18),
			patch:{startTime:tick((rnd(14)-2)*F),duration:tick(3*F),trimStart:tick(F),trimEnd:tick(5*F)}}));
		const expected=updates.map(({elementId,trackId,patch})=>{
			const clip=clips.find(e=>e.id===elementId);
			return Number(clip?pipeline.applyElementUpdate({element:clip,patch,context:{tracks,trackId}}).startTime:patch.startTime);
		});
		expect(preview.buildTrimPreviewUpdates(tracks,updates).map(r=>Number(r.updates.startTime))).toEqual(expected);
	}
});

test("row-scoped bounds cannot be reused across a different main row, and malformed geometry keeps the ordinary scan",()=>{
	const clip=make("a",0),initial=row([clip,make("b",10*F)]);
	const prepared=pipeline.prepareMainStartBounds(initial.main.elements);
	const changed=row([clip,make("b",2*F)]);
	const patch={startTime:tick(5*F)};
	const checked=pipeline.applyElementUpdate({element:clip,patch,context:{tracks:changed,trackId:"m",mainStartBounds:prepared}});
	const ordinary=pipeline.applyElementUpdate({element:clip,patch,context:{tracks:changed,trackId:"m"}});
	expect(checked.startTime).toBe(ordinary.startTime);
	expect(Number(checked.startTime)).toBe(5*F);
	const malformed=row([clip,{...make("bad",0),startTime:NaN as never},make("c",6*F)]);
	expect(pipeline.prepareMainStartBounds(malformed.main.elements)).toBeUndefined();
	const requests:GroupResizeUpdate[]=[{trackId:"m",elementId:"a",patch:{...patch,duration:tick(3*F),trimStart:tick(F),trimEnd:tick(5*F)}},{trackId:"m",elementId:"c",patch:{startTime:tick(2*F),duration:tick(3*F),trimStart:tick(F),trimEnd:tick(5*F)}}];
	const expected=requests.map(r=>Number(pipeline.applyElementUpdate({element:malformed.main.elements.find(e=>e.id===r.elementId)!,patch:r.patch,context:{tracks:malformed,trackId:r.trackId}}).startTime));
	expect(preview.buildTrimPreviewUpdates(malformed,requests).map(r=>Number(r.updates.startTime))).toEqual(expected);
});
