import { expect, test } from "bun:test";
import type { EditorCore } from "@/core";
import type { ElementRef, SceneTracks } from "@/timeline/types";
import { SelectionManager } from "@/core/managers/selection-manager";
import { TimelineManager } from "@/core/managers/timeline-manager";
import { buildSelectionActions } from "@/timeline/hooks/element/use-element-selection";

function fixture(n: number) {
	const ids = Array.from({length:n}, (_,i) => "clip-"+i);
	const main = { id:"main", type:"video", elements:ids.map((id,i)=>({ id, startTime:i*120000, duration:120000 })) };
	const tracks = { main, overlay:[], audio:[] } as unknown as SceneTracks;
	const selection = new SelectionManager({} as EditorCore);
	const editor = { selection, scenes:{ getActiveScene:()=>({tracks}), getActiveSceneOrNull:()=>({tracks}) } } as unknown as EditorCore;
	const manager = new TimelineManager(editor);
	const actions = buildSelectionActions(editor);
	const refs = ids.map(elementId=>({trackId:main.id,elementId}));
	return { tracks, selection, manager, actions, refs };
}

const median = (xs:number[])=>[...xs].sort((a,b)=>a-b)[Math.floor(xs.length/2)];
function timings(fn:()=>void, prepare:()=>void) {
	for (let i=0;i<12;i++) {prepare();fn();}
	return median(Array.from({length:31},()=>{prepare();const t=performance.now();fn();return performance.now()-t;}));
}

test("1000 clips: hotkey target lookup, live selection and additive box select retain exact semantics",()=>{
	const {tracks,selection,manager,actions,refs}=fixture(1000);
	selection.setSelectedElements({elements:refs.slice(0,500)});
	actions.mergeElementsIntoSelection({elements:refs.slice(250,1000)});
	const expected = [...refs.slice(0,250),...refs.slice(250)];
	expect(selection.getSelectedElements()).toEqual(expected);
	const chosen=selection.getSelectedElements();
	expect(manager.getElementsWithTracks({elements:chosen}).map(({element})=>element.id)).toEqual(expected.map(r=>r.elementId));
	let notices=0;selection.subscribe(()=>notices++);
	selection.keepPresent({tracks});
	expect(selection.getSelectedElements()).toBe(chosen);
	expect(notices).toBe(0);
});

test("hotkey lookup and selection validation read the long timeline linearly",()=>{
	const {tracks,selection,manager,refs}=fixture(1000);
	let visits=0;
	for(const element of tracks.main.elements){
		const id=element.id;
		Object.defineProperty(element,"id",{get(){visits++;return id;}});
	}
	expect(manager.getElementsWithTracks({elements:refs}).length).toBe(1000);
	expect(visits).toBeLessThan(10000);
	visits=0;
	selection.setSelectedElements({elements:refs});
	selection.keepPresent({tracks});
	expect(visits).toBeLessThan(10000);
	expect(selection.getSelectedElements()).toBe(refs);
	// 1000 selected keys in one channel must build its membership only once (not scan per key).
	let keyVisits=0;
	const keys=refs.map((r,i)=>({
		get id(){keyVisits++;return r.elementId;},time:i,value:.5,segmentToNext:"linear",tangentMode:"auto",
	}));
	const keyed={...tracks.main.elements[0],
		animations:{opacity:{keys}},
	};
	const keyedTracks={...tracks,main:{...tracks.main,elements:[keyed,...tracks.main.elements.slice(1)]}} as unknown as SceneTracks;
	const selectedKeys=refs.map(r=>({...r,elementId:keyed.id,propertyPath:"opacity",keyframeId:r.elementId}));
	selection.setSelectedKeyframes({keyframes:selectedKeys});
	selection.keepPresent({tracks:keyedTracks});
	expect(keyVisits).toBeLessThan(10000);
	expect(selection.getSelectedKeyframes()).toBe(selectedKeys);
});

test("additive selection visits a linear number of input refs",()=>{
	const {selection,actions,refs}=fixture(1000);
	let reads=0;
	const counted=(r:ElementRef)=>({trackId:r.trackId,get elementId(){reads++;return r.elementId;}});
	const left=refs.slice(0,500).map(counted),right=refs.slice(500).map(counted);
	selection.setSelectedElements({elements:left});
	reads=0;
	actions.mergeElementsIntoSelection({elements:right});
	const actual=reads;
	expect(selection.getSelectedElements().length).toBe(1000);
	console.log("additive box: elementId reads", actual);
	expect(actual).toBeLessThan(20_000);
});

test("benchmark real selection and hotkey operations at increasing timeline lengths",()=>{
	const measurements=[];
	for (const n of [250,500,1000,2000]) {
		const {tracks,selection,manager,actions,refs}=fixture(n);
		const left=refs.slice(0,n/2),right=refs.slice(n/2);
		const merge=timings(()=>actions.mergeElementsIntoSelection({elements:right}),()=>selection.setSelectedElements({elements:left}));
		const lookup=timings(()=>{manager.getElementsWithTracks({elements:refs});},()=>{});
		const present=timings(()=>selection.keepPresent({tracks}),()=>selection.setSelectedElements({elements:refs}));
		measurements.push({n,mergeMs:merge,lookupMs:lookup,keepPresentMs:present});
	}
	console.log("TIMELINE_SELECTION_SCALE",JSON.stringify(measurements));
});
