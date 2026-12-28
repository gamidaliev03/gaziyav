import { beforeAll, expect, test } from "bun:test";
import { installOpenCutWasm } from "@/commands/__tests__/wasm-setup";
import type { ElementRef, SceneTracks, TimelineElement, TimelineTrack } from "@/timeline/types";

let members: typeof import("@/timeline/group-resize/members");
let resize: typeof import("@/timeline/group-resize/compute-resize");
let wasm: typeof import("@/wasm");

beforeAll(async () => {
	await installOpenCutWasm();
	members = await import("@/timeline/group-resize/members");
	resize = await import("@/timeline/group-resize/compute-resize");
	wasm = await import("@/wasm");
});

function fixture(n: number) {
	const S = 4800;
	let reads = 0;
	const clips = Array.from({length:n},(_,i)=>({
		get id(){reads++;return "clip-"+i;},
		type:"video",mediaId:"synthetic",name:"clip",
		get startTime(){reads++;return i*5*S;},
		get duration(){reads++;return 3*S;},
		trimStart:S,trimEnd:5*S,sourceDuration:9*S,params:{}
	})) as unknown as TimelineElement[];
	const main = {id:"main",type:"video",elements:clips} as TimelineTrack;
	const tracks = {main,overlay:[],audio:[]} as unknown as SceneTracks;
	const selected = Array.from({length:n/2},(_,i)=>({trackId:"main",elementId:"clip-"+i*2}));
	return {tracks,selected,reads:()=>reads,S};
}

test("600 selected clips on a 1200-clip timeline: build exact bounds without rescanning each row",()=>{
	const {tracks,selected,reads,S}=fixture(1200);
	const before=performance.now();
	const result=members.buildResizeMembers({tracks,selectedElements:selected});
	console.log("TRIM_GROUP_SCALE",JSON.stringify({clips:1200,selected:600,reads:reads(),ms:performance.now()-before}));
	expect(result.length).toBe(600);
	// A selected clip's *unselected* neighbour still bounds it. Same result and frame arithmetic.
	expect(result.map(r=>[r.elementId,asNumber(r.leftNeighborBound),asNumber(r.rightNeighborBound)])).toEqual(selected.map((ref,i)=>[ref.elementId,i===0?null:(i*10-2)*S,(i*10+5)*S]));
	expect(reads()).toBeLessThan(30000);
	const computed=resize.computeGroupResize({members:result,side:"right",deltaTime:wasm.mediaTime({ticks:100*S}),fps:{numerator:25,denominator:1},exact:true});
	expect(Number(computed.deltaTime)).toBe(2*S);
	expect(computed.updates.length).toBe(600);
	expect(computed.updates.every(u=>u.patch.duration===5*S)).toBe(true);
});

const asNumber=(value:number|null):number|null=>value===null?null:Number(value);
function oldBounds(tracks:SceneTracks,refs:ElementRef[]){
	const all=[...tracks.overlay,tracks.main,...tracks.audio];
	return refs.flatMap(ref=>{
		const track=all.find(t=>t.id===ref.trackId);
		const element=track?.elements.find(e=>e.id===ref.elementId);
		if(!track||!element) return [];
		const others=track.elements.filter(e=>e.id!==element.id);
		const left=others.filter(e=>e.startTime+e.duration<=element.startTime).map(e=>e.startTime+e.duration);
		const right=others.filter(e=>e.startTime>=element.startTime+element.duration).map(e=>e.startTime);
		return [{...ref,left:left.length?Math.max(...left):null,right:right.length?Math.min(...right):null}];
	});
}
test("new index matches old scan for overlapping, touching, zero duration and unsorted rows, missing refs and duplicate legacy IDs",()=>{
	let seed=171;
	const next=(n:number)=>(seed=(Math.imul(seed,1664525)+1013904223)>>>0)%n;
	for(let run=0;run<70;run++){
		const buildTrack=(id:string,type:string,kind:string)=>({id,type,elements:Array.from({length:30},(_,i)=>({
			id:id+(i===5?4:i),type:kind,mediaId:"m",name:"c",startTime:next(1000),duration:next(100),trimStart:0,trimEnd:0,params:{}
		}))});
		const tracks={main:buildTrack("m","video","video"),overlay:[buildTrack("v","video","image")],audio:[buildTrack("a","audio","audio")]} as unknown as SceneTracks;
		const refs=[...Array.from({length:30},()=>({trackId:["m","v","a"][next(3)],elementId:""})).map(r=>({...r,elementId:r.trackId+next(34)})),{trackId:"gone",elementId:"x"}];
		const expected=oldBounds(tracks,refs);
		const got=members.buildResizeMembers({tracks,selectedElements:refs}).map(r=>({trackId:r.trackId,elementId:r.elementId,left:asNumber(r.leftNeighborBound),right:asNumber(r.rightNeighborBound)}));
		expect(got).toEqual(expected);
		for(const ref of refs.slice(0,2)) {
			const one=members.buildResizeMembers({tracks,selectedElements:[ref]}).map(r=>({trackId:r.trackId,elementId:r.elementId,left:asNumber(r.leftNeighborBound),right:asNumber(r.rightNeighborBound)}));
			expect(one).toEqual(oldBounds(tracks,[ref]));
		}
	}
});
